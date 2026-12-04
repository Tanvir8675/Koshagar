# Return split decided by the database: staging verification, 2026-12-04

User rule (2026-12-04): a return settles what the party owes first; only the rest moves as cash. The database is the only authority; the browser shows a preview only.

- Gap found: the browser computed refund_cash from data it last loaded, and post_return trusted it. A stale screen could leave the excess as an open credit (an advance).
- Migration 81 (`81_return_split_decided_by_database.sql`): post_return computes the refund itself under the finance lock, as return amount - min(return amount, return_credit_capacity), where capacity uses exactly the bills settle_return_bill offsets. A browser-supplied refund_cash is ignored except for backend (import/restore) sessions. The cash-balance guard now runs after the split. The result includes refund_cash and credit, and the success box shows them.
- Local: 18/18 PGlite tests pass. The new `staging-return-split-test.sql` covers due-first (70 settled + 10 cash), a stale screen (browser sends 10, database refunds 50 against a real due of 30), no due (full refund), walk-in (full refund), supplier side (70 + 10 cash in), and no open return credit left.
- Staging: the user applied 81 and the SQL test passed. The user ran the read-only `opening` party-bill check: no rows, so no imported opening dues are outside the offset rule.
- Screen, `scripts/verify-staging-return-split.cjs`, QA shop, baseline stock 5/50, cash 141, receivable 29, payable 70:
  - QA Supplier: bought 10x10 paid in full (cash 41), returned 8. Box: "Due adjusted ৳70. Cash received back: ৳10". Database: payable 0, cash 51, stock 7/70.
  - QA Customer: sold 4x10 paid in full, returned 4. Box: "Due adjusted ৳29. Cash refunded: ৳11". Database: receivable 0, cash 80.
  - Undoing both returns and both bills through the screen restored the baseline exactly.
- Not on live. The live release needs 64-81 together with a rebuilt frontend.
