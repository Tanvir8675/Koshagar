-- =========================================================================
-- KoshAgar ERP - 58_due_is_netted_per_party.sql
--
-- ONE PERSON, ONE BALANCE
--
-- A customer buys on credit and later brings something back. Two rows result:
-- a receivable for the bill, and a payable for the return - because a return is
-- a credit note, not an eraser held to the bill (3108b08, and the shopkeeper's
-- own argument that the database decides).
--
-- Both are right. Adding them up separately is not. v_due_totals and dues_on()
-- summed every receivable into one figure and every payable into another, so
-- that customer appeared in BOTH: their unpaid bill swelled "customers owe you",
-- and the credit note they are owed swelled "you owe suppliers". On the first
-- real shop that put 1,602.00 of money owed to CUSTOMERS under the heading
-- "Payable to suppliers", and left their receivable un-reduced by the same
-- amount.
--
-- Nobody counts a person twice. If Rahim owes 500 and is owed 200, Rahim owes
-- 300 - one person, one balance, and which column he lands in depends on the
-- sign. That is what the old app showed and what the shopkeeper expects,
-- because it is what is true.
--
-- BUSINESS WORTH IS UNAFFECTED, and deliberately so: worth uses
-- receivable - payable, and netting per party cannot change a difference of
-- sums. Only the two headline figures move, and only toward the truth.
--
-- The advance stays where it is. Money received against no bill is not a
-- payable and never entered these sums.
-- =========================================================================

-- -------------------------------------------------------------------------
-- The live totals.
-- -------------------------------------------------------------------------
create or replace view v_due_totals as
with per_party as (
  select shop_id,
         party_id,
         round(receivable - payable, 2) as net
    from v_party_due
)
select shop_id,
       -- A positive net is money coming to the shop; a negative one is money
       -- going out. Each party lands in exactly one column.
       coalesce(sum(net) filter (where net > 0), 0)  as total_receivable,
       coalesce(sum(-net) filter (where net < 0), 0) as total_payable
  from per_party
 group by shop_id;

comment on view v_due_totals is
  'What customers owe and what the shop owes, each party counted once: their receivable less their payable, then split by sign (58_due_is_netted_per_party.sql).';

-- -------------------------------------------------------------------------
-- The same question asked of a past date.
--
-- Identical in every other respect to 40_ledger_as_of.sql: bills raised by the
-- date, less what had been paid against them by the date. Only the final split
-- changes, and it now carries party_id far enough down to make that possible.
-- -------------------------------------------------------------------------
create or replace function dues_on(p_shop uuid, p_date date)
returns table (receivable numeric, payable numeric)
language sql stable set search_path = public as $$
  with bal as (
    select b.party_id,
           b.direction,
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
         - coalesce(sum(balance) filter (where direction = 'payable'    and balance > 0), 0) as net
      from bal
     group by party_id
  )
  select round(coalesce(sum(net)  filter (where net > 0), 0), 2),
         round(coalesce(sum(-net) filter (where net < 0), 0), 2)
    from per_party;
$$;

comment on function dues_on is
  'Receivable and payable as they stood at the end of a given day, each party counted once: their bills less their credit notes, then split by sign (58_due_is_netted_per_party.sql).';

select 'a customer who returned goods is no longer counted as a supplier' as note;
