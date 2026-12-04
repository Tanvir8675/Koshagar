-- =========================================================================
-- KoshAgar ERP - 64_return_bill_offsets.sql
--
-- A return is first a settlement against the original party balance. Only
-- the part left after that settlement is a new credit balance.
-- =========================================================================

create table if not exists party_bill_offsets (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references shops(id) on delete restrict,
  source_bill_id uuid not null references party_bills(id) on delete restrict,
  target_bill_id uuid not null references party_bills(id) on delete restrict,
  amount         numeric(18,2) not null check (amount > 0),
  created_at     timestamptz not null default now(),
  unique (source_bill_id, target_bill_id)
);

create index if not exists ix_party_bill_offsets_target
  on party_bill_offsets (target_bill_id);

create index if not exists ix_party_bill_offsets_source
  on party_bill_offsets (source_bill_id);

alter table party_bill_offsets enable row level security;
drop policy if exists party_bill_offsets_read on party_bill_offsets;
create policy party_bill_offsets_read on party_bill_offsets for select
  using (shop_id in (select current_shop_ids()));

create or replace view v_bill_balances with (security_invoker = true) as
select b.id as bill_id,
       b.shop_id,
       b.party_id,
       b.direction,
       b.business_date,
       b.amount,
       coalesce(a.allocated, 0) as allocated,
       b.amount
         - coalesce(a.allocated, 0)
         - coalesce(o.targeted, 0)
         - coalesce(o.sourced, 0) as balance
from party_bills b
left join (
  select al.bill_id, sum(al.amount) as allocated
  from payment_allocations al
  join payments p on p.id = al.payment_id and p.status = 'posted'
  group by al.bill_id
) a on a.bill_id = b.id
left join (
  select bill_id,
         sum(targeted) as targeted,
         sum(sourced) as sourced
  from (
    select target_bill_id as bill_id, amount as targeted, 0::numeric as sourced
    from party_bill_offsets
    union all
    select source_bill_id as bill_id, 0::numeric as targeted, amount as sourced
    from party_bill_offsets
  ) x
  group by bill_id
) o on o.bill_id = b.id
where b.status = 'open';

-- Posting and its allocation trigger must read the same remaining balance as
-- the UI. Previously the RPC ignored offsets that the view had subtracted.
create or replace function bill_balance(p_bill uuid)
returns numeric language sql volatile set search_path = public as $$
  select balance from v_bill_balances where bill_id = p_bill;
$$;

create or replace function guard_allocation_after_return()
returns trigger language plpgsql set search_path = public as $$
declare v_available numeric; v_previous numeric := 0;
begin
  perform 1 from party_bills where id = new.bill_id for update;
  if tg_op = 'UPDATE' and old.bill_id = new.bill_id then
    select coalesce(sum(a.amount), 0) into v_previous
    from payment_allocations a join payments p on p.id = a.payment_id
    where a.id = old.id and p.status = 'posted';
  end if;
  v_available := bill_balance(new.bill_id) + v_previous;
  if v_available is null or new.amount > v_available + 0.001 then
    raise exception 'OVERPAYMENT: payment exceeds the balance after return settlement.';
  end if;
  return new;
end $$;

drop trigger if exists payment_allocation_return_guard on payment_allocations;
create trigger payment_allocation_return_guard
before insert or update on payment_allocations
for each row execute function guard_allocation_after_return();

