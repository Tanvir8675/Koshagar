# Actual staging bill dependency UI tests

Project pntsyrtjjpdfdswxbufb, QA shop c6ae3df7-8d34-4291-a28f-5caadebf81be. No live deployment.

Browser tests passed:
- Paid sale INV-SEL-2026-000001: edit price rejected for allocated payments; cancel also rejected for allocated payments.
- Paid purchase INV-PUR-2026-000001: edit price10->11 rejected for allocated payments.
- Same purchase cancel rejected because5 units had already been sold. This verifies consumed-stock protection; it does not independently demonstrate the purchase payment-cancel guard, because the earlier stock check wins.

Each successful rejection assertion also compared complete ordered records before/after in11 QA tables: sales,sale_lines,purchases,purchase_lines,payments,payment_allocations,party_bills,party_bill_offsets,cash_ledger,stock_lots,stock_lot_consumption. All unchanged. UI displayed persistent errors, not success. Script scripts/verify-staging-payment-guards.cjs; --purchase-only resumes the purchase cases.

Initial purchase edit price21 triggered funding before reaching the dependency check; canceled without approving funding. Then used price11 to test dependency rejection without extra cash. Review funding-before-edit-rejection sequencing separately; do not change funding policy without discussing intended behavior. Initial cancel assertion expected payment wording but observed correct consumed-stock wording. Corrected expected scope and reran purchase checks successfully.

Still pending: successful purchase edit/cancel on an unconsumed fixture, active-return bill dependency UI checks, multi-line combinations. These results do not complete all bill lifecycle coverage.
