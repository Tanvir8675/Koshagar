-- STAGING / isolated test DB only, after 83. Run the entire file; keep ROLLBACK.
-- Full database-side test of every write the app makes, each with normal, edge,
-- invalid and critical cases. Expected figures are worked by hand (see each
-- comment). Every case is RECORDED rather than stopping at the first failure;
-- the last result lists each case and its verdict. Nothing is kept: ROLLBACK.
--
-- Verdicts: PASS, FAIL (wrong result), INFO (behaviour recorded for the owner
-- to judge; no rule was given for it).
begin;
create temporary table t_results(n serial, area text, kind text, name text, verdict text, detail text);
create temporary table t_ctx(shop uuid, shop2 uuid, a uuid, x2 uuid, u uuid, box uuid, cust uuid, cust2 uuid,
  supp uuid, lender uuid, owner_id uuid, acct uuid);
grant select, insert on t_results to authenticated; grant usage on sequence t_results_n_seq to authenticated;
grant select on t_ctx to authenticated;

-- ---- helpers ---------------------------------------------------------------
create function pg_temp.ok(p_area text, p_kind text, p_name text, p_cond boolean, p_detail text default '')
returns void language plpgsql as $$
begin
  insert into t_results(area,kind,name,verdict,detail)
  values(p_area,p_kind,p_name,case when coalesce(p_cond,false) then 'PASS' else 'FAIL' end,p_detail);
end $$;
-- The statement must be refused with an error starting with p_expect ('' = any error).
create function pg_temp.fails(p_area text, p_kind text, p_name text, p_sql text, p_expect text)
returns void language plpgsql as $$
begin
  execute p_sql;
  insert into t_results(area,kind,name,verdict,detail) values(p_area,p_kind,p_name,'FAIL','accepted, but should be refused');
exception when others then
  insert into t_results(area,kind,name,verdict,detail)
  values(p_area,p_kind,p_name,case when sqlerrm like p_expect||'%' then 'PASS' else 'FAIL' end,
         case when sqlerrm like p_expect||'%' then left(sqlerrm,90) else 'wrong error: '||left(sqlerrm,160) end);
