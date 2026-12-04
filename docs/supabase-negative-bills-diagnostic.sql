-- Read only. Investigates the three reported bills without changing history.
-- One JSON result; includes reversed payments to distinguish history from active settlement.
with affected as (
  select b.*, v.balance as current_balance from party_bills b
  left join v_bill_balances v on v.bill_id=b.id
  where b.shop_id='33609dce-fc4d-4030-9bf6-5d1e3defc6a8'::uuid and b.id in (
    '9abc361e-7691-4e65-9826-ab94ed313ce3'::uuid,
    '455a9853-849b-4a4d-a72b-539f46fef539'::uuid,
    '002b66f0-78a5-4633-b30a-d084c39098be'::uuid
  )
), details as (
  select b.id as bill_id,b.shop_id,b.party_id,b.direction,b.source_table,b.source_id,
    b.business_date,b.amount,b.status,b.current_balance,
    coalesce((select sum(a.amount) from payment_allocations a join payments p on p.id=a.payment_id
      where a.bill_id=b.id and p.status='posted'),0) as posted_payment_allocations,
    coalesce((select sum(o.amount) from party_bill_offsets o
      where o.source_bill_id=b.id or o.target_bill_id=b.id),0) as total_offsets,
    (select coalesce(jsonb_agg(jsonb_build_object(
      'allocation_id',a.id,'allocated_amount',a.amount,'allocated_at',a.created_at,
      'payment_id',p.id,'payment_no',p.payment_no,'payment_amount',p.amount,
      'payment_status',p.status,'payment_direction',p.direction,'payment_date',p.business_date,
      'all_allocations_for_payment',(select coalesce(sum(a2.amount),0) from payment_allocations a2 where a2.payment_id=p.id)
    ) order by a.created_at,a.id),'[]'::jsonb)
      from payment_allocations a join payments p on p.id=a.payment_id where a.bill_id=b.id) as payments,
    (select coalesce(jsonb_agg(jsonb_build_object(
      'offset_id',o.id,'amount',o.amount,'created_at',o.created_at,
      'source_bill_id',sb.id,'source_amount',sb.amount,'source_status',sb.status,
      'target_bill_id',tb.id,'target_amount',tb.amount,'target_status',tb.status,
      'return_id',r.id,'return_no',r.return_no,'return_kind',r.kind,'return_status',r.status,
      'return_date',r.business_date,'original_sale_id',r.original_sale_id,'original_purchase_id',r.original_purchase_id,
      'return_total',(select sum(rl.line_total) from return_lines rl where rl.return_id=r.id)
    ) order by o.created_at,o.id),'[]'::jsonb)
      from party_bill_offsets o join party_bills sb on sb.id=o.source_bill_id
      join party_bills tb on tb.id=o.target_bill_id
      left join returns r on sb.source_table='returns' and r.id=sb.source_id
      where o.source_bill_id=b.id or o.target_bill_id=b.id) as offsets
  from affected b
), related as (
  select b.id as bill_id,b.party_id,b.direction,b.source_table,b.source_id,b.amount,b.status,
    b.business_date,v.balance from party_bills b left join v_bill_balances v on v.bill_id=b.id
  where exists(select 1 from affected a where a.shop_id=b.shop_id and a.party_id=b.party_id)
  order by b.business_date,b.id
), party_payments as (
  select p.id,p.payment_no,p.amount,p.direction,p.status,p.business_date,p.created_at,
    coalesce((select sum(a.amount) from payment_allocations a where a.payment_id=p.id),0) as allocated_total,
    coalesce((select sum(case when l.direction='out' then l.amount else -l.amount end)
      from cash_ledger l where l.shop_id=p.shop_id and l.source_table='payments' and l.source_id=p.id),0) as net_cash_out,
    (select coalesce(jsonb_agg(jsonb_build_object('bill_id',a.bill_id,'amount',a.amount,'allocation_id',a.id)),'[]'::jsonb)
      from payment_allocations a where a.payment_id=p.id) as allocations
  from payments p where exists(select 1 from affected a where a.shop_id=p.shop_id and a.party_id=p.party_id)
)
select jsonb_build_object(
  'party_payments',(select coalesce(jsonb_agg(p order by p.business_date,p.id),'[]'::jsonb) from party_payments p),
  'affected_bills',(select coalesce(jsonb_agg(d order by d.bill_id),'[]'::jsonb) from details d),
  'related_party_bills',(select coalesce(jsonb_agg(r),'[]'::jsonb) from related r)
) as negative_bill_diagnostic;
