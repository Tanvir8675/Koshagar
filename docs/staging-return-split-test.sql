-- STAGING / isolated test DB only, after 81. Run the entire file; keep ROLLBACK.
-- Rule: a return is set against what the party owes first; the rest is cash.
-- Hand-worked expectations:
--  A customer owes 70 (credit sale) and also bought 100 cash. Returning 8 of
--  the cash sale (80): 70 settles the due, 10 is refunded. Cash -10, due 0.
--  Stale screen: due paid down to 30 elsewhere, browser still sends refund 10
--  for an 80 return -> the database refunds 50 and settles 30. Due 0.
--  No due at all -> the whole return is refunded. Walk-in sale -> all cash.
--  Supplier owed 70, purchase return of 80 -> 70 settled, 10 cash back in.
--  After all of it, no return credit is left open (no advance).
begin;
create temporary table split_context(shop uuid, cust uuid, cust2 uuid, supp uuid, product uuid, unit uuid, owner_id uuid);
do $$ declare s uuid; c uuid; c2 uuid; sp uuid; i uuid; u uuid; o uuid; begin
 select id into o from auth.users order by id limit 1;
 if o is null then raise exception 'TEST_PREREQUISITE: auth user required'; end if;
 insert into shops(name) values('Rollback return split') returning id into s; perform seed_new_shop(s);
 insert into shop_members(shop_id,user_id,role) values(s,o,'owner');
 select id into u from units where shop_id=s and name='PIECE';
 insert into products(shop_id,name,base_unit_id) values(s,'Split product',u) returning id into i;
 insert into parties(shop_id,name,phone,kind) values(s,'Split customer','01700000810','customer') returning id into c;
 insert into parties(shop_id,name,phone,kind) values(s,'Split customer two','01700000811','customer') returning id into c2;
 insert into parties(shop_id,name,phone,kind) values(s,'Split supplier','01700000812','supplier') returning id into sp;
 insert into split_context values(s,c,c2,sp,i,u,o);
 perform set_config('request.jwt.claim.sub',o::text,true); perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
end $$;
grant select on split_context to authenticated;
set local role authenticated;
do $$
declare c record; acct uuid; sale jsonb; due_sale jsonb; ret jsonb; ln uuid; cash0 numeric; pur jsonb;
  due numeric; open_credit numeric;
begin
 select * into c from split_context;
 select id into acct from cash_accounts where shop_id=c.shop and is_default;
 perform set_opening_cash(c.shop,jsonb_build_object('business_date',current_date,'amount',1000));
 perform post_purchase(c.shop,jsonb_build_object('business_date',current_date,'cash_paid',500,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',50,'unit_price',10))));

 -- 1. Due 70 + cash sale 100; return 80 -> settle 70, refund 10.
 due_sale:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',0,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',7,'unit_price',10))));
 sale:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',100,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',10,'unit_price',10))));
 select id into ln from sale_lines where sale_id=(sale->>'sale_id')::uuid;
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 ret:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','refund_cash',80,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',8))));
 select coalesce(sum(balance),0) into due from v_bill_balances where shop_id=c.shop and party_id=c.cust and direction='receivable';
 if (ret->>'refund_cash')::numeric<>10 or (ret->>'credit')::numeric<>70
   or cash_balance_as_of(c.shop,acct,current_date)<>cash0-10 or due<>0 then
  raise exception 'TEST_FAIL: due-first split refund=% credit=% due=%',ret->>'refund_cash',ret->>'credit',due; end if;

 -- 2. Stale screen: new due 70, 40 paid elsewhere -> real due 30; browser says refund 10.
 perform post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',0,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',7,'unit_price',10))));
 perform record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'party_side','customer','direction','in','amount',40));
 sale:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',100,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',10,'unit_price',10))));
 select id into ln from sale_lines where sale_id=(sale->>'sale_id')::uuid;
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 ret:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','refund_cash',10,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',8))));
 select coalesce(sum(balance),0) into due from v_bill_balances where shop_id=c.shop and party_id=c.cust and direction='receivable';
 if (ret->>'refund_cash')::numeric<>50 or (ret->>'credit')::numeric<>30
   or cash_balance_as_of(c.shop,acct,current_date)<>cash0-50 or due<>0 then
  raise exception 'TEST_FAIL: stale-screen split refund=% credit=% due=%',ret->>'refund_cash',ret->>'credit',due; end if;

 -- 3. No due at all: a browser asking for no refund still gets the full refund.
 sale:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust2,'cash_paid',30,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',3,'unit_price',10))));
 select id into ln from sale_lines where sale_id=(sale->>'sale_id')::uuid;
 ret:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',1))));
 if (ret->>'refund_cash')::numeric<>10 or (ret->>'credit')::numeric<>0 then raise exception 'TEST_FAIL: no-due refund'; end if;

 -- 4. Walk-in cash sale (no party): always cash.
 sale:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'cash_paid',20,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',2,'unit_price',10))));
 select id into ln from sale_lines where sale_id=(sale->>'sale_id')::uuid;
 ret:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',2))));
 if (ret->>'refund_cash')::numeric<>20 then raise exception 'TEST_FAIL: walk-in refund'; end if;

 -- 5. Supplier owed 70; return 80 from a paid purchase -> 70 settled, 10 cash in.
 perform post_purchase(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.supp,'cash_paid',0,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',7,'unit_price',10))));
 pur:=post_purchase(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.supp,'cash_paid',100,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',10,'unit_price',10))));
 select id into ln from purchase_lines where purchase_id=(pur->>'purchase_id')::uuid;
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 ret:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','purchase_return','refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',8))));
 select coalesce(sum(balance),0) into due from v_bill_balances where shop_id=c.shop and party_id=c.supp and direction='payable';
 if (ret->>'refund_cash')::numeric<>10 or (ret->>'credit')::numeric<>70
   or cash_balance_as_of(c.shop,acct,current_date)<>cash0+10 or due<>0 then
  raise exception 'TEST_FAIL: supplier split refund=% credit=% due=%',ret->>'refund_cash',ret->>'credit',due; end if;

 -- 6. Nothing left as an open return credit (no advance), and the books reconcile.
 select coalesce(sum(greatest(0,bill_balance(b.id))),0) into open_credit
   from party_bills b where b.shop_id=c.shop and b.source_table='returns' and b.status='open';
 if open_credit<>0 then raise exception 'TEST_FAIL: % left as open return credit',open_credit; end if;
 if exists(select 1 from v_stock_reconciliation where shop_id=c.shop)
   or exists(select 1 from v_bill_balances where shop_id=c.shop and balance<0) then raise exception 'TEST_FAIL: reconciliation'; end if;
end $$;
reset role;
select 'RETURN SPLIT TEST PASSED - fixtures roll back' as result;
rollback;
