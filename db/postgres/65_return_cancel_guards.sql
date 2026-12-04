-- =========================================================================
-- KoshAgar ERP - 65_return_cancel_guards.sql
--
-- RETURNS ARE PART OF THE BILL'S LIFECYCLE
--
-- A bill with an active return cannot be reversed first. Reversing the bill
-- while leaving its return alive leaves the return pointing at a document
-- that no longer exists in the books, and leaves returned stock behind.
--
-- Return settlement offsets are also transactional. When a return is
-- canceled, its credit note is reversed and the offset that reduced the
-- original bill must disappear at the same time.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. Do not reverse a sale or purchase while its return is active.
-- -------------------------------------------------------------------------
create or replace function guard_reversing_bill_with_return()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_return_no text;
begin
  if old.status <> 'reversed' and new.status = 'reversed' then
    if exists (
      select 1 from party_bills b
      join payment_allocations a on a.bill_id = b.id
      join payments p on p.id = a.payment_id and p.status = 'posted'
      where b.shop_id = new.shop_id and b.source_table = tg_table_name
        and b.source_id = new.id
    ) then
      raise exception 'HAS_PAYMENTS: undo allocated payments before cancelling this bill.';
    end if;
    if exists (
      select 1 from party_bills b
      join party_bill_offsets o on o.target_bill_id = b.id
      join party_bills source_bill on source_bill.id = o.source_bill_id and source_bill.status = 'open'
      where b.shop_id = new.shop_id and b.source_table = tg_table_name
        and b.source_id = new.id
    ) then
      raise exception 'HAS_RETURN_SETTLEMENT: cancel the return that settled this bill first.';
    end if;
    if tg_table_name = 'sales' then
      select r.return_no
        into v_return_no
        from returns r
       where r.shop_id = new.shop_id
         and (r.original_sale_id = new.id
              or exists (
                select 1
                  from return_lines rl
                 where rl.return_id = r.id
                   and rl.original_sale_line_id in (
                     select sl.id from sale_lines sl where sl.sale_id = new.id
                   )
              ))
         and r.status <> 'reversed'
       order by r.created_at desc, r.id desc
       limit 1;
    else
      select r.return_no
        into v_return_no
        from returns r
       where r.shop_id = new.shop_id
         and (r.original_purchase_id = new.id
              or exists (
                select 1
                  from return_lines rl
                 where rl.return_id = r.id
                   and rl.original_purchase_line_id in (
                     select pl.id from purchase_lines pl where pl.purchase_id = new.id
                   )
              ))
         and r.status <> 'reversed'
       order by r.created_at desc, r.id desc
       limit 1;
    end if;

    if v_return_no is not null then
      raise exception
        'HAS_ACTIVE_RETURN: return % is linked to this bill. Cancel the return before deleting the bill.',
        v_return_no;
    end if;
  end if;

  return new;
end
$$;

drop trigger if exists prevent_sale_reversal_with_return on sales;
create trigger prevent_sale_reversal_with_return
before update of status on sales
for each row execute function guard_reversing_bill_with_return();

drop trigger if exists prevent_purchase_reversal_with_return on purchases;
create trigger prevent_purchase_reversal_with_return
before update of status on purchases
for each row execute function guard_reversing_bill_with_return();

-- -------------------------------------------------------------------------
-- 2. Remove offsets when a return bill is reversed.
-- -------------------------------------------------------------------------
create or replace function clear_reversed_return_offsets()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status <> 'reversed' and new.status = 'reversed'
     and new.source_table = 'returns' then
    if exists (
      select 1 from payment_allocations a
      join payments p on p.id = a.payment_id and p.status = 'posted'
      where a.bill_id = new.id
    ) then
      raise exception 'HAS_PAYMENTS: undo payments against the return credit before cancelling it.';
    end if;
    delete from party_bill_offsets
     where source_bill_id = new.id;
  end if;
  return new;
end
$$;

drop trigger if exists clear_reversed_return_bill_offsets on party_bills;
create trigger clear_reversed_return_bill_offsets
after update of status on party_bills
for each row execute function clear_reversed_return_offsets();

-- Existing offsets must not affect an open bill after either side has been
-- reversed. The trigger above handles future reversals; this view also makes
-- already inconsistent historical rows harmless.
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
  select bill_id, sum(targeted) as targeted, sum(sourced) as sourced
  from (
    select o.target_bill_id as bill_id,
           o.amount as targeted,
           0::numeric as sourced
    from party_bill_offsets o
    join party_bills source_bill
      on source_bill.id = o.source_bill_id
     and source_bill.status = 'open'
    join party_bills target_bill
      on target_bill.id = o.target_bill_id
     and target_bill.status = 'open'

    union all

    select o.source_bill_id as bill_id,
           0::numeric as targeted,
           o.amount as sourced
    from party_bill_offsets o
    join party_bills source_bill
      on source_bill.id = o.source_bill_id
     and source_bill.status = 'open'
    join party_bills target_bill
      on target_bill.id = o.target_bill_id
     and target_bill.status = 'open'
  ) active_offsets
  group by bill_id
) o on o.bill_id = b.id
where b.status = 'open';

-- Preserve existing rows. The view ignores reversed links; any historical
-- cleanup must be reviewed separately rather than performed on installation.

select 'return cancellation and bill deletion guards installed' as note;
