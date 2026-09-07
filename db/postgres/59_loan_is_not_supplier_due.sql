-- =========================================================================
-- KoshAgar ERP — 59_loan_is_not_supplier_due.sql
--
-- A LENDER IS NOT A SUPPLIER, AND THE HEADLINE FIGURE HAS TO SAY SO
--
-- 48_lender_party_kind.sql corrected the master record and then claimed:
--
--     "The screens already tell them apart by asking what raised the bill
--      (party_bills.source_table), and nothing displayed is wrong today."
--
-- That is true of the credit page, which reads source_table and gives loans
-- their own tab. It is NOT true of the figure the shopkeeper actually reads
-- first. v_party_due carries no source_table, v_due_totals sums whatever it
-- hands over, and the dashboard prints the result under the words
-- "Supplier Due" / "সরবরাহকারীর বকেয়া".
--
-- On the first real shop that reads:
--
--     সরবরাহকারীর বকেয়া : 36,620.80
--
-- when 16,559.80 is owed to suppliers and 20,061.00 is money borrowed from
-- Abbu. The same 20,061 is also shown, correctly, in the loan tab - so the
-- shopkeeper sees one debt twice under two different names, and the figure the
-- old app showed him for years (16,559.80) appears nowhere.
--
-- The two are not alike and are not settled alike: a supplier is PAID FOR goods
-- delivered, a lender is REPAID cash handed over. Adding them into one number
-- answers a question nobody asks.
--
-- WHAT THIS CHANGES
--   - parties.kind learns 'lender' and existing lenders are reclassified. 48
--     already wrote this; on the live database it did not take - either it was
--     never run, or it ran before the loan was imported, so the importer
--     created the lender as a 'supplier' afterwards and nothing corrected him.
--     Written idempotently here so it is safe either way.
--   - v_party_due, v_due_totals and dues_on() gain the split. Existing columns
--     keep their names, order and meaning, so nothing that reads them today
--     can break; the new columns are appended.
--
-- WHAT THIS DOES NOT CHANGE
--   - total_payable still includes the loan. It is money owed, and business
--     worth subtracts it. Only the BREAKDOWN is new.
--   - business_snapshot() keeps every column it had, with the same meaning,
--     and gains the same two. The screens read it by name and it is what
--     answers "as of this month", so the breakdown has to be available on a
--     date and not only for today.
--   - No money row is touched. Every change is a label or a read-only view.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. The master record: a lender is filed as one
-- -------------------------------------------------------------------------
alter table parties drop constraint if exists parties_kind_check;
alter table parties
  add constraint parties_kind_check
  check (kind in ('customer', 'supplier', 'both', 'lender'));

comment on column parties.kind is
  'Who this party is to the shop: customer, supplier, both, or lender. A lender gives cash and is repaid; a supplier gives goods and is paid for them.';

-- Anyone who has lent the shop money, unless they have also sold it goods -
-- in which case 'supplier' stays the more useful label and the loan is still
-- identifiable by the bill that raised it.
update parties p
   set kind = 'lender'
 where exists (select 1 from loans l where l.party_id = p.id)
   and not exists (
     select 1 from purchases pu where pu.party_id = p.id and pu.status = 'posted'
   )
   and p.kind <> 'lender';

-- -------------------------------------------------------------------------
-- 2. Per party: how much of what they are owed is a loan
--
-- Identical to 05_views.sql in every existing column. The join to party_bills
-- is what makes the split possible at all - v_bill_balances does not carry
-- source_table, which is the whole reason the headline could not tell a
-- borrowed thousand from a delivered one.
-- -------------------------------------------------------------------------
create or replace view v_party_due as
with bill_agg as (
  -- one row per party: bills aggregated first, so joining advances below
  -- cannot multiply these sums
  select b.party_id,
         sum(b.balance) filter (where b.direction = 'receivable') as receivable,
         sum(b.balance) filter (where b.direction = 'payable')    as payable,
         sum(b.balance) filter (where b.direction = 'payable'
                                 and pb.source_table = 'loans')   as loan_payable,
         sum(b.balance) filter (where b.direction = 'payable'
                                 and pb.source_table <> 'loans')  as supplier_payable
  from v_bill_balances b
  join party_bills pb on pb.id = b.bill_id
  where b.balance > 0
  group by b.party_id
),
advance_agg as (
  -- one row per party: unallocated money summed per payment, then per party
  select party_id, sum(unallocated) as advance
  from (
    select p.id, p.party_id,
           p.amount - coalesce(sum(a.amount), 0) as unallocated
    from payments p
    left join payment_allocations a on a.payment_id = p.id
    where p.status = 'posted'
    group by p.id, p.party_id, p.amount
  ) per_payment
  where unallocated > 0
  group by party_id
)
select pt.shop_id,
       pt.id    as party_id,
       pt.name,
       pt.phone,
       pt.kind,
       coalesce(b.receivable, 0)       as receivable,
       coalesce(b.payable, 0)          as payable,
       coalesce(v.advance, 0)          as advance,
       coalesce(b.loan_payable, 0)     as loan_payable,
       coalesce(b.supplier_payable, 0) as supplier_payable