create or replace function settle_return_bill(p_return_bill uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source party_bills%rowtype;
  v_remaining numeric(18,2);
  v_target record;
  v_take numeric(18,2);
begin
  select * into v_source
  from party_bills
  where id = p_return_bill
    and source_table = 'returns'
    and status = 'open'
  for update;

  if not found then return; end if;

  perform assert_period_writable(v_source.shop_id, v_source.business_date);
  v_remaining := greatest(0, bill_balance(v_source.id));

  for v_target in
    select b.id
    from party_bills b
    join returns r on r.id = v_source.source_id
    where b.shop_id = v_source.shop_id
      and b.party_id = v_source.party_id
      and b.status = 'open'
      and b.id <> v_source.id
      and b.direction = case
        when r.kind = 'purchase_return' then 'payable'
        else 'receivable'
      end
      and b.source_table = case
        when r.kind = 'purchase_return' then 'purchases'
        else 'sales'
      end
    order by b.business_date, b.created_at, b.id
    for update of b
  loop
    exit when v_remaining <= 0.005;
    v_take := least(v_remaining, greatest(0, bill_balance(v_target.id)));
    if v_take <= 0.005 then continue; end if;
    insert into party_bill_offsets (shop_id, source_bill_id, target_bill_id, amount)
    values (v_source.shop_id, v_source.id, v_target.id, v_take)
    on conflict (source_bill_id, target_bill_id)
    do update set amount = party_bill_offsets.amount + excluded.amount;
    v_remaining := round(v_remaining - v_take, 2);
  end loop;
end
$$;

create or replace function settle_return_bill_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.source_table = 'returns' then
    perform settle_return_bill(new.id);
  end if;
  return new;
end
$$;

drop trigger if exists party_bill_return_settlement on party_bills;
create trigger party_bill_return_settlement
after insert on party_bills
for each row execute function settle_return_bill_after_insert();

-- Historical offsets require a separately reviewed reconciliation. Installation
-- must not silently change existing balances or rerun settlements.

grant select on party_bill_offsets to authenticated;
revoke all on function settle_return_bill(uuid) from public, anon, authenticated;
revoke all on function settle_return_bill_after_insert() from public, anon, authenticated;
revoke all on function guard_allocation_after_return() from public, anon, authenticated;

-- The dated report must include only offsets whose two documents existed at
-- the cutoff. Keep the customer/supplier/loan split established in migration 62.
create or replace function dues_on(p_shop uuid, p_date date)
returns table (
  receivable numeric, payable numeric, loan_payable numeric,
  supplier_payable numeric, customer_receivable numeric,
  owed_to_customers numeric, owed_by_suppliers numeric
)
language sql stable set search_path = public as $$
  with bal as (
    select b.direction,
           case b.source_table
             when 'sales' then 'customer'
             when 'purchases' then 'supplier'
             when 'loans' then 'loan'
             when 'returns' then case when r.kind = 'purchase_return' then 'supplier' else 'customer' end
             else case when b.direction = 'payable' then 'supplier' else 'customer' end
           end as side,
           b.amount - coalesce((
             select sum(a.amount) from payment_allocations a
             join payments p on p.id = a.payment_id
             where a.bill_id = b.id and p.status = 'posted' and p.business_date <= p_date
           ), 0) - coalesce((
             select sum(o.amount) from party_bill_offsets o
             join party_bills sb on sb.id = o.source_bill_id
             join party_bills tb on tb.id = o.target_bill_id
             where (o.source_bill_id = b.id or o.target_bill_id = b.id)
               and sb.status = 'open' and tb.status = 'open'
               and sb.business_date <= p_date and tb.business_date <= p_date
           ), 0) as balance
    from party_bills b
    left join returns r on r.id = b.source_id and b.source_table = 'returns'
    where b.shop_id = p_shop and b.status = 'open' and b.business_date <= p_date
  ), owing as (select * from bal where balance > 0)
  select round(coalesce(sum(balance) filter (where direction = 'receivable'), 0), 2),
         round(coalesce(sum(balance) filter (where direction = 'payable'), 0), 2),
         round(coalesce(sum(balance) filter (where side = 'loan'), 0), 2),
         round(coalesce(sum(balance) filter (where side = 'supplier' and direction = 'payable'), 0), 2),
         round(coalesce(sum(balance) filter (where side = 'customer' and direction = 'receivable'), 0), 2),
         round(coalesce(sum(balance) filter (where side = 'customer' and direction = 'payable'), 0), 2),
         round(coalesce(sum(balance) filter (where side = 'supplier' and direction = 'receivable'), 0), 2)
  from owing;
$$;
