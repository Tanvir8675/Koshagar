-- Run the ENTIRE file. No writes. All shops / customers / suppliers / loans.
-- Findings require review; this cannot infer which eligible bill the user intended.
-- Unallocated money and inactive offsets may be legacy history, not proven corruption.
begin transaction isolation level repeatable read read only;
with
alloc as (
 select a.id,a.shop_id,a.payment_id,a.bill_id,a.amount,p.party_id,p.direction,
 p.status payment_status,b.status bill_status,b.direction bill_direction,
 p.shop_id payment_shop,b.shop_id bill_shop,b.party_id bill_party
 from payment_allocations a left join payments p on p.id=a.payment_id
 left join party_bills b on b.id=a.bill_id
), payment_totals as (
 select p.id,p.shop_id,p.party_id,p.payment_no,p.status,p.direction,p.amount,
 coalesce((select sum(a.amount) from payment_allocations a where a.payment_id=p.id),0) allocated,
 coalesce((select sum(case when c.direction=p.direction then c.amount else -c.amount end)
 from cash_ledger c where c.source_table='payments' and c.source_id=p.id),0) net_cash
 from payments p
), offset_rows as (
 select o.*,s.shop_id source_shop,t.shop_id target_shop,s.party_id source_party,
 t.party_id target_party,s.direction source_direction,t.direction target_direction,
 s.status source_status,t.status target_status
 from party_bill_offsets o left join party_bills s on s.id=o.source_bill_id
 left join party_bills t on t.id=o.target_bill_id
), findings as (
 select 'allocation_relationship' check_name,to_jsonb(a) detail from alloc a
 where payment_status is null or bill_status is null or shop_id<>payment_shop or shop_id<>bill_shop
 or party_id<>bill_party or bill_direction<>case when direction='in' then 'receivable' else 'payable' end
 union all select 'posted_payment_on_reversed_bill',to_jsonb(a) from alloc a
 where payment_status='posted' and bill_status='reversed'
 union all select 'payment_overallocated',to_jsonb(p) from payment_totals p where allocated>amount+0.001
 union all select 'payment_cash_mismatch',to_jsonb(p) from payment_totals p
 where abs(net_cash-case when status='posted' then amount else 0 end)>0.001
 union all select 'payment_cash_account_scope',to_jsonb(c) from (
 select l.id,l.shop_id,l.source_id payment_id,l.cash_account_id,p.cash_account_id payment_account
 from cash_ledger l left join payments p on p.id=l.source_id
 where l.source_table='payments' and (p.id is null or l.shop_id<>p.shop_id or l.cash_account_id<>p.cash_account_id)
 ) c
 union all select 'offset_relationship',to_jsonb(o) from offset_rows o
 where source_status is null or target_status is null or shop_id<>source_shop or shop_id<>target_shop
 or source_party<>target_party or source_direction=target_direction or source_bill_id=target_bill_id
 union all select 'negative_bill_balance',to_jsonb(v) from v_bill_balances v where balance < -0.001
), reviews as (
 select 'posted_unallocated_payment' check_name,to_jsonb(p) detail from payment_totals p
 where status='posted' and amount-allocated>0.001
 union all select 'inactive_offset_history',to_jsonb(o) from offset_rows o
 where source_status='reversed' or target_status='reversed'
)
select jsonb_build_object(
 'checked_at',now(),
 'coverage',jsonb_build_object('payments',(select count(*) from payments),'allocations',(select count(*) from alloc),
 'offsets',(select count(*) from offset_rows),'shops',(select count(*) from shops)),
 'findings',coalesce((select jsonb_agg(f order by check_name,detail::text) from findings f),'[]'::jsonb),
 'review_items',coalesce((select jsonb_agg(r order by check_name,detail::text) from reviews r),'[]'::jsonb),
 'limits','Does not prove historical allocation intent, oldest-first timing, or every invoice source amount. Review items are not automatic repair instructions.'
) as settlement_audit;
commit;
