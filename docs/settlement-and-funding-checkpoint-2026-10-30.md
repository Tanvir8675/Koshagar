# Settlement and funding verification — 2026-10-30

Deployment is ON HOLD per user instruction until outstanding functionality and verification are completed. Do not treat the earlier rollout plan as an instruction to deploy now.

## All-party audit
Live result supplied by user at 2026-10-30T14:58:19.338977Z matches the tested backup counts: 5 shops / 243 payments / 281 allocations / 20 offsets; findings empty; the same one 0.01 review item. This completes the current live audit for the stated checks, not all accounting correctness.

Targeted backup inspection explains the cent's allocation chain: PAY-2026-000036 (7505.00) allocated 7504.99 to bill 0e58ac5a-f4fd-4258-b26a-c213b7306ade and 0.01 to bill 050f84db-6b86-4396-8b0f-8728f37d1255. The latter bill amount is 3885.00; PAY-2026-000049 subsequently allocated the remaining 3884.99. Its cash receipt of 3885.00 therefore leaves a real recorded unallocated remainder of 0.01, rather than a negative settled bill. No offsets exist for this party in the backup. This identifies the recorded chain, not why the original invoice had fractional cents or the user's historical payment intent.

Backup also shows later receivable bills with balances 994.00 and 1800.00, but historical money must not be silently reassigned to one. No live correction/refund/write-off performed. If settling the legacy cent, prepare a current-state guarded allocation with audit and unchanged cash only after reviewing current party history. Do not tell the user the remainder has already been resolved.

`all-party-settlement-audit-readonly.sql` checks allocation shop/party/direction, active payments on reversed bills, payment overallocation, payment-linked signed cash including reversal, account scope, offset relationships and negative balances. It returns legacy unallocated payments and inactive offsets separately for review. It cannot reconstruct user intent or prove oldest-first chronology.

Tested on the actual Oct30 backup in network-disabled PostgreSQL 17. Before the already-reviewed Ajad correction, all three known negative bills were detected. After local repair: 5 shops, 243 payments, 281 allocations, 20 offsets; no findings in these checks. One review item: PAY-2026-000049 (`790feed4-b261-497e-98ae-d2cfaeedc423`), original business shop, party `0ad5d92d-cea4-4a42-adc1-c26fe31ee602`, posted cash in 3885, allocations 3884.99, unallocated 0.01. Do not infer rounding cause, fabricate a bill, alter cash, or silently discard the cent. Current live audit and party history investigation remain pending.

## Confirmed loan reversal bug and fix
Migration 32 provides reverse_loan, but migration 24's document_reversals_original_type_check excludes loan. After repayments are reversed, cancelling the loan reaches the audit insert and fails; the transaction rolls back. Reproduced on restored business schema upgraded through 77 using a synthetic authenticated owner fixture.

Migration 78_loan_reversal_audit_type.sql adds loan to the existing allowed reversal types. No business rows are rewritten, no new product workflow is introduced. This restores the already-intended loan cancellation behavior. Not applied to Supabase/live.

`staging-funding-lifecycle-test.sql` verifies exact cents for initial cash100, investment50.01, loan200.02, repayment30.01; repeat keys post once; investment does not become same-day opening; next-day opening carries forward; outstanding loan170.01; loan cancellation blocked while repayment exists; 170.02 overpayment rolls back; undo repayment, loan and investment returns cash and next-day opening to100. Fixtures roll back.

After 78, actual-backup local rehearsal passed all four rollback suites (transaction, backup roundtrip, freight, funding). Reconciliation remained unchanged after migrations and tests. This is database evidence, not browser coverage. Auth/Storage platform restoration is outside this local harness.

## Remaining
New local regression evidence: `staging-bill-lifecycle-test.sql` passes under authenticated owner in PGlite PostgreSQL 18.6. It covers purchase edit and identical-key retry, sale replacement failure after reversal with original sale/stock/dues/edit count/cash snapshot unchanged, successful sale edit, return valued from replacement line, edit/cancellation blocked while sale return active, edit blocked by allocated payment, repayment/return/sale undo, purchase return and undo, and final purchase cancellation restoring zero stock/dues/net cash movement plus initial opening cash1000. Full local suite: 16 passed. This adds database evidence only; browser coverage for these exact combinations and running this new script against the restored Docker backup remain pending. The backup rehearsal runner now includes it for its next run. No application behavior or live data changed in this step.

- Decide/document the treatment of the explained legacy 0.01 unallocated payment; no automatic repair.
- Authenticated browser loan/investment lifecycle, further bill edit/cancel/return combinations.
- Review direct loan RPC with missing party: current implementation can record incoming cash without creating a payable; frontend normally supplies a party. No behavior change made yet.
- Expanded return comments, invoice-ID search, return navigation remain deferred work to finish before release.
- Real Supabase committed-response-loss browser coverage remains unverified; local database and intercepted browser evidence are distinct.
