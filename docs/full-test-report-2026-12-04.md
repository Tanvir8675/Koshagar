# Full test before going live (2026-12-04)

Both sides were tested on staging, each case against hand-worked figures, with normal, edge, invalid and
critical cases.

## Database side: `docs/staging-full-db-test.sql` (runs in the Supabase editor; rolls back)
- Staging (real Supabase, after 84): **83 pass, 0 fail, 6 recorded for review**. Local PGlite gives the same result.
- Areas: opening cash, purchase (cash, credit, part paid + freight, fractional rate, box conversion, closed
  month, drawer guard, cross-shop, retry key), sale (FIFO cost, retry key, credit, % discount, stock, discount
  limits, closed month, unit without conversion), payments (exact, one-paisa overpay, zero, no due, undo, undo
  twice), returns (due first then cash, exceeds original, other sale's line), cancel (twice, return after cancel),
  expense, withdrawal, investment, loan (party rule, repay, overpay, undo with repayments), stock adjustments,
  products, archive, security (non-member), and cross-checks that the books agree (drawer, snapshot,
  receivable, payable, stock value, profit, product report, stock reconciliation, no negative bill).

## Screen side: `scripts/verify-staging-full-ui.cjs` (QA shop)
- **38 pass, 0 fail.** Every action is checked in the database after the screen action, and everything is
  undone through the screen. The books ended at baseline (stock 5/50, cash 141, receivable 29, payable 70).
- Areas: expense add/edit/delete/invalid/over-drawer; withdrawal likewise; customer payment add/edit/delete/
  overpay/zero; supplier payment add/delete/overpay; stock adjustment damage/found/delete/over-stock; product
  add/duplicate/empty/delete; entry-form invalid input (no qty, no price, over stock, credit without phone,
  received more than bill); dashboard cash, credit dues, stock page and invoice all equal the database.
- Earlier screen scripts, today: sale/purchase/bill cart, % discount, fractional rates, bill edit, line removal,
  returns (split, note, filter), double click / lost reply / recovery, Clear Bill, loan with party, loan undo.

## Bug found and fixed
- **Adding a product with no category failed** (NULL into a NOT NULL column). Fixed by migration 84, which has
  been applied to staging. It is probably on live too, so it must go there.

## For the owner to decide
1. A supplier payment larger than the cash in the drawer is accepted by the database (purchases, expenses and
   withdrawals are refused in the same situation).
2. Over-drawer expense/withdrawal: the first message says the cash "will go negative", then the database refuses.
   The wording should say it is refused.
3. Cosmetic: "৳৳142" (double taka sign) in the withdrawal warning; the stock adjustment warning puts ৳ on
   quantities ("Only ৳5 in stock — cannot remove ৳99"); the product list shows a raw id next to the name.
4. A discount larger than the bill is refused, but the message reads "received 0.00 against a bill of -10.00".
5. A bill discounted to exactly 0 is accepted (recorded only).

## Not tested here
Sign-up, login, password reset and OTP (these send real email); creating, archiving, purging and restoring
shops, and backup import (account-level and destructive); the month lock toggle and cash-count correction
(admin PIN); printing; several phones at once on staging (covered by the local concurrency test only).