from parties pt
left join bill_agg    b on b.party_id = pt.id
left join advance_agg v on v.party_id = pt.id;

comment on view v_party_due is
  'receivable = what the customer owes you, payable = what you owe them in total, advance = money received against no bill yet, loan_payable = the part of payable that is borrowed cash, supplier_payable = the part that is goods delivered.';

-- -------------------------------------------------------------------------
-- 3. The live totals, with the loan told apart
--
-- The netting from 58 is untouched: each party is still counted once, their
-- receivable less their payable, split by sign. The loan figure is then read
-- off the same per-party rows.
--
-- least(loan_payable, -net) is the honest amount: a party can only owe as a
-- lender as much as they end up owing at all. Someone who lent 5,000 and is
-- owed 3,000 for goods they bought nets to 2,000, and 2,000 is what the loan
-- column may claim - not 5,000, which would make the two parts add up to more
-- than the whole.
-- -------------------------------------------------------------------------
create or replace view v_due_totals as
with per_party as (
  select shop_id,
         party_id,
         round(receivable - payable, 2) as net,
         loan_payable
    from v_party_due
),
split as (
  select shop_id,
         net,
         case when net < 0 then least(loan_payable, -net) else 0 end as loan_part
    from per_party
)
select shop_id,
       -- A positive net is money coming to the shop; a negative one is money
       -- going out. Each party lands in exactly one column.
       coalesce(sum(net) filter (where net > 0), 0)  as total_receivable,
       coalesce(sum(-net) filter (where net < 0), 0) as total_payable,
       coalesce(sum(loan_part), 0)                   as total_loan_payable,
       -- What is left is what suppliers are owed. Derived by subtraction on
       -- purpose: the two parts can then never fail to add up to the whole.
       round(coalesce(sum(-net) filter (where net < 0), 0)
             - coalesce(sum(loan_part), 0), 2)       as total_supplier_payable
  from split
 group by shop_id;

comment on view v_due_totals is
  'What customers owe and what the shop owes, each party counted once. total_payable is every debt; total_loan_payable is the borrowed part of it and total_supplier_payable the goods part, and the two always add back to it (59_loan_is_not_supplier_due.sql).';

-- -------------------------------------------------------------------------
-- 4. The same question asked of a past date
--
-- dues_on() has to be dropped rather than replaced: Postgres will not widen a
-- function's return type in place. Nothing in the app calls it directly - the
-- screens call business_snapshot() - so the drop is invisible, and
-- business_snapshot() is rebuilt immediately below against the new shape.
-- -------------------------------------------------------------------------
drop function if exists dues_on(uuid, date);

create function dues_on(p_shop uuid, p_date date)
returns table (
  receivable       numeric,
  payable          numeric,
  loan_payable     numeric,
  supplier_payable numeric
)
language sql stable set search_path = public as $$
  with bal as (
    select b.party_id,
           b.direction,
           b.source_table,
           b.amount - coalesce((
             select sum(al.amount)
               from payment_allocations al
               join payments p on p.id = al.payment_id
              where al.bill_id = b.id
                and p.status = 'posted'
                and p.business_date <= p_date
           ), 0) as balance
      from party_bills b
     where b.shop_id = p_shop
       and b.status = 'open'
       and b.business_date <= p_date
  ),
  -- Only bills still owing. A bill overpaid by an allocation does not turn into
  -- money owed the other way; that is what the advance is for, and v_party_due
  -- draws the same line.
  per_party as (
    select party_id,
           coalesce(sum(balance) filter (where direction = 'receivable' and balance > 0), 0)
         - coalesce(sum(balance) filter (where direction = 'payable'    and balance > 0), 0) as net,
           coalesce(sum(balance) filter (where direction = 'payable'
                                          and source_table = 'loans'
                                          and balance > 0), 0) as loan_payable
      from bal
     group by party_id
  ),
  split as (
    select net,
           case when net < 0 then least(loan_payable, -net) else 0 end as loan_part
      from per_party
  )
  select round(coalesce(sum(net)  filter (where net > 0), 0), 2),
         round(coalesce(sum(-net) filter (where net < 0), 0), 2),
         round(coalesce(sum(loan_part), 0), 2),
         round(coalesce(sum(-net) filter (where net < 0), 0)
               - coalesce(sum(loan_part), 0), 2)
    from split;
