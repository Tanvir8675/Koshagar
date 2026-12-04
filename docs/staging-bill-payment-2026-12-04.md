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
| 1. Cash sale 3 x 3.335 | form keeps price to the paisa → 3 x 3.34 = 10.02; paid in full | net 10.02, cash 10.02, due 0 |
| 2. Cart 1 x 100.50, 1% discount | 1.005 → 1.01; net 99.49 | discount 1.01, cash 99.49, due 0 |
| 3. Edit sale 1 → 2 x 4 = 8 | paid in full stays paid in full; 2.02 refunded | cash 8, due 0, drawer −2.02 |
| 4. Credit 2 x 10, received 5 → edit 1 x 3 | payment capped at 3; 2 refunded | cash 3, due 0, receivable back to 29 |

All entries were cancelled through the screen; the books returned to baseline
(stock 5 / 50, cash 141, receivable 29, payable 70).

## Found along the way (not changed; for the user to decide)
1. **The entry form rounds a typed price to 2 decimals** (3.335 → 3.34), and has always done so. The database
   then works on 3.34 consistently, so there is no mismatch or phantom due.
2. **"Clear Bill" does not clear the saved draft** (`clearEntryBill` in `frontend/modules/entry-cart.js`
   never calls `saveEntryDraft`). The cleared items come back the next time Sale or Purchase is opened, and they
   would be saved with the next entry.

## Release order
The frontend from `cd0361a` onward requires 82 (it sends `pay_in_full` with cash 0). Live must get 64–82 before
the rebuilt frontend.
