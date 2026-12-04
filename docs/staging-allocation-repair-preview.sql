-- STAGING ONLY: execute the ENTIRE file. Final ROLLBACK makes this a rehearsal.
-- Do not replace ROLLBACK with COMMIT. Live repair requires separate review.
begin;
set local lock_timeout='10s';
select lock_shop_finances('33609dce-fc4d-4030-9bf6-5d1e3defc6a8');
-- Also block direct SQL writes that do not participate in the advisory lock.
lock table payment_allocations, payments, party_bills, party_bill_offsets,
  cash_ledger, stock_lots, stock_lot_consumption in share row exclusive mode;
create temporary table repair_plan(id uuid primary key,payment_id uuid,bill_id uuid,amount numeric) on commit drop;
insert into repair_plan values
 ('507cf2c2-7579-43fc-9f8a-ca050aa967c8','43922483-9379-40bd-ae2d-66afe37561f2','9abc361e-7691-4e65-9826-ab94ed313ce3',303.80),
 ('30a8ddf8-d759-48f6-a6e5-0a957cdde34c','43922483-9379-40bd-ae2d-66afe37561f2','455a9853-849b-4a4d-a72b-539f46fef539',196.20),
 ('7d07ea3b-3e2e-4def-b8eb-d1faa97d9f94','be7ae72d-2787-4231-95ec-d4746d407203','455a9853-849b-4a4d-a72b-539f46fef539',259.80),
 ('c95f9914-854e-412a-a853-dbb35a7e9429','be7ae72d-2787-4231-95ec-d4746d407203','002b66f0-78a5-4633-b30a-d084c39098be',740.20);
create temporary table repair_before on commit drop as
 select jsonb_agg(to_jsonb(a) order by a.id) as allocations from payment_allocations a join repair_plan r on r.id=a.id;
create temporary table repair_invariants on commit drop as
 select
 (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from cash_ledger x) as cash_hash,
 (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from payments x) as payments_hash,
 (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from stock_lots x) as lots_hash,
 (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from stock_lot_consumption x) as consumption_hash,
 (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from party_bill_offsets x) as offsets_hash,
 (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from party_bills x) as bills_hash,
 (select sum(balance) from v_bill_balances where shop_id='33609dce-fc4d-4030-9bf6-5d1e3defc6a8' and party_id='06340873-6d5d-425a-8fa7-660945a483b1' and direction='payable') as net_payable;
do $$
begin
 if (select count(*) from repair_plan r join payment_allocations a on a.id=r.id
   join payments p on p.id=a.payment_id join party_bills b on b.id=a.bill_id
   where a.payment_id=r.payment_id and a.bill_id=r.bill_id and a.amount=r.amount
     and a.shop_id='33609dce-fc4d-4030-9bf6-5d1e3defc6a8' and p.shop_id=a.shop_id and b.shop_id=a.shop_id
     and p.party_id='06340873-6d5d-425a-8fa7-660945a483b1' and b.party_id=p.party_id
     and p.status='posted' and p.direction='out' and b.status='open' and b.direction='payable')<>4 then
   raise exception 'REPAIR_STATE_CHANGED: source allocations differ';
 end if;
 if not exists(select 1 from party_bills b join v_bill_balances v on v.bill_id=b.id
   where b.id='afe51b0f-fd36-45e8-8c6a-6ae478893ffd' and b.shop_id='33609dce-fc4d-4030-9bf6-5d1e3defc6a8'
   and b.party_id='06340873-6d5d-425a-8fa7-660945a483b1' and b.direction='payable' and b.source_table='purchases'
   and b.status='open' and v.balance=5887.80) then raise exception 'REPAIR_STATE_CHANGED: target differs'; end if;
 if bill_balance('9abc361e-7691-4e65-9826-ab94ed313ce3') is distinct from -303.80::numeric
 or bill_balance('455a9853-849b-4a4d-a72b-539f46fef539') is distinct from -456::numeric
 or bill_balance('002b66f0-78a5-4633-b30a-d084c39098be') is distinct from -740.20::numeric then
   raise exception 'REPAIR_STATE_CHANGED: balances differ'; end if;
 if exists(select 1 from payment_allocations where bill_id='afe51b0f-fd36-45e8-8c6a-6ae478893ffd'
   and payment_id in (select payment_id from repair_plan)) then raise exception 'REPAIR_TARGET_ALREADY_ALLOCATED'; end if;
 if exists(select 1 from payments p where p.id in(select payment_id from repair_plan)
   and p.amount<>(select sum(a.amount) from payment_allocations a where a.payment_id=p.id)) then
   raise exception 'REPAIR_PAYMENT_TOTAL_MISMATCH'; end if;
 if not exists(select 1 from pg_trigger where tgrelid='payment_allocations'::regclass
   and tgname='payment_allocations_no_delete' and tgenabled='O') then raise exception 'REPAIR_GUARD_MISSING'; end if;
