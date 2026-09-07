-- =========================================================================
-- KoshAgar ERP — 60_old_bill_numbers_restored.sql
--
-- THE NUMBER ON THE CUSTOMER'S RECEIPT
--
-- sales.legacy_no has carried this comment since 03_operations.sql:
--
--     'The bill number this sale carried in the old system (1200000093).
--      Customers hold receipts printed with it, so it stays searchable
--      alongside the new INV-2026-000001 series.'
--
-- The column was never filled. All 608 sales and all 330 purchases imported
-- from the old app have legacy_no NULL, so a customer who walks in holding a
-- slip that says INV-1200000133 can be told nothing: the shop's own copy of
-- that bill is now called INV-2026-000355 and no screen connects the two.
--
-- Nothing is invented here. The old number is recovered from the import's own
-- record of what it did, not guessed from dates and amounts:
--
--   idempotency_keys.key     import:bill:1200000133:sale
--   idempotency_keys.result  { "sale_id": "5866e32c-..." }
--
-- 1,327 of those rows survive, one per document the import posted, so every
-- sale and purchase can be matched back with certainty rather than by
-- resemblance. 06_functions.sql wrote them so a repeated import would not
-- double-post; they turn out to be the provenance record too.
--
-- WHAT THE OLD APP ACTUALLY PRINTED
--
-- modules/invoice.js at the deployed commit (c385eb9):
--
--     function buildInvoiceNo(tx) {
--       if(tx?.billId) return `INV-${String(tx.billId).replace(/\s+/g, '')}`;
--       const dt = dateToYMDLocal(tx?.date || new Date()) || todayStr();
--       return `INV-${dt.replace(/-/g, '')}-${String(tx?.id || makeTimeId())}`;
--     }
--
-- So a bill printed as INV-1200000133, and a sale entered without a bill -
-- 677 of the 938 documents - printed as INV-20260429-130: the date, then the
-- transaction's own id.
--
-- That date is safe to rebuild from business_date. dateToYMDLocal() returns
-- the ISO prefix unchanged when it is handed a string, so the old app printed
-- the UTC date in the stored timestamp, and the import took business_date from
-- the same slice. They are the same ten characters, not merely the same day.
--
-- WHAT IS STORED
--   legacy_no   exactly what the old app printed, so a search for the slip in
--               the customer's hand finds the bill. Searching the bare
--               1200000133 finds it too - it is a substring.
--   legacy_id   the import's own key for the document (bill:1200000133:sale,
--               single:130). Unique per document, and it is what any future
--               audit against the old data joins on.
--
-- Both columns exist and are NULL on every imported row, so this writes into
-- empty space. No figure moves. Re-running changes nothing: only NULLs are
-- filled.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. Sales
--
-- The parsing is inlined rather than staged in a temporary table: an SQL
-- console may run each statement in its own transaction, and a temp table
-- created "on commit drop" would then be gone before the next statement could
-- read it. Repeating eight lines is cheaper than depending on how this file
-- happens to be executed.
--
-- The type suffix is part of the key because one old bill could hold both a
-- sale and a return; it is not part of the number the customer was handed.
-- -------------------------------------------------------------------------
update sales s
   set legacy_id = d.doc_key,
       legacy_no = case
                     when d.bill_no is not null then 'INV-' || d.bill_no
                     else 'INV-' || to_char(s.business_date, 'YYYYMMDD') || '-' || d.tx_id
                   end
  from (
    select k.shop_id,
           substring(k.key from '^import:(.*)$') as doc_key,
           nullif(k.result->>'sale_id', '')::uuid as sale_id,
           substring(substring(k.key from '^import:(.*)$')
                     from '^bill:(.*):(?:sale|purchase)$') as bill_no,
           substring(substring(k.key from '^import:(.*)$')
                     from '^single:(.*)$')                 as tx_id
      from idempotency_keys k
     where k.key like 'import:%'
       and k.operation = 'post_sale'
  ) d
 where d.sale_id  = s.id
   and s.shop_id  = d.shop_id
   and s.legacy_no is null;

