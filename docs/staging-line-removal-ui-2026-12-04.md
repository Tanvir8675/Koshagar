# Single-line removal: staging verification, 2026-12-04

Staging `pntsyrtjjpdfdswxbufb`, QA shop `c6ae3df7-8d34-4291-a28f-5caadebf81be` (ERP Browser QA 2026-10-27) only. Live is untouched; migration 80 has not been applied there.

User rule (2026-11-01): Delete on a row removes only that line. The rest of the bill stays, the line's share of the bill discount comes off, freight is unchanged, and the bill is cancelled only when its last line goes. No new per-line discounts.

- Database: the user applied `80_remove_document_line.sql` to staging, then ran `staging-line-removal-test.sql`: `LINE REMOVAL TEST PASSED - fixtures roll back`. Locally, all 17 PGlite tests pass. The local test needed three fixes to the test script itself (an `id` variable shadowing columns, and calls to `default_cash_account` and `reverse_payment`, which an authenticated owner cannot call directly). The migration needed none.
- Screen: `scripts/verify-staging-line-removal.cjs` through the real UI. Sale 1x10 + 2x10, discount 3, fully paid (INV-2026-000007): cash 141 -> 168, stock 5 -> 2. Deleting the 1x10 row kept the 2x10 line; the discount became 2 (share round(3x10/30) = 1); cash 159; stock 3; the replacement is INV-2026-000008 and 000007 is reversed. Deleting the last row cancelled the bill: stock 5, value 50, cash 141, due 99, the exact baseline.

Not covered here: purchases with freight from the screen (covered in the database test), partially paid bills from the screen (also covered in the database test), and return-line removal from the screen.

Note: removal behaves like an edit, so the remaining lines get a new invoice number.
