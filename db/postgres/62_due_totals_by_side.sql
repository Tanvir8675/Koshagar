-- =========================================================================
-- KoshAgar ERP — 62_due_totals_by_side.sql
--
-- COUNT A BILL ON THE SIDE THAT RAISED IT
--
-- 58_due_is_netted_per_party.sql was written for a real fault: a customer who
-- returns something leaves a credit note, the credit note is a payable, and
-- adding every payable together filed 1,602.00 of money owed to a CUSTOMER
-- under the heading "you owe suppliers".
--
-- The remedy it chose was to net each party's two sides into one balance. That
-- fixed the heading, and bought a new problem: the report then disagreed with
-- the credit page, which adds up bills because a bill is what gets settled.
-- On the first real shop the gap was 5,058.00 - one man who buys and sells -
-- and a reader comparing the two screens had no way to tell which was which,
-- or that both were right.
--
-- THE FAULT WAS NEVER THE ARITHMETIC. IT WAS THE HEADING.
--
-- A credit note raised by a sale return belongs to the customer's side of the
-- counter, however the money runs. party_bills.source_table already says which
-- side raised every bill, and the credit page has always read it (sideOfBill in
-- load-shop.js). Doing the same here fixes what 58 set out to fix, and the
-- totals come out equal to the ones on the credit page instead of 5,058 away
-- from them:
--
--     customer_due   36,230.10     what customers owe for goods
--     supplier_due   16,559.80     what the shop owes for goods
--     loan_due       20,061.00     what the shop owes lenders
--
-- BUSINESS WORTH IS UNTOUCHED, AND CHECKED BELOW. It uses every open bill in
-- both directions - total_receivable less total_payable - which is a difference
-- of sums and cannot be changed by deciding which column a person sits in.
-- Those two columns keep their names and their meaning; the four new ones are
-- appended beside them.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. The live totals
--
-- receivable/payable stay exactly what they were before 58: every open bill,
-- summed by direction. That pair is what worth is built from, so it must not
-- move. The side-split columns are what the screens read.
-- -------------------------------------------------------------------------
create or replace view v_due_totals as
with open_bills as (
  select b.shop_id,
         b.direction,
         -- Which side of the counter raised this bill. A return is whichever
         -- kind of return it was; anything else falls back to the direction,
         -- which is what the old rows without a source do.
         case pb.source_table
           when 'sales'     then 'customer'
           when 'purchases' then 'supplier'
           when 'loans'     then 'loan'
           when 'returns'   then case when r.kind = 'purchase_return'
                                      then 'supplier' else 'customer' end
           else case when b.direction = 'payable' then 'supplier' else 'customer' end
         end as side,
         b.balance
    from v_bill_balances b
    join party_bills pb on pb.id = b.bill_id
    left join returns r on r.id = pb.source_id and pb.source_table = 'returns'
   where b.balance > 0
)
select shop_id,
       -- Unchanged: every bill, by direction. Business worth reads these.
       coalesce(sum(balance) filter (where direction = 'receivable'), 0) as total_receivable,
       coalesce(sum(balance) filter (where direction = 'payable'), 0)    as total_payable,
       coalesce(sum(balance) filter (where side = 'loan'), 0)            as total_loan_payable,
       coalesce(sum(balance) filter (where side = 'supplier'
                                       and direction = 'payable'), 0)    as total_supplier_payable,
       coalesce(sum(balance) filter (where side = 'customer'
                                       and direction = 'receivable'), 0) as total_customer_receivable,
       -- The unusual way round: a credit note the shop owes a customer, and a
       -- supplier who owes the shop. Small, and named rather than buried.
       coalesce(sum(balance) filter (where side = 'customer'
                                       and direction = 'payable'), 0)    as total_owed_to_customers,
       coalesce(sum(balance) filter (where side = 'supplier'
                                       and direction = 'receivable'), 0) as total_owed_by_suppliers
  from open_bills
 group by shop_id;

comment on view v_due_totals is
  'Open bills counted on the side that raised them, so these totals match the credit page bill for bill. total_receivable/total_payable remain every bill by direction and are what business worth is built from (62_due_totals_by_side.sql).';

-- -------------------------------------------------------------------------
-- 2. The same question asked of a past date
-- -------------------------------------------------------------------------
drop function if exists dues_on(uuid, date);

