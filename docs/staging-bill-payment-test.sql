-- STAGING / isolated test DB only, after 82. Run the entire file; keep ROLLBACK.
-- The database, not the screen, computes paid-in-full, % discounts and edit
-- carry-over. Hand-worked expectations (exact decimal arithmetic):
--  3 x 3.335 = 10.005 -> line 10.01. (A browser's floating point gives
--  10.004999.. -> 10.00, which used to leave a phantom 0.01 due.)
--  1% of 100.50 = 1.005 -> 1.01 discount (floating point gave 1.00).
begin;
create temporary table pay_context(shop uuid, cust uuid, supp uuid, product uuid, unit uuid, owner_id uuid);
do $$ declare s uuid; c uuid; sp uuid; i uuid; u uuid; o uuid; begin
 select id into o from auth.users order by id limit 1;
 if o is null then raise exception 'TEST_PREREQUISITE: auth user required'; end if;
 insert into shops(name) values('Rollback bill payment') returning id into s; perform seed_new_shop(s);
 insert into shop_members(shop_id,user_id,role) values(s,o,'owner');
 select id into u from units where shop_id=s and name='PIECE';
 insert into products(shop_id,name,base_unit_id) values(s,'Payment product',u) returning id into i;
 insert into parties(shop_id,name,phone,kind) values(s,'Payment customer','01700000820','customer') returning id into c;
 insert into parties(shop_id,name,phone,kind) values(s,'Payment supplier','01700000821','supplier') returning id into sp;
 insert into pay_context values(s,c,sp,i,u,o);
 perform set_config('request.jwt.claim.sub',o::text,true); perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
end $$;
grant select on pay_context to authenticated;
set local role authenticated;
do $$
declare c record; acct uuid; d jsonb; cash0 numeric; due numeric; denied boolean; sid uuid; pid uuid;
  line jsonb;