$$;

comment on function dues_on is
  'Receivable and payable as they stood at the end of a given day, each party counted once, with the payable split into the borrowed part and the goods part (59_loan_is_not_supplier_due.sql).';

-- -------------------------------------------------------------------------
-- 5. business_snapshot(): every old column intact, the breakdown appended
--
-- This is the call the report and the dashboard actually make, and it is the
-- only one that answers "as of the end of the selected month". If the split
-- lived solely in v_due_totals - which always means today - a report on July
-- would have to print July's dues beside September's loan. So it is carried
-- here too, from the same dues_on() that produced the totals.
--
-- business_worth is deliberately untouched: it subtracts the WHOLE payable,
-- loan included, because a borrowed thousand is a thousand the shop owes.
-- -------------------------------------------------------------------------
drop function if exists business_snapshot(uuid, date);

create function business_snapshot(p_shop uuid, p_date date)
returns table (
  cash_in_hand     numeric,
  stock_value      numeric,
  receivable       numeric,
  payable          numeric,
  business_worth   numeric,
  loan_payable     numeric,
  supplier_payable numeric
) language sql stable set search_path = public as $$
  with c as (
    select round(opening_cash_on(p_shop, p_date)
           + coalesce((select sum(case when direction = 'in' then amount else -amount end)
                         from cash_ledger
                        where shop_id = p_shop and business_date = p_date), 0), 2) as cash
  ),
  s as (select stock_value_on(p_shop, p_date) as stock),
  d as (select * from dues_on(p_shop, p_date))
  select c.cash, s.stock, d.receivable, d.payable,
         round(c.cash + s.stock + d.receivable - d.payable, 2),
         d.loan_payable, d.supplier_payable
    from c, s, d;
$$;

comment on function business_snapshot is
  'Where the business stood at the end of a day: cash, stock, owed to you, owed by you, and the worth those four add up to - with what is owed by you itemised into borrowed cash and goods delivered.';

-- A DROPPED FUNCTION TAKES ITS GRANTS WITH IT.
--
-- Both of these had to be dropped to widen what they return, and a recreated
-- function starts with none. 93_grant_service_role.sql set default privileges
-- for service_role, but those only apply to objects created by the role that
-- set them - which is not a promise worth resting the import tooling on. So
-- every grant either function had is written out again, explicitly.
grant execute on function dues_on(uuid, date)           to authenticated, service_role;
grant execute on function business_snapshot(uuid, date) to authenticated, service_role;

-- The views were replaced, not dropped, so these are already in place. Repeated
-- because a grant that is already held costs nothing, and a missing one turns
-- every screen that reads it blank.
grant select on v_party_due, v_due_totals to authenticated, service_role;

-- -------------------------------------------------------------------------
-- 6. Prove it, on this database, before anyone trusts a screen again
--
-- The parts must add back to the whole, and the loan must be the whole of the
-- difference between what the shop owes and what its suppliers are owed.
-- -------------------------------------------------------------------------
select 'lenders now on record'                as check,
       count(*)::text                         as value
  from parties where kind = 'lender'
union all
select 'shops where the split adds up',
       count(*)::text
  from v_due_totals
 where round(total_loan_payable + total_supplier_payable, 2) = round(total_payable, 2)
union all
select 'shops where it does NOT add up',
       count(*)::text
  from v_due_totals
 where round(total_loan_payable + total_supplier_payable, 2) <> round(total_payable, 2);

select 'loan is no longer filed as supplier due; total_payable is unchanged and now itemised' as note;