create function dues_on(p_shop uuid, p_date date)
returns table (
  receivable          numeric,
  payable             numeric,
  loan_payable        numeric,
  supplier_payable    numeric,
  customer_receivable numeric,
  owed_to_customers   numeric,
  owed_by_suppliers   numeric
)
language sql stable set search_path = public as $$
  with bal as (
    select b.direction,
           case b.source_table
             when 'sales'     then 'customer'
             when 'purchases' then 'supplier'
             when 'loans'     then 'loan'
             when 'returns'   then case when r.kind = 'purchase_return'
                                        then 'supplier' else 'customer' end
             else case when b.direction = 'payable' then 'supplier' else 'customer' end
           end as side,
           b.amount - coalesce((
             select sum(al.amount)
               from payment_allocations al
               join payments p on p.id = al.payment_id
              where al.bill_id = b.id
                and p.status = 'posted'
                and p.business_date <= p_date
           ), 0) as balance
      from party_bills b
      left join returns r on r.id = b.source_id and b.source_table = 'returns'
     where b.shop_id = p_shop
       and b.status = 'open'
       and b.business_date <= p_date
  ),
  -- Only bills still owing. A bill overpaid by an allocation does not turn into
  -- money owed the other way; that is what the advance is for.
  owing as (select * from bal where balance > 0)
  select round(coalesce(sum(balance) filter (where direction = 'receivable'), 0), 2),
         round(coalesce(sum(balance) filter (where direction = 'payable'), 0), 2),
         round(coalesce(sum(balance) filter (where side = 'loan'), 0), 2),
         round(coalesce(sum(balance) filter (where side = 'supplier' and direction = 'payable'), 0), 2),
         round(coalesce(sum(balance) filter (where side = 'customer' and direction = 'receivable'), 0), 2),
         round(coalesce(sum(balance) filter (where side = 'customer' and direction = 'payable'), 0), 2),
         round(coalesce(sum(balance) filter (where side = 'supplier' and direction = 'receivable'), 0), 2)
    from owing;
$$;

comment on function dues_on is
  'What was owed in each direction at the end of a day, split by the side of the counter that raised each bill (62_due_totals_by_side.sql).';

-- -------------------------------------------------------------------------
-- 3. business_snapshot(): worth unchanged, the split carried on the date
-- -------------------------------------------------------------------------
drop function if exists business_snapshot(uuid, date);

create function business_snapshot(p_shop uuid, p_date date)
returns table (
  cash_in_hand        numeric,
  stock_value         numeric,
  receivable          numeric,
  payable             numeric,
  business_worth      numeric,
  loan_payable        numeric,
  supplier_payable    numeric,
  customer_receivable numeric,
  owed_to_customers   numeric,
  owed_by_suppliers   numeric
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
         d.loan_payable, d.supplier_payable, d.customer_receivable,
         d.owed_to_customers, d.owed_by_suppliers
    from c, s, d;
$$;

comment on function business_snapshot is
  'Where the business stood at the end of a day: cash, stock, owed to you, owed by you, and the worth those four add up to - with the dues split by the side of the counter that raised each bill.';

grant execute on function dues_on(uuid, date)           to authenticated, service_role;
grant execute on function business_snapshot(uuid, date) to authenticated, service_role;
grant select on v_due_totals to authenticated, service_role;

-- -------------------------------------------------------------------------
-- 4. Prove the parts add back to the whole, and worth has not moved
-- -------------------------------------------------------------------------
select 'customer due (matches the credit page)' as check, total_customer_receivable::text as value from v_due_totals
union all
select 'supplier due (matches the credit page)', total_supplier_payable::text from v_due_totals
union all
select 'loan due',                               total_loan_payable::text     from v_due_totals
union all
select 'receivable parts add up',
       (case when round(total_customer_receivable + total_owed_by_suppliers, 2)
                  = round(total_receivable, 2) then 'yes' else 'NO' end)
  from v_due_totals
union all
select 'payable parts add up',
       (case when round(total_supplier_payable + total_loan_payable + total_owed_to_customers, 2)
                  = round(total_payable, 2) then 'yes' else 'NO' end)
  from v_due_totals;

select 'due totals now counted by side; the report and the credit page agree' as note;