begin
 select * into c from pay_context;
 select id into acct from cash_accounts where shop_id=c.shop and is_default;
 perform set_opening_cash(c.shop,jsonb_build_object('business_date',current_date,'amount',1000));
 perform post_purchase(c.shop,jsonb_build_object('business_date',current_date,'cash_paid',500,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',50,'unit_price',10))));

 -- 1. Paid in full: 3 x 3.335 = 10.01 exactly, no phantom due.
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 d:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'pay_in_full',true,'cash_paid',10.00,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',3,'unit_price',3.335))));
 sid:=(d->>'sale_id')::uuid;
 select coalesce(sum(balance),0) into due from v_bill_balances v join party_bills b on b.id=v.bill_id where b.source_id=sid;
 if cash_balance_as_of(c.shop,acct,current_date)<>cash0+10.01 or due<>0 then
  raise exception 'TEST_FAIL: paid in full cash=% due=%',cash_balance_as_of(c.shop,acct,current_date)-cash0,due; end if;

 -- 2. Percent discount: 1% of 100.50 = 1.01; paid in full 99.49.
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 d:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'pay_in_full',true,'bill_discount_percent',1,'bill_discount',1.00,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',1,'unit_price',100.50))));
 if (select bill_discount from sales where id=(d->>'sale_id')::uuid)<>1.01
   or cash_balance_as_of(c.shop,acct,current_date)<>cash0+99.49 then raise exception 'TEST_FAIL: percent discount'; end if;
 -- 100% is the whole bill; above 100 is refused.
 d:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'pay_in_full',true,'bill_discount_percent',100,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',1,'unit_price',7))));
 if (select bill_discount from sales where id=(d->>'sale_id')::uuid)<>7 then raise exception 'TEST_FAIL: 100 percent'; end if;
 denied:=false; begin
  perform post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'pay_in_full',true,'bill_discount_percent',101,
    'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',1,'unit_price',7))));
 exception when others then if sqlerrm like 'INVALID_DISCOUNT%' then denied:=true; else raise; end if; end;
 if not denied then raise exception 'TEST_FAIL: 101 percent accepted'; end if;

 -- 3. Purchase paid in full with freight 5: goods 10.01, cash out 15.01, owed 0.
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 d:=post_purchase(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.supp,'pay_in_full',true,'extra_cost',5,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',3,'unit_price',3.335))));
 pid:=(d->>'purchase_id')::uuid;
 select coalesce(sum(balance),0) into due from v_bill_balances v join party_bills b on b.id=v.bill_id where b.source_id=pid;
 if cash_balance_as_of(c.shop,acct,current_date)<>cash0-15.01 or due<>0 then raise exception 'TEST_FAIL: purchase paid in full'; end if;

 -- 4a. Edit a fully paid sale (10.01) down to 2 x 3.335 = 6.67: stays fully paid, 3.34 refunded.
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 line:=jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',2,'unit_price',3.335);
 d:=edit_document(c.shop,'sale',sid,jsonb_build_object('idempotency_key','edit-full-test','business_date',current_date,'party_id',c.cust,
   'keep_payment',true,'cash_paid',999,'lines',jsonb_build_array(line)),'Test');
 select coalesce(sum(balance),0) into due from v_bill_balances v join party_bills b on b.id=v.bill_id where b.source_id=(d->>'sale_id')::uuid;
 if cash_balance_as_of(c.shop,acct,current_date)<>cash0-3.34 or due<>0 then raise exception 'TEST_FAIL: edit fully paid'; end if;

 -- 4b. Part paid 5 of 2 x 10; edit up to 3 x 10: keeps 5, owes 25.
 d:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',5,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',2,'unit_price',10))));
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 d:=edit_document(c.shop,'sale',(d->>'sale_id')::uuid,jsonb_build_object('idempotency_key','edit-up-test','business_date',current_date,'party_id',c.cust,
   'keep_payment',true,'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',3,'unit_price',10))),'Test');
 select coalesce(sum(balance),0) into due from v_bill_balances v join party_bills b on b.id=v.bill_id where b.source_id=(d->>'sale_id')::uuid;
 if cash_balance_as_of(c.shop,acct,current_date)<>cash0 or due<>25 then raise exception 'TEST_FAIL: edit part paid up (due=%)',due; end if;

 -- 4c. Part paid 15 of 2 x 10; edit down to 1 x 10: paid capped at 10, 5 refunded, owes 0.
 d:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',15,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',2,'unit_price',10))));
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 d:=edit_document(c.shop,'sale',(d->>'sale_id')::uuid,jsonb_build_object('idempotency_key','edit-down-test','business_date',current_date,'party_id',c.cust,
   'keep_payment',true,'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',1,'unit_price',10))),'Test');
 select coalesce(sum(balance),0) into due from v_bill_balances v join party_bills b on b.id=v.bill_id where b.source_id=(d->>'sale_id')::uuid;
 if cash_balance_as_of(c.shop,acct,current_date)<>cash0-5 or due<>0 then raise exception 'TEST_FAIL: edit part paid down'; end if;

 -- 4d. Purchase part paid 5 of 2 x 10 with freight 4 (cash out 9); edit to 3 x 10:
 --     keeps 5 and the freight, cash unchanged, owes 25.
 d:=post_purchase(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.supp,'cash_paid',5,'extra_cost',4,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',2,'unit_price',10))));
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 d:=edit_document(c.shop,'purchase',(d->>'purchase_id')::uuid,jsonb_build_object('idempotency_key','edit-pur-test','business_date',current_date,'party_id',c.supp,
   'keep_payment',true,'extra_cost',4,'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',3,'unit_price',10))),'Test');
 select coalesce(sum(balance),0) into due from v_bill_balances v join party_bills b on b.id=v.bill_id where b.source_id=(d->>'purchase_id')::uuid;
 if cash_balance_as_of(c.shop,acct,current_date)<>cash0 or due<>25 then raise exception 'TEST_FAIL: edit purchase part paid (due=%)',due; end if;

 -- 5. The books reconcile.
 if exists(select 1 from v_stock_reconciliation where shop_id=c.shop)
   or exists(select 1 from v_bill_balances where shop_id=c.shop and balance<0) then raise exception 'TEST_FAIL: reconciliation'; end if;
end $$;
reset role;
select 'BILL PAYMENT TEST PASSED - fixtures roll back' as result;
rollback;
