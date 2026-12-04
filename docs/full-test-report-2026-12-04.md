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

## Second round (same day): the drawer rule and negative / over-limit values
- User rule: money never leaves the drawer beyond what it holds; when it would, the app asks where the rest comes
  from (investment or loan), in every case. The database already refused every overdraw (purchase, expense,
  withdrawal, supplier/loan payment, cash refund) and the app cannot switch that off; the earlier note that a
  supplier payment was accepted came from a test that paid less than the drawer held. Screens now open the
  funding dialog for expenses, withdrawals, supplier payments (new and raised by an edit) and loan repayments.
  Verified on staging (`scripts/verify-staging-cash-funding.cjs`), including a full cycle with the user's PIN.
- Negative and over-limit values: the database refuses all 28 tried (`docs/staging-full-db-test.sql`, now 112
  pass, 0 fail). A refund price above what was charged is ignored: the database refunds the original price.
- Screen (`scripts/verify-staging-limits-ui.cjs`): **25 pass, 0 fail**, with nothing saved. Three real bugs were
  found and fixed: a negative "amount received" on a credit sale, a negative "amount paid now" on a purchase,
  and a negative bill discount were each quietly turned into 0 and SAVED. A redraw of the cart also erased a
  typed negative discount. All of these now refuse with a message.
- Migration 85: a discount larger than the bill is refused with its own clear reason (applied to staging).
- Cosmetic fixes: no "৳৳", quantities shown as quantities, no raw product ids.
- Regression: the full screen test is still 38 pass / 0 fail. Books at baseline throughout.
- Open: entries dated far in the future (e.g. 2099) are accepted - for the owner to decide.

## Final regression before live (same day)
- `scripts/run-all-staging.cjs` ran every staging screen script that needs no admin PIN, one after another, with
  the books checked after each: **22 / 22 pass**, books at baseline after every one. Five older scripts were
  updated to today's rules (one-line removal, the short return note, today's date, the discount field) - the app
  was right in each case.
- Practical shop day (`scripts/verify-staging-shop-day.cjs`), entirely through the screen: purchase part paid,
  cash sale, credit sale, customer pays 30 with "Pay All Bills", a return, an expense, a supplier payment.
  End of day: cash 156, customers owe 19, supplier owed 80, stock 8 worth 96; revenue 140, cost 74, profit 66.
  Hand math = database = dashboard, credit page, stock page and the Reports tab (NET REVENUE ৳140, PROFIT ৳66).
  The whole day was undone to the baseline.
- PIN scripts (cash funding with investment, loan with party, loan undo) passed earlier the same day with the
  user typing the PIN.
- Fixed on the user's instruction: with items already in the bill, a line typed in the boxes but not added was
  dropped in silence on Save. Save now asks "Add the typed item to this bill?" - Add and save puts it in;
  Cancel saves nothing. Verified on staging (`scripts/verify-staging-pending-line.cjs`); the cart scripts still pass.
