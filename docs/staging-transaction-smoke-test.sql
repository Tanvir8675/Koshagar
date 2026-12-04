-- STAGING ONLY, after 64-74. Run the WHOLE file as the SQL Editor postgres role.
-- Synthetic shop only; business records and membership are rolled back at end.
-- Exercises database authenticated-role permissions, not browser login or concurrency.
begin;
set local lock_timeout='10s';
create temporary table erp_smoke_context(shop uuid,party uuid,product uuid,unit_id uuid,owner_id uuid);
do $$
declare s uuid; p uuid; product_id uuid; u uuid; owner_id uuid;
begin
 select id into owner_id from auth.users order by id limit 1;
 if owner_id is null then raise exception 'TEST_PREREQUISITE: restored auth user required'; end if;
 insert into shops(name) values('Rollback-only ERP smoke test') returning id into s;
 perform seed_new_shop(s);
 insert into shop_members(shop_id,user_id,role) values(s,owner_id,'owner');
 select id into u from units where shop_id=s and name='PIECE';
 insert into products(shop_id,name,base_unit_id) values(s,'Synthetic stock item',u) returning id into product_id;
 insert into parties(shop_id,name,phone,kind) values(s,'Synthetic party','01700000001','both') returning id into p;
 insert into erp_smoke_context values(s,p,product_id,u,owner_id);
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
end $$;
grant select on erp_smoke_context to authenticated;
set local role authenticated;
do $$
declare c record; purchased jsonb; sold jsonb; returned jsonb; invoice jsonb;
 source_line uuid; sale_line uuid; number text; rejected boolean:=false; cash_before numeric; payment_count bigint;
begin
 select * into c from erp_smoke_context;
 purchased:=post_purchase(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'cash_paid',0,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit_id,'qty_entered',10,'unit_price',10))));
 sold:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'cash_paid',0,
   'idempotency_key','smoke-sale-once','lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit_id,'qty_entered',5,'unit_price',20))));
 if post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'cash_paid',0,
   'idempotency_key','smoke-sale-once','lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit_id,'qty_entered',5,'unit_price',20)))) is distinct from sold
   or (select count(*) from sales where shop_id=c.shop)<>1 then raise exception 'TEST_FAIL: retry created another sale'; end if;
 perform record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'direction','in','party_side','customer','amount',40));
 select id into sale_line from sale_lines where sale_id=(sold->>'sale_id')::uuid;
 returned:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',sale_line,'qty_base',1,'unit_price',999))));
 if (returned->>'total')::numeric<>20 then raise exception 'TEST_FAIL: historical sale return price'; end if;
 select invoice_no into number from sales where id=(sold->>'sale_id')::uuid;
 invoice:=invoice_settlement(c.shop,'sale',number);
 if invoice is distinct from jsonb_build_object('total',100,'paid_at_posting',0,'later_payments',40,'return_adjustment',20,'due',40)
 then raise exception 'TEST_FAIL: sale invoice settlement %',invoice; end if;
 select count(*) into payment_count from payments where shop_id=c.shop;
 select sum(case when direction='in' then amount else -amount end) into cash_before from cash_ledger where shop_id=c.shop;
 begin
   perform record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'direction','in','party_side','customer','amount',41));
 exception when others then
   if sqlerrm like 'OVERPAYMENT:%' then rejected:=true; else raise; end if;
 end;
 if not rejected or (select count(*) from payments where shop_id=c.shop)<>payment_count
   or (select sum(case when direction='in' then amount else -amount end) from cash_ledger where shop_id=c.shop) is distinct from cash_before
 then raise exception 'TEST_FAIL: overpayment rejection or rollback'; end if;
 perform record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'direction','out','party_side','supplier','amount',30));
 select id into source_line from purchase_lines where purchase_id=(purchased->>'purchase_id')::uuid;
 returned:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','purchase_return','refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',source_line,'qty_base',2,'unit_price',999))));
 if (returned->>'total')::numeric<>20 then raise exception 'TEST_FAIL: historical purchase return price'; end if;
 select bill_no into number from purchases where id=(purchased->>'purchase_id')::uuid;
 invoice:=invoice_settlement(c.shop,'purchase',number);
 if invoice is distinct from jsonb_build_object('total',100,'paid_at_posting',0,'later_payments',30,'return_adjustment',20,'due',50)
 then raise exception 'TEST_FAIL: purchase invoice settlement %',invoice; end if;
 if (select sum(qty_in_lots) from v_stock_value where shop_id=c.shop) is distinct from 4::numeric
 or (select sum(value) from v_stock_value where shop_id=c.shop) is distinct from 40::numeric
 or exists(select 1 from v_stock_reconciliation where shop_id=c.shop)
 then raise exception 'TEST_FAIL: stock reconciliation'; end if;
end $$;
reset role;
select 'STAGING TRANSACTION SMOKE TEST PASSED - fixtures will roll back' as result,
 40 as expected_customer_due,50 as expected_supplier_due,4 as expected_stock_qty,40 as expected_stock_value;
rollback;
