# Ajad repair runbook — 2026-10-30

This is a focused live correction, not the full staging rollout.

1. Pause application writes and obtain a fresh full backup using scripts/backup-supabase.ps1. Keep credentials and SQL dumps private. Verify dump completion and restore readiness before applying.
2. Intended project: sgkzccuaeshfjpjisxoh (LIVE). Execute the entire docs/live-ajad-repair-2026-10-30-preview.sql, retaining its ROLLBACK.
3. Expected preview: corrected_target_due 3387.80 and unchanged_supplier_net_payable 4309.80. All other checks must pass. If any state/prerequisite check fails, stop and collect a fresh read-only diagnostic; do not weaken guards.
4. After successful preview and backup verification, execute the separate docs/live-ajad-repair-2026-10-30-apply.sql as a whole. It commits both the allocation correction and focused prevention together.
5. Run docs/supabase-financial-reconciliation.sql and docs/supabase-negative-bills-diagnostic.sql. Verify three negative bills now zero, target due 3387.80, later bill 922, cash and stock unchanged, reversed payments unchanged and no unexpected negative balances. Refresh the live app and confirm Ajad's displayed due/history.

## Scope
- Move five active allocation rows (PAY-222, PAY-225, PAY-232) to the remaining purchase bill, producing three allocations.
- Make bill_balance read the existing return-aware v_bill_balances, and add the reviewed allocation balance guard.
- The current record_payment must call bill_balance; otherwise abort for review.
- Lock relevant tables; assert exact source IDs/status/amounts, target due, supplier signed net due and payment cash amounts. Hash protected tables and unrelated allocations before/after. Record a before/after audit.
- No second cash movement; no stock rewrite; no modification of reversed payments.
- Does not install all migrations 64–77 or the complete new record_payment wrapper. Broader release work remains separate.

## Verification
2026-10-30 live outcome: user reported `AJAD LIVE REPAIR CHECKS PASSED,3387.80,4309.80`, then live reconciliation with all five finding arrays empty. Business shop quantity 6519.5/value 399348.64; cash ledger in 1194950.97/out 1450635.51; payable 97757.84/receivable 100671.04. This supersedes pending-live status below. The apply script checked protected table hashes transactionally. Live app display confirmation and the broader release remain pending.

2026-10-30: user ran the live rollback-only preview successfully: target due 3387.80, supplier net payable 4309.80. Fresh backup `20261030-143115-56fcfae0` passed manifest size/SHA256 verification. `scripts/verify-business-backup-local.cjs` restored its actual schema and all 35 public business tables into a disposable network-disabled PostgreSQL 17 Docker container. All table row counts and public foreign keys passed; the exact preview rolled back to the same reconciliation, and the exact apply script passed locally with zero negative bill balances. Container removed afterward. Auth user IDs were scaffolded for references; Supabase Auth/Storage/platform roles and stored files were NOT restore-tested. This verifies the ERP business backup/repair path, not a full Supabase disaster recovery. Live apply remains pending.

node --test tests/live-ajad-repair.test.cjs passed on a disposable PostgreSQL engine. It reproduces the legacy payment implementation/helper, five wrong active allocations, both reversed allocations and the later 922 bill. Tests verify rollback of both data and prevention DDL in preview, changed-state refusal, committed repair, repeat refusal, unchanged cash/payment/stock/unrelated allocation hashes, and a subsequent 100 payment reaching the corrected target instead of a settled bill. No live SQL has been executed by the agent.
