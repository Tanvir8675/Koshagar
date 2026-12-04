-- STAGING ONLY: pntsyrtjjpdfdswxbufb, SQL Editor postgres role.
-- Run the ENTIRE file. Synthetic shops only. Keep the final ROLLBACK.
begin;
set local lock_timeout='10s';
create temporary table backup_test_context(source uuid,target uuid,owner_id uuid,party uuid,product uuid,unit_id uuid);
do $$
declare s uuid;t uuid;u uuid;p uuid;i uuid;owner_id uuid;
begin
 select id into owner_id from auth.users order by id limit 1;
 if owner_id is null then raise exception 'TEST_PREREQUISITE: restored auth user required'; end if;
 insert into shops(name) values('Rollback backup source') returning id into s;
 insert into shops(name) values('Rollback backup target') returning id into t;
 perform seed_new_shop(s);perform seed_new_shop(t);
 insert into shop_members(shop_id,user_id,role) values(s,owner_id,'owner'),(t,owner_id,'owner');
 select id into u from units where shop_id=s and name='PIECE';
 insert into products(shop_id,name,base_unit_id) values(s,'Backup test product',u) returning id into i;
 insert into parties(shop_id,name,phone,kind) values(s,'Backup test party','01700000001','both') returning id into p;
 insert into backup_test_context values(s,t,owner_id,p,i,u);
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
end $$;
grant select on backup_test_context to authenticated;
set local role authenticated;
do $$
declare c record;doc jsonb;pay jsonb;payload jsonb;bad jsonb;result jsonb;ln uuid;denied boolean:=false;
begin
 select * into c from backup_test_context;
 perform post_purchase(c.source,jsonb_build_object('business_date',current_date,'party_id',c.party,'cash_paid',0,'bill_discount',200,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit_id,'qty_entered',300,'unit_price',1))));
 doc:=post_sale(c.source,jsonb_build_object('business_date',current_date,'party_id',c.party,'cash_paid',0,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit_id,'qty_entered',150,'unit_price',1))));
 pay:=record_payment(c.source,jsonb_build_object('business_date',current_date,'party_id',c.party,'party_side','customer','direction','in','amount',40));
 perform reverse_document(c.source,'payment',(pay->>'payment_id')::uuid,'Synthetic backup test');
 perform record_payment(c.source,jsonb_build_object('business_date',current_date,'party_id',c.party,'party_side','customer','direction','in','amount',30));
 select id into ln from sale_lines where sale_id=(doc->>'sale_id')::uuid;
 perform post_return(c.source,jsonb_build_object('business_date',current_date,'kind','sale_return','refund_cash',0,
   'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',15))));
 payload:=export_shop_data(c.source);
 bad:=jsonb_set(payload,'{checksums,stock_value}','999999');
 begin
   perform restore_shop_data(c.target,bad);
 exception when others then
   if sqlerrm like 'RESTORE_CHECKSUM_MISMATCH:%' then denied:=true;else raise;end if;
 end;
 if not denied or exists(select 1 from sales where shop_id=c.target)
   or exists(select 1 from stock_lots where shop_id=c.target)
   or exists(select 1 from payments where shop_id=c.target) then
   raise exception 'TEST_FAIL: failed restore did not roll back';
 end if;
 result:=restore_shop_data(c.target,payload);
 if result->'checksums' is distinct from payload->'checksums' then
   raise exception 'TEST_FAIL: restored checksums differ';
 end if;
 if (select sum(qty_in_lots) from v_stock_value where shop_id=c.target) is distinct from 165::numeric
   or (select sum(value) from v_stock_value where shop_id=c.target) is distinct from 55::numeric
   or (select sum(balance) from v_bill_balances where shop_id=c.target and direction='receivable') is distinct from 105::numeric
   or (select sum(balance) from v_bill_balances where shop_id=c.target and direction='payable') is distinct from 100::numeric
   or (select sum(amount) from party_bill_offsets where shop_id=c.target) is distinct from 15::numeric
   or (select count(*) from payments where shop_id=c.target and status='reversed')<>1
   or (select count(*) from payments where shop_id=c.target and status='posted')<>1
   or exists(select 1 from v_stock_reconciliation where shop_id=c.target) then
   raise exception 'TEST_FAIL: restored history, exact cost or relationships differ';
 end if;
end $$;
reset role;
do $$ begin
 if exists(select 1 from erp_restore_context where shop_id in(select target from backup_test_context)) then
   raise exception 'TEST_FAIL: restore privilege context remains';
 end if;
end $$;
select 'STAGING BACKUP ROUNDTRIP PASSED - fixtures will roll back' as result,
 165 as stock_qty,55 as stock_value,105 as customer_due,100 as supplier_due;
rollback;
