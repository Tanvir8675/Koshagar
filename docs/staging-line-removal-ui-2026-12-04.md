# Single-line removal: staging verification, 2026-12-04

Staging `pntsyrtjjpdfdswxbufb`, QA shop `c6ae3df7-8d34-4291-a28f-5caadebf81be` (ERP Browser QA 2026-10-27) only. Live is untouched; migration 80 has not been applied there.

User rule (2026-11-01): Delete on a row removes only that line. The rest of the bill stays, the line's share of the bill discount comes off, freight is unchanged, and the bill is cancelled only when its last line goes. No new per-line discounts.

- Database: the user applied `80_remove_document_line.sql` to staging, then ran `staging-line-removal-test.sql`: `LINE REMOVAL TEST PASSED - fixtures roll back`. Locally, all 17 PGlite tests pass. The local test needed three fixes to the test script itself (an `id` variable shadowing columns, and calls to `default_cash_account` and `reverse_payment`, which an authenticated owner cannot call directly). The migration needed none.
- Screen: `scripts/verify-staging-line-removal.cjs` through the real UI. Sale 1x10 + 2x10, discount 3, fully paid (INV-2026-000007): cash 141 -> 168, stock 5 -> 2. Deleting the 1x10 row kept the 2x10 line; the discount became 2 (share round(3x10/30) = 1); cash 159; stock 3; the replacement is INV-2026-000008 and 000007 is reversed. Deleting the last row cancelled the bill: stock 5, value 50, cash 141, due 99, the exact baseline.

- Part-paid bills on screen: `scripts/verify-staging-line-removal-partial.cjs`, baseline stock 5/50, cash 141, receivable 29, payable 70.
  - Purchase PUR-2026-000007: 1x10 + 2x10, freight 6, paid 10. Cash 125, payable 90, stock value 86. Removing the 1x10 line kept freight at 6 and the paid 10: payable 80, stock 7/76, cash unchanged. Removing the last line restored the baseline exactly.
  - Sale INV-2026-000009: 1x20 + 2x20, discount 6, received 50. Cash 191, receivable 33. Removing the 1x20 line gave discount 4 and total 36; the 50 received was capped at 36 with 14 refunded (cash 177, receivable 29). The replacement is INV-2026-000010. Removing the last line restored the baseline exactly.
- Return lines: a return entered on screen always holds one line, so deleting it cancels that return. Codex verified that path on screen on 2026-11-01 (staging-active-return). Removing one line of a multi-line return is proven only by the database test, because the UI cannot create one.

Behaviour noted for the user: when the amount already received exceeds the bill's new total after a removal, the excess is refunded in cash (the same rule bill editing uses, following "no overpayment, ever").

Note: removal behaves like an edit, so the remaining lines get a new invoice number.
