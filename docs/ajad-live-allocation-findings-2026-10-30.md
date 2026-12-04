# Ajad live allocation diagnosis — 2026-10-30

Source: user-supplied negative_bill_diagnostic from live (attachment 6fc87fe2-a526-4a58-b20e-f46b17020430). No live changes performed.

## Confirmed cause
PAY-2026-000232 (2026-10-29, payment 40614ede-9482-44c2-bb64-cd356df6b478) is posted for 1000 with net_cash_out 1000. Its full allocation 0baa9e31-d46c-41e6-93ca-2969e5cd9db2 points to bill 002b66f0-78a5-4633-b30a-d084c39098be. That bill's original 2128 is already entirely offset by posted purchase return PRT-2026-000009. Existing active allocations 740.20 plus the new 1000 make its current balance -1740.20. The 1000 did not reduce the remaining positive purchase bill.

PAY-2026-000230 and PAY-2026-000231 are reversed; each has net_cash_out 0. Their historical allocation rows remain but are excluded from posted-payment balance calculations. Do not count or repair these as active payments.

Earlier misplaced active allocations: PAY-2026-000222 = 500 and PAY-2026-000225 = 1000. Including PAY-2026-000232, 2500 is allocated onto the three already-settled balances. The older 1500-only staging repair is obsolete for live.

## Proposed current-state correction (not executed)
Move only the five reviewed active allocation rows (four from the earlier staging plan plus 0baa9e31-d46c-41e6-93ca-2969e5cd9db2) to the oldest remaining payable bill afe51b0f-fd36-45e8-8c6a-6ae478893ffd, preserving each payment's total. Merge the two split payments into one allocation each as required by the payment/bill uniqueness rule.

Expected balances from the supplied snapshot:
- Three negative bills: -303.80, -456.00, -1740.20 -> 0 each.
- Target bill: 5887.80 - 2500 = 3387.80.
- New Oct29 purchase bill 567cad22-8729-4b9b-999d-acf6002c4d6e: remains 922.
- Supplier signed net payable: 4309.80 before and after (3387.80 + 922 after correction).
- Cash ledger, payment amounts/statuses, return offsets, stock and invoice amounts must remain unchanged.
- Reversed payment allocations remain unchanged. Preserve full before/after audit of affected active allocations.

## Required before applying
Fresh backup with writes paused, refreshed source/target state assertions, local rehearsal of the updated five-row plan including reversed history and new 922 bill, and installation of reviewed return-aware payment prevention safeguards. Prepare a separate reviewed live script; never run staging-only scripts in live. Any intervening changes must cause the repair to abort, not silently reallocate to a different target. No data has been repaired by this diagnostic.

Prepared focused live preview/apply scripts plus runbook. Local regression passed, including legacy helper, reversed history, stale/repeated application refusal and future correct allocation. Live execution remains pending fresh backup and rehearsal; this is not a full migration rollout.
