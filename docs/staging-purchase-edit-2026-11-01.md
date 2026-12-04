# Actual staging UI purchase edit/cancel

Passed scripts/verify-staging-purchase-edit.cjs in authenticated browser against staging pntsyrtjjpdfdswxbufb, synthetic QA shop c6ae3df7-8d34-4291-a28f-5caadebf81be. No live data changes.

Verified DB views and ledger after every UI operation:

| Step | Stock quantity | Stock value | Cash | Customer due | Supplier due |
|---|---:|---:|---:|---:|---:|
| Baseline |5|50.00|141.00|29.00|70.00|
| Cash purchase2 at10.01 |7|70.02|120.98|29.00|70.00|
| Edit to3 at10.02 |8|80.06|110.94|29.00|70.00|
| Cancel replacement |5|50.00|141.00|29.00|70.00|

Original PUR-2026-000003 line734b762a-b7cc-4710-8570-fa5548bd043d; replacement PUR-2026-000004 line963771a6-2c8d-4cf5-86ae-fd67ad6cb471. Used actual entry/edit/report buttons, persisted success dialogs and cancellation confirmation. Normal reversed documents remain in QA history. No active fixture remains.

This covers an unconsumed fully-paid single-line purchase, exact currency cents, successful edit replacement and cancellation. It does not complete active-return dependency, multi-line, freight-edit or concurrent-edit coverage.