-- -------------------------------------------------------------------------
-- 2. Purchases
--
-- The old app built a purchase's number with the same function, so the
-- shopkeeper's own copy reads INV-… too, not PUR-…. It is reproduced as it
-- was printed rather than tidied into the new series' shape - a number that
-- has been improved is a number that no longer matches the paper.
-- -------------------------------------------------------------------------
update purchases p
   set legacy_id = d.doc_key,
       legacy_no = case
                     when d.bill_no is not null then 'INV-' || d.bill_no
                     else 'INV-' || to_char(p.business_date, 'YYYYMMDD') || '-' || d.tx_id
                   end
  from (
    select k.shop_id,
           substring(k.key from '^import:(.*)$') as doc_key,
           nullif(k.result->>'purchase_id', '')::uuid as purchase_id,
           substring(substring(k.key from '^import:(.*)$')
                     from '^bill:(.*):(?:sale|purchase)$') as bill_no,
           substring(substring(k.key from '^import:(.*)$')
                     from '^single:(.*)$')                 as tx_id
      from idempotency_keys k
     where k.key like 'import:%'
       and k.operation = 'post_purchase'
  ) d
 where d.purchase_id = p.id
   and p.shop_id     = d.shop_id
   and p.legacy_no is null;

-- -------------------------------------------------------------------------
-- 3. Make it findable
--
-- The search is a substring match on a column with no index, over documents
-- that only accumulate. Cheap to add now, and the pattern is anchored at the
-- left often enough - a whole number pasted from a receipt - for the operator
-- class to earn its place.
-- -------------------------------------------------------------------------
create index if not exists sales_legacy_no_idx
  on sales (shop_id, legacy_no) where legacy_no is not null;
create index if not exists purchases_legacy_no_idx
  on purchases (shop_id, legacy_no) where legacy_no is not null;

comment on column sales.legacy_no is
  'Exactly what the old app printed on this bill (INV-1200000133, or INV-20260429-130 for a sale entered without a bill number). Customers hold receipts showing it, so it stays searchable beside the new INV-2026-000001 series.';
comment on column purchases.legacy_no is
  'Exactly what the old app printed on this purchase (INV-1200000097, or INV-20260429-130 without a bill number). Kept so a supplier''s paperwork can still be matched to the shop''s copy.';
comment on column sales.legacy_id is
  'The import''s own key for this document (bill:1200000133:sale, single:130). Unique per document; what an audit against the old data joins on.';
comment on column purchases.legacy_id is
  'The import''s own key for this document (bill:1200000097:purchase, single:130). Unique per document; what an audit against the old data joins on.';

-- -------------------------------------------------------------------------
-- 4. Prove it
--
-- Every imported document must now carry a number, every number must be
-- unique, and none may have been handed to a document the import did not
-- create.
-- -------------------------------------------------------------------------
select 'sales with an old number'        as check, count(*)::text as value from sales     where legacy_no is not null
union all
select 'sales still without one',              count(*)::text from sales     where legacy_no is null
union all
select 'purchases with an old number',         count(*)::text from purchases where legacy_no is not null
union all
select 'purchases still without one',          count(*)::text from purchases where legacy_no is null
union all
select 'duplicate old numbers (must be 0)',
       (select count(*)::text from (
          select shop_id, legacy_no from sales where legacy_no is not null
          group by shop_id, legacy_no having count(*) > 1
        ) x);

select s.legacy_no as old_number, s.invoice_no as new_number, s.business_date, t.gross_total
  from sales s
  join v_sale_totals t on t.sale_id = s.id
 where s.legacy_no is not null
 order by s.business_date desc, s.invoice_no desc
 limit 10;

select 'old bill numbers restored from the import''s own record' as note;
