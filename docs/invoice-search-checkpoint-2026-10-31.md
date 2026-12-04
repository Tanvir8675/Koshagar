# Invoice search — 2026-10-31

Local candidate only. No deployment or data changes.

- Shared matcher accepts stored PUR/INV, displayed INV-PUR/INV-SEL, legacy numbers, partial numbers, case/whitespace and pasted dash variants. Sale vs purchase prefixes stay distinct.
- Applied to Sales/Purchase report transaction filters, return source-bill search and customer/supplier credit search. Report return rows can match their linked original invoice number as well as their own return number.
- Credit legacy lookup resolves the original transaction. Phone-digit fallback applies only to phone-like queries, avoiding a false invoice result based on digits in a phone number.
- Existing date/product/party/remaining-returnable filters stay in effect. Search does not change report totals, add returned stock or make fully returned lines returnable again. Stock/product search remains product search, not invoice search.
- Actual authenticated staging browser verification passed using `scripts/verify-staging-invoice-search.cjs`: QA customer/supplier credit, sales/purchase reports and both return source pickers matched printed invoice numbers; credit and reports also matched stored numbers. Nonexistent invoice numbers produced no matches. Daily/monthly report redraw retained results.
- Browser testing exposed a separate full-report aggregate filter that overwrote correct lightweight search results after totals refreshed. Both aggregate filters now use the shared invoice matcher. Regression coverage checks original invoices, linked returns, nonexistent IDs and unchanged aggregate totals.
- Invoice-search + stability tests: 32 passed. Payment rows matched before/after; no financial POST attempts occurred during the browser test. This verifies the tested QA cases, not every historical invoice or every ERP operation. Build artifacts remain stale; nothing deployed to live.