end $$;
-- Records what happens, then undoes it: no rule was set for this behaviour.
create function pg_temp.observe(p_area text, p_name text, p_sql text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'OBSERVED_ACCEPTED';
  exception when others then
    insert into t_results(area,kind,name,verdict,detail)
    values(p_area,'observe',p_name,'INFO',case when sqlerrm='OBSERVED_ACCEPTED' then 'accepted' else 'refused: '||left(sqlerrm,150) end);
  end;
end $$;
-- Runs a statement and keeps its effect; returns 'ok' or the error text.
create function pg_temp.try_sql(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'ok'; exception when others then return left(sqlerrm,150); end $$;
create function pg_temp.cash() returns numeric language sql as $$
  select cash_balance_as_of(c.shop,c.acct,current_date) from t_ctx c $$;
create function pg_temp.stock_qty() returns numeric language sql as $$
  select coalesce(sum(qty_in_lots),0) from v_stock_value v join t_ctx c on v.shop_id=c.shop and v.product_id=c.a $$;
create function pg_temp.stock_value() returns numeric language sql as $$
  select coalesce(sum(value),0) from v_stock_value v join t_ctx c on v.shop_id=c.shop and v.product_id=c.a $$;
create function pg_temp.due(p_party uuid) returns numeric language sql as $$
  select coalesce(sum(balance),0) from v_bill_balances v join party_bills b on b.id=v.bill_id where b.party_id=p_party $$;
create function pg_temp.line(p_product uuid, p_unit uuid, p_qty numeric, p_price numeric) returns jsonb language sql as $$
  select jsonb_build_object('product_id',p_product,'unit_id',p_unit,'qty_entered',p_qty,'unit_price',p_price) $$;

-- ---- fixtures (as the owner of the database, then the app's role) ----------
do $$ declare s uuid; s2 uuid; a uuid; x uuid; u uuid; bx uuid; o uuid; c1 uuid; c2 uuid; sp uuid; l uuid; ac uuid; begin
 select id into o from auth.users order by id limit 1;
 if o is null then raise exception 'TEST_PREREQUISITE: auth user required'; end if;
 insert into shops(name) values('Rollback full test') returning id into s; perform seed_new_shop(s);
 insert into shops(name) values('Rollback other shop') returning id into s2; perform seed_new_shop(s2);
 insert into shop_members(shop_id,user_id,role) values(s,o,'owner'),(s2,o,'owner');
 select id into u from units where shop_id=s and name='PIECE';
 insert into units(shop_id,name) values(s,'QABOX') returning id into bx;
 insert into products(shop_id,name,base_unit_id) values(s,'Full product',u) returning id into a;
 insert into product_units(shop_id,product_id,unit_id,factor) values(s,a,bx,10);
 insert into products(shop_id,name,base_unit_id) select s2,'Other shop product',id from units where shop_id=s2 and name='PIECE' returning id into x;
 insert into parties(shop_id,name,phone,kind) values(s,'Full customer','01700000901','customer') returning id into c1;
 insert into parties(shop_id,name,phone,kind) values(s,'No-due customer','01700000902','customer') returning id into c2;
 insert into parties(shop_id,name,phone,kind) values(s,'Full supplier','01700000903','supplier') returning id into sp;
 insert into parties(shop_id,name,phone,kind) values(s,'Full lender','01700000904','lender') returning id into l;
 select id into ac from cash_accounts where shop_id=s and is_default;
 -- Last month is closed, as a month lock would leave it.
 insert into accounting_periods(shop_id,period_month,status,closed_at,closed_by) values(s,(date_trunc('month',current_date)-interval '1 month')::date,'closed',now(),o);
 insert into t_ctx values(s,s2,a,x,u,bx,c1,c2,sp,l,o,ac);
 perform set_config('request.jwt.claim.sub',o::text,true); perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
end $$;
set local role authenticated;

do $$
declare c record; d jsonb; c0 numeric; q0 numeric; v0 numeric; r0 numeric; p0 numeric; t text;
  p1 uuid; p2 uuid; s1 uuid; s2 uuid; s3 uuid; pay uuid; ln uuid; loan uuid; adj uuid; exp uuid; cap uuid; bill uuid;
  lastmonth date := (date_trunc('month',current_date)-interval '1 month')::date + 14;
begin
 select * into c from t_ctx;

 -- =========================== OPENING CASH ===============================
 perform set_opening_cash(c.shop,jsonb_build_object('business_date',current_date,'amount',1000));
 perform pg_temp.ok('opening','normal','opening cash 1000 is the drawer',pg_temp.cash()=1000,pg_temp.cash()::text);
 perform pg_temp.fails('opening','invalid','negative opening cash refused',
   format('select set_opening_cash(%L,%L::jsonb)',c.shop,jsonb_build_object('business_date',current_date,'amount',-5)),'');

 -- =============================== PURCHASE ===============================
 -- 10 x 10 cash: drawer -100, stock +10, value +100.
 c0:=pg_temp.cash(); q0:=pg_temp.stock_qty(); v0:=pg_temp.stock_value();
 d:=post_purchase(c.shop,jsonb_build_object('business_date',current_date,'cash_paid',100,'idempotency_key','full-pur-cash-1',
   'lines',jsonb_build_array(pg_temp.line(c.a,c.u,10,10))));
 p1:=(d->>'purchase_id')::uuid;
 perform pg_temp.ok('purchase','normal','cash purchase 10x10: cash -100, stock +10, value +100',
   pg_temp.cash()=c0-100 and pg_temp.stock_qty()=q0+10 and pg_temp.stock_value()=v0+100);
 -- Same key again = the same purchase, not a second one.
 perform post_purchase(c.shop,jsonb_build_object('business_date',current_date,'cash_paid',100,'idempotency_key','full-pur-cash-1',
   'lines',jsonb_build_array(pg_temp.line(c.a,c.u,10,10))));
 perform pg_temp.ok('purchase','critical','retry with the same key posts once',
   pg_temp.cash()=c0-100 and (select count(*) from purchases where shop_id=c.shop)=1);
 -- 5 x 12 on credit: supplier owed 60, drawer unchanged.
 c0:=pg_temp.cash(); p0:=pg_temp.due(c.supp);
 d:=post_purchase(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.supp,'cash_paid',0,
   'lines',jsonb_build_array(pg_temp.line(c.a,c.u,5,12))));
 p2:=(d->>'purchase_id')::uuid;
 perform pg_temp.ok('purchase','normal','credit purchase 5x12: supplier owed +60, cash same',pg_temp.due(c.supp)=p0+60 and pg_temp.cash()=c0);
 -- 2 x 10, paid 5, freight 4: owed +15, cash -9, stock value +24 (freight is cost).
 c0:=pg_temp.cash(); p0:=pg_temp.due(c.supp); v0:=pg_temp.stock_value();
 perform post_purchase(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.supp,'cash_paid',5,'extra_cost',4,
   'lines',jsonb_build_array(pg_temp.line(c.a,c.u,2,10))));
 perform pg_temp.ok('purchase','edge','part paid with freight: owed +15, cash -9, value +24',
   pg_temp.due(c.supp)=p0+15 and pg_temp.cash()=c0-9 and pg_temp.stock_value()=v0+24);
 -- 3 x 3.335 paid in full: 10.005 -> 10.01 exactly.
 c0:=pg_temp.cash();
 perform post_purchase(c.shop,jsonb_build_object('business_date',current_date,'pay_in_full',true,
   'lines',jsonb_build_array(pg_temp.line(c.a,c.u,3,3.335))));
 perform pg_temp.ok('purchase','edge','fractional rate 3 x 3.335 paid in full = 10.01',pg_temp.cash()=c0-10.01);
 -- 1 box = 10 pieces at 100 a box: stock +10 pieces, value +100.
 q0:=pg_temp.stock_qty(); v0:=pg_temp.stock_value(); c0:=pg_temp.cash();
 perform post_purchase(c.shop,jsonb_build_object('business_date',current_date,'pay_in_full',true,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.a,'unit_id',c.box,'qty_entered',1,'unit_price',10))));
 perform pg_temp.ok('purchase','edge','1 box (=10 pieces) at 10 a piece: stock +10, value +100, cash -100',
   pg_temp.stock_qty()=q0+10 and pg_temp.stock_value()=v0+100 and pg_temp.cash()=c0-100,
   format('qty %s value %s cash %s',pg_temp.stock_qty()-q0,pg_temp.stock_value()-v0,pg_temp.cash()-c0));
 -- Refusals.
 perform pg_temp.fails('purchase','invalid','quantity 0 refused',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'cash_paid',0,'party_id',c.supp,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,0,10)))),'');
 perform pg_temp.fails('purchase','invalid','negative price refused',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'cash_paid',0,'party_id',c.supp,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,-10)))),'');
 perform pg_temp.fails('purchase','invalid','paying more than the goods refused',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'cash_paid',50,'party_id',c.supp,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,10)))),'CASH_EXCEEDS_TOTAL');
 perform pg_temp.fails('purchase','invalid','credit purchase without a supplier refused',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'cash_paid',0,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,10)))),'PARTY_REQUIRED');
 perform pg_temp.fails('purchase','invalid','no lines refused',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'cash_paid',0,'party_id',c.supp,'lines','[]'::jsonb)),'');
 perform pg_temp.fails('purchase','critical','another shop''s product refused',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'cash_paid',0,'party_id',c.supp,'lines',jsonb_build_array(pg_temp.line(c.x2,c.u,1,10)))),'');
 perform pg_temp.fails('purchase','critical','paying more cash than the drawer holds refused',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1000,100)))),'INSUFFICIENT_CASH');
 perform pg_temp.fails('purchase','critical','entry in a closed month refused',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',lastmonth,'cash_paid',0,'party_id',c.supp,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,10)))),'PERIOD_CLOSED');

 -- ================================= SALE =================================
 -- Lots so far, oldest first: 10@10, 5@12, 2@12 (10 + freight 2), 3@3.3367, 10@10.
 -- Cash sale 12 x 20 = 240: COGS 10x10 + 2x12 = 124.
 c0:=pg_temp.cash(); q0:=pg_temp.stock_qty(); v0:=pg_temp.stock_value();
 d:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'pay_in_full',true,'idempotency_key','full-sale-cash-1',
   'lines',jsonb_build_array(pg_temp.line(c.a,c.u,12,20))));
 s1:=(d->>'sale_id')::uuid;
 perform pg_temp.ok('sale','normal','cash sale 12x20: cash +240, stock -12',pg_temp.cash()=c0+240 and pg_temp.stock_qty()=q0-12);
 perform pg_temp.ok('sale','critical','FIFO cost of 12 = 10x10 + 2x12 = 124',
   (select sum(cogs_amount) from sale_lines where sale_id=s1)=124 and pg_temp.stock_value()=v0-124,
   (select sum(cogs_amount) from sale_lines where sale_id=s1)::text);
 perform post_sale(c.shop,jsonb_build_object('business_date',current_date,'pay_in_full',true,'idempotency_key','full-sale-cash-1',
   'lines',jsonb_build_array(pg_temp.line(c.a,c.u,12,20))));
 perform pg_temp.ok('sale','critical','retry with the same key sells once',pg_temp.cash()=c0+240 and pg_temp.stock_qty()=q0-12);
 -- Credit 3 x 20 = 60, received 10: customer owes 50.
 c0:=pg_temp.cash(); r0:=pg_temp.due(c.cust);
 d:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',10,
   'lines',jsonb_build_array(pg_temp.line(c.a,c.u,3,20))));
 s2:=(d->>'sale_id')::uuid;
 perform pg_temp.ok('sale','normal','credit sale 60, received 10: owes +50, cash +10',pg_temp.due(c.cust)=r0+50 and pg_temp.cash()=c0+10);
 -- 1 x 100.50 with 1% off, paid in full: discount 1.01, cash +99.49.
 c0:=pg_temp.cash();
 d:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'pay_in_full',true,'bill_discount_percent',1,
   'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,100.50))));
 s3:=(d->>'sale_id')::uuid;
 perform pg_temp.ok('sale','edge','1% of 100.50 = 1.01; paid in full 99.49',
   (select bill_discount from sales where id=s3)=1.01 and pg_temp.cash()=c0+99.49);
 -- Discount in taka equal to the whole bill.
 perform pg_temp.observe('sale','a bill discounted to exactly 0',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'bill_discount',20,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))));
 perform pg_temp.fails('sale','invalid','selling more than the stock refused',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,10000,20)))),'INSUFFICIENT_STOCK');
 perform pg_temp.fails('sale','invalid','credit sale without a customer refused',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'cash_paid',0,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'PARTY_REQUIRED');
 perform pg_temp.fails('sale','invalid','receiving more than the bill refused',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'cash_paid',25,'party_id',c.cust,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'CASH_EXCEEDS_TOTAL');
 perform pg_temp.fails('sale','invalid','discount of 101% refused',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'bill_discount_percent',101,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'INVALID_DISCOUNT');
 perform pg_temp.fails('sale','invalid','discount larger than the bill refused',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'cash_paid',0,'party_id',c.cust,'bill_discount',30,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'');
 perform pg_temp.fails('sale','invalid','negative quantity refused',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,-1,20)))),'');
 perform pg_temp.fails('sale','critical','sale in a closed month refused',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',lastmonth,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'PERIOD_CLOSED');
 perform pg_temp.fails('sale','critical','sale in a unit the product has no conversion for refused',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(c.a,
     (select id from units where shop_id=c.shop and name<>'PIECE' and name<>'QABOX' limit 1),1,20)))),'');

 -- =============================== PAYMENTS ===============================
 -- Customer owes 50 on s2: pays 20 -> owes 30.
 c0:=pg_temp.cash(); r0:=pg_temp.due(c.cust);
 perform record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'party_side','customer','direction','in','amount',20));
 perform pg_temp.ok('payment','normal','customer pays 20: owes -20, cash +20',pg_temp.due(c.cust)=r0-20 and pg_temp.cash()=c0+20);
 perform pg_temp.fails('payment','invalid','one paisa more than owed refused',format('select record_payment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.cust,'party_side','customer','direction','in','amount',pg_temp.due(c.cust)+0.01)),'OVERPAYMENT');
 perform pg_temp.fails('payment','invalid','payment of 0 refused',format('select record_payment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.cust,'party_side','customer','direction','in','amount',0)),'');
 perform pg_temp.fails('payment','invalid','payment from someone who owes nothing refused',format('select record_payment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.cust2,'party_side','customer','direction','in','amount',5)),'OVERPAYMENT');
 perform pg_temp.fails('payment','invalid','unknown direction refused',format('select record_payment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.cust,'party_side','customer','direction','sideways','amount',5)),'');
 -- Supplier owed 75: pay it all, then undo the payment.
 c0:=pg_temp.cash(); p0:=pg_temp.due(c.supp);
 d:=record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.supp,'party_side','supplier','direction','out','amount',p0));
 pay:=(d->>'payment_id')::uuid;
 perform pg_temp.ok('payment','edge','paying a supplier exactly what is owed leaves 0',pg_temp.due(c.supp)=0 and pg_temp.cash()=c0-p0,p0::text);
 perform reverse_document(c.shop,'payment',pay,'Full test');
 perform pg_temp.ok('payment','critical','undoing a payment restores the debt and the cash',pg_temp.due(c.supp)=p0 and pg_temp.cash()=c0);
 perform pg_temp.fails('payment','critical','undoing the same payment twice refused',
   format('select reverse_document(%L,%L,%L,%L)',c.shop,'payment',pay,'again'),'ALREADY_REVERSED');
 -- Owe the supplier more than the drawer holds (a big credit purchase), then try
 -- to pay it all in cash: refused, and nothing moves.
 d:=post_purchase(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.supp,'cash_paid',0,
   'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,pg_temp.cash()+500))));
 c0:=pg_temp.cash(); p0:=pg_temp.due(c.supp);
 perform pg_temp.fails('payment','critical','paying a supplier more cash than the drawer holds refused',format('select record_payment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.supp,'party_side','supplier','direction','out','amount',c0+1)),'INSUFFICIENT_CASH');
 perform pg_temp.ok('payment','critical','the refused payment moved nothing',pg_temp.cash()=c0 and pg_temp.due(c.supp)=p0);
 perform pg_temp.fails('security','critical','the app cannot switch the drawer guard off (allow_negative is for imports only)',format('select record_payment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.supp,'party_side','supplier','direction','out','amount',c0+1,'allow_negative',true)),'');
 -- Undo the big purchase so the rest of the test works on the same figures.
 perform reverse_document(c.shop,'purchase',(d->>'purchase_id')::uuid,'Full test');

 -- ================================ RETURNS ===============================
 -- Customer owes 30; return 1 of s2 at 20: settles 20 of the due, no cash.
 c0:=pg_temp.cash(); r0:=pg_temp.due(c.cust); q0:=pg_temp.stock_qty();
 select id into ln from sale_lines where sale_id=s2;
 d:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','party_id',c.cust,'original_sale_id',s2,'refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',1,'unit_price',20))));
 perform pg_temp.ok('return','normal','sale return 20 against a due of 30: due -20, cash same, stock +1',
   pg_temp.due(c.cust)=r0-20 and pg_temp.cash()=c0 and pg_temp.stock_qty()=q0+1);
 perform pg_temp.fails('return','invalid','returning more than was sold refused',format('select post_return(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','sale_return','party_id',c.cust,'original_sale_id',s2,'refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',5,'unit_price',20)))),'RETURN_EXCEEDS_ORIGINAL');
 -- Return 2 more: 40, due is 10 -> 10 settles the due, 30 is refunded in cash.
 c0:=pg_temp.cash(); r0:=pg_temp.due(c.cust);
 perform post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','party_id',c.cust,'original_sale_id',s2,'refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',2,'unit_price',20))));
 perform pg_temp.ok('return','edge','return 40 against a due of 10: due 0, cash refunded 30',
   pg_temp.due(c.cust)=0 and pg_temp.cash()=c0-(40-r0),format('due before %s cash change %s',r0,pg_temp.cash()-c0));
 -- Purchase return 1 of p2 at 12: supplier owed -12.
 p0:=pg_temp.due(c.supp); c0:=pg_temp.cash();
 select id into ln from purchase_lines where purchase_id=p2;
 perform post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','purchase_return','party_id',c.supp,'original_purchase_id',p2,'refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',1,'unit_price',12))));
 perform pg_temp.ok('return','normal','purchase return 12: supplier owed -12, cash same',pg_temp.due(c.supp)=p0-12 and pg_temp.cash()=c0);
 perform pg_temp.fails('return','critical','return against another sale''s line refused',format('select post_return(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','sale_return','party_id',c.cust,'original_sale_id',s1,'refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',(select id from sale_lines where sale_id=s2),'qty_base',1,'unit_price',20)))),'');

 -- ============================ CANCEL / REVERSE ===========================
 c0:=pg_temp.cash(); q0:=pg_temp.stock_qty();
 perform reverse_document(c.shop,'sale',s3,'Full test');
 perform pg_temp.ok('reverse','normal','cancelling a paid sale returns its stock and its cash',pg_temp.cash()=c0-99.49 and pg_temp.stock_qty()=q0+1);
 perform pg_temp.fails('reverse','critical','cancelling the same sale twice refused',format('select reverse_document(%L,%L,%L,%L)',c.shop,'sale',s3,'again'),'ALREADY_REVERSED');
 perform pg_temp.fails('reverse','critical','returning goods from a cancelled sale refused',format('select post_return(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','sale_return','party_id',c.cust,'original_sale_id',s3,'refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',(select id from sale_lines where sale_id=s3),'qty_base',1,'unit_price',99.49)))),'');
 perform pg_temp.observe('reverse','cancelling a sale that has returns against it',format('select reverse_document(%L,%L,%L,%L)',c.shop,'sale',s2,'test'));
 perform pg_temp.fails('reverse','invalid','cancelling something that does not exist refused',
   format('select reverse_document(%L,%L,%L,%L)',c.shop,'sale',gen_random_uuid(),'x'),'');

 -- ========================= EXPENSE / WITHDRAWAL ==========================
 c0:=pg_temp.cash();
 d:=post_expense(c.shop,jsonb_build_object('business_date',current_date,'amount',50,'note','Full test rent'));
 exp:=(d->>'expense_id')::uuid;
 perform pg_temp.ok('expense','normal','expense 50: cash -50',pg_temp.cash()=c0-50);
 perform reverse_document(c.shop,'expense',exp,'Full test');
 perform pg_temp.ok('expense','normal','undoing the expense restores the cash',pg_temp.cash()=c0);
 perform pg_temp.fails('expense','invalid','expense of 0 refused',format('select post_expense(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'amount',0,'note','x')),'');
 perform pg_temp.fails('expense','invalid','negative expense refused',format('select post_expense(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'amount',-5,'note','x')),'');
 perform pg_temp.observe('expense','an expense larger than the drawer',format('select post_expense(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'amount',pg_temp.cash()+1000,'note','x')));
 c0:=pg_temp.cash();
 perform post_cash_withdrawal(c.shop,jsonb_build_object('business_date',current_date,'amount',10,'reason','Full test'));
 perform pg_temp.ok('withdrawal','normal','withdrawal 10: cash -10',pg_temp.cash()=c0-10);
 perform pg_temp.fails('withdrawal','critical','withdrawing more than the drawer refused',format('select post_cash_withdrawal(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'amount',pg_temp.cash()+1,'reason','x')),'INSUFFICIENT_CASH');
 perform pg_temp.fails('withdrawal','invalid','withdrawal of 0 refused',format('select post_cash_withdrawal(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'amount',0,'reason','x')),'');

 -- ========================= INVESTMENT AND LOANS ==========================
 c0:=pg_temp.cash();
 d:=post_capital_movement(c.shop,jsonb_build_object('business_date',current_date,'kind','in','amount',100,'note','Full test'));
 cap:=(d->>'capital_id')::uuid;
 perform pg_temp.ok('capital','normal','investment 100: cash +100',pg_temp.cash()=c0+100);
 perform reverse_document(c.shop,'capital_movement',cap,'Full test');
 perform pg_temp.ok('capital','normal','undoing the investment restores the cash',pg_temp.cash()=c0);
 perform pg_temp.fails('capital','invalid','investment of 0 refused',format('select post_capital_movement(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','in','amount',0)),'');
 perform pg_temp.fails('loan','invalid','a new loan without a lender party refused',format('select post_loan(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'lender_name','Nobody','principal',100)),'LENDER_PARTY_REQUIRED');
 c0:=pg_temp.cash();
 d:=post_loan(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.lender,'lender_name','Full lender','principal',200));
 loan:=(d->>'loan_id')::uuid;
 perform pg_temp.ok('loan','normal','loan 200: cash +200, lender owed 200',pg_temp.cash()=c0+200 and pg_temp.due(c.lender)=200);
 d:=record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.lender,'party_side','loan','direction','out','amount',50));
 perform pg_temp.ok('loan','normal','repay 50: owed 150, cash -50',pg_temp.due(c.lender)=150 and pg_temp.cash()=c0+150);
 perform pg_temp.fails('loan','invalid','repaying 0.01 more than owed refused',format('select record_payment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.lender,'party_side','loan','direction','out','amount',150.01)),'OVERPAYMENT');
 perform pg_temp.fails('loan','critical','undoing a loan that has repayments refused',
   format('select reverse_document(%L,%L,%L,%L)',c.shop,'loan',loan,'x'),'HAS_PAYMENTS');
 perform reverse_document(c.shop,'payment',(d->>'payment_id')::uuid,'Full test');
 perform reverse_document(c.shop,'loan',loan,'Full test');
 perform pg_temp.ok('loan','normal','repayment undone, then loan undone: cash and debt back',pg_temp.cash()=c0 and pg_temp.due(c.lender)=0);

 -- ============================== ADJUSTMENTS ==============================
 q0:=pg_temp.stock_qty(); v0:=pg_temp.stock_value();
 d:=post_adjustment(c.shop,jsonb_build_object('business_date',current_date,'kind','correction_in','product_id',c.a,'unit_id',c.u,'qty_entered',2,'unit_cost',10,'note','Full test found'));
 adj:=(d->>'adjustment_id')::uuid;
 perform pg_temp.ok('adjustment','normal','found 2 at 10: stock +2, value +20',pg_temp.stock_qty()=q0+2 and pg_temp.stock_value()=v0+20);
 perform reverse_document(c.shop,'adjustment',adj,'Full test');
 perform pg_temp.ok('adjustment','normal','undoing it restores stock and value',pg_temp.stock_qty()=q0 and pg_temp.stock_value()=v0);
 perform post_adjustment(c.shop,jsonb_build_object('business_date',current_date,'kind','damage','product_id',c.a,'unit_id',c.u,'qty_entered',1,'note','Full test broken'));
 perform pg_temp.ok('adjustment','normal','broken 1: stock -1, value down by its cost',pg_temp.stock_qty()=q0-1 and pg_temp.stock_value()<v0);
 perform pg_temp.fails('adjustment','invalid','removing more than the stock refused',format('select post_adjustment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','damage','product_id',c.a,'unit_id',c.u,'qty_entered',100000,'note','x')),'');
 perform pg_temp.fails('adjustment','invalid','an unknown kind refused',format('select post_adjustment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','sideways','product_id',c.a,'unit_id',c.u,'qty_entered',1,'note','x')),'');

 -- ========================= PRODUCTS AND ARCHIVE ==========================
 perform create_product(c.shop,'Full new product',c.u,'Test');
 perform pg_temp.ok('product','normal','a new product is created',exists(select 1 from products where shop_id=c.shop and name='Full new product'));
 perform pg_temp.ok('product','edge','a product with no category is created (the screen allows it)',
   (select pg_temp.try_sql(format('select create_product(%L,%L,%L,%L)',c.shop,'Full no category',c.u,'')))='ok',
   (select pg_temp.try_sql(format('select 1 from products where shop_id=%L and name=%L',c.shop,'Full no category'))));
 perform pg_temp.fails('product','invalid','a product with an empty name refused',format('select create_product(%L,%L,%L,%L)',c.shop,'  ',c.u,''),'');
 perform pg_temp.observe('product','a second product with the same name',format('select create_product(%L,%L,%L,%L)',c.shop,'Full new product',c.u,''));
 select b.id into bill from party_bills b join v_bill_balances v on v.bill_id=b.id where b.party_id=c.supp and v.balance>0 limit 1;
 perform pg_temp.observe('archive','archiving a bill that still has a balance',format('select archive_party_bill(%L,%L,%L)',c.shop,bill,'test'));

 -- ==================== NEGATIVE AND OVER-LIMIT VALUES ======================
 -- Every number the app sends, given a negative value or one above its limit.
 -- Each must be refused and leave nothing behind.
 c0:=pg_temp.cash(); q0:=pg_temp.stock_qty(); r0:=pg_temp.due(c.cust); p0:=pg_temp.due(c.supp);
 perform pg_temp.fails('limits','invalid','sale: negative cash received',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',-5,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'');
 perform pg_temp.fails('limits','invalid','sale: negative bill discount',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',0,'bill_discount',-5,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'');
 perform pg_temp.fails('limits','invalid','sale: negative discount percent',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'bill_discount_percent',-5,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'INVALID_DISCOUNT');
 perform pg_temp.fails('limits','invalid','sale: negative line discount',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)||jsonb_build_object('line_discount',-5)))),'');
 perform pg_temp.fails('limits','invalid','sale: line discount larger than the line',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)||jsonb_build_object('line_discount',25)))),'');
 perform pg_temp.fails('limits','invalid','sale: price NaN',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'lines',jsonb_build_array(jsonb_build_object('product_id',c.a,'unit_id',c.u,'qty_entered',1,'unit_price','NaN')))),'');
 perform pg_temp.fails('limits','invalid','sale: price Infinity',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'lines',jsonb_build_array(jsonb_build_object('product_id',c.a,'unit_id',c.u,'qty_entered',1,'unit_price','Infinity')))),'');
 perform pg_temp.fails('limits','invalid','sale: quantity 0',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,0,20)))),'');
 perform pg_temp.fails('limits','invalid','purchase: negative cash paid',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.supp,'cash_paid',-5,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,10)))),'');
 perform pg_temp.fails('limits','invalid','purchase: negative freight',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.supp,'cash_paid',0,'extra_cost',-5,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,10)))),'');
 perform pg_temp.fails('limits','invalid','purchase: negative bill discount',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.supp,'cash_paid',0,'bill_discount',-5,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,10)))),'');
 perform pg_temp.fails('limits','invalid','purchase: discount larger than the goods',format('select post_purchase(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.supp,'cash_paid',0,'bill_discount',15,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,10)))),'INVALID_DISCOUNT');
 perform pg_temp.fails('limits','invalid','sale: discount larger than the bill says so clearly',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',0,'bill_discount',30,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'INVALID_DISCOUNT');
 perform pg_temp.fails('limits','invalid','payment: negative amount',format('select record_payment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.supp,'party_side','supplier','direction','out','amount',-5)),'');
 select id into ln from sale_lines where sale_id=s1;
 perform pg_temp.fails('limits','invalid','return: negative quantity',format('select post_return(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','sale_return','original_sale_id',s1,'refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',-1,'unit_price',20)))),'');
 perform pg_temp.fails('limits','invalid','return: quantity 0',format('select post_return(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','sale_return','original_sale_id',s1,'refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',0,'unit_price',20)))),'');
 -- The screen asks for 1000 back on a line sold at 20: the database prices the
 -- return from the original bill, so exactly 20 goes back, never 1000.
 d:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','original_sale_id',s1,'refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',1,'unit_price',1000))));
 perform pg_temp.ok('limits','critical','return: asking 1000 back on a line sold at 20 refunds exactly 20',pg_temp.cash()=c0-20,(pg_temp.cash()-c0)::text);
 perform reverse_document(c.shop,'return',(d->>'return_id')::uuid,'Full test');
 perform pg_temp.fails('limits','invalid','return: negative price',format('select post_return(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','sale_return','original_sale_id',s1,'refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',1,'unit_price',-20)))),'');
 perform pg_temp.fails('limits','invalid','loan: negative amount',format('select post_loan(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.lender,'lender_name','Full lender','principal',-100)),'');
 perform pg_temp.fails('limits','invalid','investment: negative amount',format('select post_capital_movement(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','in','amount',-100)),'');
 perform pg_temp.fails('limits','invalid','withdrawal: negative amount',format('select post_cash_withdrawal(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'amount',-10,'reason','x')),'');
 perform pg_temp.fails('limits','invalid','adjustment: negative quantity',format('select post_adjustment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','damage','product_id',c.a,'unit_id',c.u,'qty_entered',-2,'note','x')),'');
 perform pg_temp.fails('limits','invalid','adjustment: found stock with a negative cost',format('select post_adjustment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'kind','correction_in','product_id',c.a,'unit_id',c.u,'qty_entered',1,'unit_cost',-10,'note','x')),'');
 perform pg_temp.fails('limits','invalid','edit: a sale edited to a negative quantity',format('select edit_document(%L,%L,%L,%L::jsonb,%L)',c.shop,'sale',s1,
   jsonb_build_object('idempotency_key','limits-edit-neg','business_date',current_date,'keep_payment',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,-1,20))),'x'),'');
 perform pg_temp.fails('limits','invalid','an amount too large to store',format('select post_expense(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'amount',1e20,'note','x')),'');
 -- No entry after the shop's today (86); the shop's calendar is Asia/Dhaka.
 perform pg_temp.fails('limits','invalid','an entry dated far in the future (2099) refused',format('select post_capital_movement(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date','2099-01-01','kind','in','amount',1)),'FUTURE_DATE');
 perform pg_temp.fails('limits','invalid','a sale dated tomorrow refused',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',(now() at time zone 'Asia/Dhaka')::date+1,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'FUTURE_DATE');
 perform pg_temp.fails('limits','invalid','a payment dated tomorrow refused',format('select record_payment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',(now() at time zone 'Asia/Dhaka')::date+1,'party_id',c.supp,'party_side','supplier','direction','out','amount',1)),'FUTURE_DATE');
 perform pg_temp.fails('limits','invalid','an edit moved to tomorrow refused',format('select edit_document(%L,%L,%L,%L::jsonb,%L)',c.shop,'sale',s1,
   jsonb_build_object('idempotency_key','limits-edit-future','business_date',(now() at time zone 'Asia/Dhaka')::date+1,'keep_payment',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,12,20))),'x'),'FUTURE_DATE');
 d:=post_capital_movement(c.shop,jsonb_build_object('business_date',(now() at time zone 'Asia/Dhaka')::date,'kind','in','amount',1));
 perform pg_temp.ok('limits','edge','an entry dated today (the shop''s day) is accepted',d ? 'capital_id');
 perform reverse_document(c.shop,'capital_movement',(d->>'capital_id')::uuid,'Full test');
 perform pg_temp.ok('limits','critical','none of the refused values left anything behind',
   pg_temp.cash()=c0 and pg_temp.stock_qty()=q0 and pg_temp.due(c.cust)=r0 and pg_temp.due(c.supp)=p0,
   format('cash %s stock %s cust %s supp %s',pg_temp.cash()-c0,pg_temp.stock_qty()-q0,pg_temp.due(c.cust)-r0,pg_temp.due(c.supp)-p0));

 -- ================================ SECURITY ===============================
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('request.jwt.claim.sub'),'role','authenticated')::text,true);
 perform pg_temp.fails('security','critical','someone who is not a member cannot sell',format('select post_sale(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(c.a,c.u,1,20)))),'NOT_A_MEMBER');
 perform pg_temp.fails('security','critical','someone who is not a member cannot pay out',format('select record_payment(%L,%L::jsonb)',c.shop,
   jsonb_build_object('business_date',current_date,'party_id',c.supp,'party_side','supplier','direction','out','amount',1)),'NOT_A_MEMBER');
 perform pg_temp.fails('security','critical','someone who is not a member cannot cancel a sale',
   format('select reverse_document(%L,%L,%L,%L)',c.shop,'sale',s1,'x'),'');
 perform set_config('request.jwt.claim.sub',c.owner_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',c.owner_id,'role','authenticated')::text,true);

 -- ========================= THE BOOKS AGREE =========================
 perform pg_temp.ok('books','critical','cash never went below zero',
   not exists(select 1 from generate_series(current_date-1,current_date,'1 day') g where cash_balance_as_of(c.shop,c.acct,g::date)<0));
 perform pg_temp.ok('books','critical','stock reconciles (lots = movements)',not exists(select 1 from v_stock_reconciliation where shop_id=c.shop));
 perform pg_temp.ok('books','critical','no bill is negative',not exists(select 1 from v_bill_balances where shop_id=c.shop and balance<0));
 perform pg_temp.ok('books','critical','snapshot cash = drawer',(select cash_in_hand from business_snapshot(c.shop,current_date))=pg_temp.cash(),
   (select cash_in_hand from business_snapshot(c.shop,current_date))::text||' vs '||pg_temp.cash());
 perform pg_temp.ok('books','critical','snapshot receivable = sum of customer bills',
   (select receivable from business_snapshot(c.shop,current_date))=(select coalesce(sum(balance),0) from v_bill_balances where shop_id=c.shop and direction='receivable'));
 perform pg_temp.ok('books','critical','snapshot payable = sum of supplier and loan bills',
   (select payable from business_snapshot(c.shop,current_date))=(select coalesce(sum(balance),0) from v_bill_balances where shop_id=c.shop and direction='payable'));
 perform pg_temp.ok('books','critical','snapshot stock value = stock lots',
   (select stock_value from business_snapshot(c.shop,current_date))=(select coalesce(sum(value),0) from v_stock_value where shop_id=c.shop));
 perform pg_temp.ok('books','critical','profit = net revenue - net cost - adjustment loss',
   (select profit=net_revenue-net_cost-adjustment_loss from profit_summary(c.shop,current_date,current_date)));
 perform pg_temp.ok('books','critical','product report revenue = profit report net revenue',
   (select coalesce(sum(revenue),0) from product_sales_summary(c.shop,current_date,current_date))
   =(select net_revenue from profit_summary(c.shop,current_date,current_date)),
   (select coalesce(sum(revenue),0) from product_sales_summary(c.shop,current_date,current_date))::text||' vs '||
   (select net_revenue from profit_summary(c.shop,current_date,current_date)));
 perform pg_temp.ok('books','critical','shop_cash = drawer',(select cash_in_hand from shop_cash(c.shop))=pg_temp.cash());
end $$;
reset role;
select n, area, kind, name, verdict, detail from t_results order by n;
select count(*) filter (where verdict='PASS') as passed, count(*) filter (where verdict='FAIL') as failed,
       count(*) filter (where verdict='INFO') as to_review,
       case when count(*) filter (where verdict='FAIL')=0 then 'FULL DB TEST: NO FAILURES - fixtures roll back'
            else 'FULL DB TEST: FAILURES - see the list above' end as result
from t_results;
rollback;