end $$;
-- Merge four wrong allocations into two, retaining complete before/after audit.
-- Only the no-delete trigger is temporarily disabled under the table lock.
-- All insert validation, RLS and other triggers remain enabled.
alter table payment_allocations disable trigger payment_allocations_no_delete;
delete from payment_allocations a using repair_plan r where a.id=r.id;
alter table payment_allocations enable trigger payment_allocations_no_delete;
insert into payment_allocations(shop_id,payment_id,bill_id,amount)
 select '33609dce-fc4d-4030-9bf6-5d1e3defc6a8',payment_id,'afe51b0f-fd36-45e8-8c6a-6ae478893ffd',sum(amount)
 from repair_plan group by payment_id;
do $$
declare before_row repair_invariants%rowtype;
begin
 select * into before_row from repair_invariants;
 if bill_balance('9abc361e-7691-4e65-9826-ab94ed313ce3') is distinct from 0::numeric
 or bill_balance('455a9853-849b-4a4d-a72b-539f46fef539') is distinct from 0::numeric
 or bill_balance('002b66f0-78a5-4633-b30a-d084c39098be') is distinct from 0::numeric
 or bill_balance('afe51b0f-fd36-45e8-8c6a-6ae478893ffd') is distinct from 4387.80::numeric then raise exception 'REPAIR_RESULT_MISMATCH'; end if;
 if exists(select 1 from payments p where p.id in(select payment_id from repair_plan)
   and p.amount<>(select sum(a.amount) from payment_allocations a where a.payment_id=p.id)) then raise exception 'REPAIR_PAYMENT_TOTAL_CHANGED'; end if;
 if before_row.cash_hash is distinct from (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from cash_ledger x)
 or before_row.payments_hash is distinct from (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from payments x)
 or before_row.lots_hash is distinct from (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from stock_lots x)
 or before_row.consumption_hash is distinct from (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from stock_lot_consumption x)
 or before_row.offsets_hash is distinct from (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from party_bill_offsets x)
 or before_row.bills_hash is distinct from (select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.id)::text,'')) from party_bills x)
 or before_row.net_payable is distinct from (select sum(balance) from v_bill_balances where shop_id='33609dce-fc4d-4030-9bf6-5d1e3defc6a8' and party_id='06340873-6d5d-425a-8fa7-660945a483b1' and direction='payable') then
 raise exception 'REPAIR_INVARIANT_CHANGED'; end if;
end $$;
select write_audit('33609dce-fc4d-4030-9bf6-5d1e3defc6a8','payment_allocation_repair','party_bills',
 'afe51b0f-fd36-45e8-8c6a-6ae478893ffd',(select allocations from repair_before),
 (select jsonb_agg(to_jsonb(a) order by a.id) from payment_allocations a
 where a.bill_id='afe51b0f-fd36-45e8-8c6a-6ae478893ffd' and a.payment_id in(select payment_id from repair_plan)),
 'Reallocate PAY-2026-000222 and PAY-2026-000225 after return settlement; cash and payment totals unchanged.');
select 'PREVIEW PASSED - changes will be rolled back' as result,
 bill_balance('afe51b0f-fd36-45e8-8c6a-6ae478893ffd') as preview_target_due,
 (select net_payable from repair_invariants) as unchanged_supplier_net_payable;
rollback;
