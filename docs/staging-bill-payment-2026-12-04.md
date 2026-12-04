# Migration 82 on staging — the database computes the bill's money (2026-12-04)

Rule (user): the browser only takes input and shows results; the database does
every calculation.

## Applied and tested
- Staging `pntsyrtjjpdfdswxbufb`: `db/postgres/82_database_computes_bill_payment.sql` applied by the user.
- `docs/staging-bill-payment-test.sql`: **BILL PAYMENT TEST PASSED** (exact 3 x 3.335 = 10.01, 1% of 100.50 = 1.01,
  100% / 101%, purchase paid in full with freight, edit carry-over for sale and purchase).
- Screen, QA shop `c6ae3df7…`, `scripts/verify-staging-bill-payment.cjs`. Each figure was checked against the
  database (sales, sale_lines, cash_ledger, v_bill_balances) and against hand math:

| Case | Hand math | Database |
|---|---|---|
| 1. Cash sale 3 x 3.335 | rate kept as typed; 10.005 → 10.01; paid in full | rate 3.335, net 10.01, cash 10.01, due 0 |
| 2. Cart 1 x 100.50, 1% discount | 1.005 → 1.01; net 99.49 | discount 1.01, cash 99.49, due 0 |
| 3. Edit sale 1 → 2 x 4 = 8 (form showed 3.335) | paid in full stays paid in full; 2.01 refunded | cash 8, due 0, drawer −2.01 |
| 4. Credit 2 x 10, received 5 → edit 1 x 3 | payment capped at 3; 2 refunded | cash 3, due 0, receivable back to 29 |

All entries were cancelled through the screen; the books returned to baseline
(stock 5 / 50, cash 141, receivable 29, payable 70).

## Found along the way
1. **Fixed on the user's instruction:** the entry form used to round a typed rate to 2 decimals (3.335 → 3.34,
   giving 10.02). User rule: cash changes hands in whole taka, but rates stay fractional so bill totals come out
   right. A rate now keeps 4 decimals (unit_price is numeric(18,4)) in single entry, the cart and the edit form;
   only money (totals, cash, dues) is rounded to the paisa, by the database. A purchase in single entry still
   derives its per-unit rate from the total (its total is right; the stored rate can differ in the 4th decimal).
2. **Fixed on the user's instruction: "Clear Bill" did not clear the saved draft.** The cleared items came back
   the next time Sale or Purchase was opened and would be saved with the next entry (seen in this test run).
   `clearEntryBill` now saves the emptied draft. Verified on staging with `scripts/verify-staging-clear-bill.cjs`:
   after Clear Bill, leaving the page and a reload, the cart and the draft are empty, and nothing was posted.

## Release order
The frontend from `cd0361a` onward requires 82 (it sends `pay_in_full` with cash 0). Live must get 64–82 before
the rebuilt frontend.
