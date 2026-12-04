# Stability audit and local repairs

Audit started 2026-10-25; handoff updated 2026-10-26 (Asia/Dhaka).

**Status:** local repairs and the checks below are complete. Database migrations were executed only in an isolated, in-memory PostgreSQL engine. No deployment, production SQL execution, production data repair, database reset, or historical-data cleanup was performed. The read-only audit preceded repairs; unrelated existing changes were preserved.

Confirmed requirements: customer and supplier balances remain separate, including for the same person; prepare and locally test exact return amounts while preserving existing values; do not deploy.

## Reviewed system

The static frontend boots through app.js and shared functions in index.html. Authentication and requests use data/auth.js and data/supabase-api.js. load-shop.js maps PostgreSQL records into the UI model; write-shop.js shapes posting/editing/reversal RPCs. server-totals.js reads authoritative balances and dated summaries; calc/financial.js supplies local calculations. Inventory uses movements and FIFO lots. Debt uses party bills, payment allocations and return offsets. Editing reverses and reposts within an RPC transaction.

Reviewed paths: startup, reconciliation, sales/purchases, return pricing and settlement, stock costing, customer/supplier/loan balances, payment editing, invoices, reports, and bill/return reversal. Source inspection cannot establish which migrations are installed in the actual database.

## Findings, dependencies and minimal repairs

| Root cause | Affected path | Repair and evidence |
|---|---|---|
| Duplicate record loading and timeout/watchdog races could reset UI/data while requests continued. | Bootstrap -> loadData -> enterApp -> API | Reuse initial load, show loading status, retain transport timeouts and fetch summaries in the background. Browser fixture passes with an 8.5-second record load and 15-second summary delay. |
| Per-bill full-history date scanning/sorting caused excessive work; quiet days and loan payments were mishandled. | Dashboard/reports -> due helpers | Cache latest date by dataset/revision, include loan payments and allow later quiet days. The 5,000-record/1,000-bill fixture performs 5,000 date conversions instead of 5,000,000. |
| Live balances overwrote dated snapshots and mixed loans into supplier payable. | Reports -> snapshot cache -> business_snapshot | Preserve the database snapshot; fixture retains supplier debt 80 separately from loan debt 500. |
| Late responses repopulated cleared caches. | Reload/shop switch -> totals requests | Check captured shop and generation before committing responses. Both reload/switch tests pass. |
| Grouping mixed customer/supplier accounts and could overwrite loans with an empty group. | Credit page -> grouping -> party bills | Filter each account side and preserve loan aggregates. Same-person customer/supplier/loan fixture passes. |
| Return-only parties disappeared; negative debt was labelled settled. | Credit metrics -> display | Include return credits and use absolute balance for settlement. |
| Supplier dialog displayed party-wide debt while preview/save used selected bill amounts. | Payment modal -> preview -> RPC | Display selected-bill amounts consistently. Actual allocation remains oldest-first within the selected account. |
| Editing an allocation replaced the whole payment with that slice's amount. | Loader -> editor -> edit_document | Carry whole-payment amount/id/note, preserve loan metadata and avoid loan cash double-counting. Editing a 200 slice of a 500 payment submits 500. |
| Allocation by party/direction let supplier payments settle the same person's customer refund. | Payment form -> record_payment -> bills | Optional party_side scopes new UI payments to customer/supplier/loan. Single-account edits preserve scope. SQL tests cover supplier payment/edit/reversal and customer refund payment separately. |
| Purchase reconciliation deducted returns while retaining a separate return credit. | Purchase/return bills -> reconciliation | Preserve the original invoice and separate return credit; partial/full-return fixtures pass. |
| Return display groups were treated as actual document IDs for deletion. | Return delete -> adapter -> reverse_document | Resolve the parent from the selected return line; test targets document B despite display group A. |
| Two-decimal quantity rounding and rounded unit rates lost exact return amounts. | Return entry/edit -> loader -> invoice -> post_return | Preserve three quantity decimals, cumulative original-invoice amounts and exact edit/refund totals. |
| Four-decimal unit prices cannot represent every amount; independently rounded discount shares drift. | Invoice -> return_lines -> stock/cash/debt | Migration 66 stores authoritative line_total with price-based fallback. Discount cents allocate cumulatively by line number. SQL fixture returns 150 + 150 of 300 units for exactly 50 + 50 = 100; three discounted lines total 2.99. Existing return rows remain equal across migration. |
| Draft 66 removed party inheritance, cash checks and purchase-lot-first costing. | post_return -> original document, cash and lots | Restore safeguards and source-party validation. Historical price, inherited party, lot cost and insufficient-cash checks pass. |
| Draft 64 changed visible balances without bill_balance/allocation/dated-summary consistency; repeated settlement reused the original amount. | Return offsets -> allocator/reports | Use remaining balances, lock targets and account for offsets consistently. Repeated settlement, dated dues and payment-after-return tests pass. |
| Offset access lacked RLS/restricted helpers; view replacement dropped security_invoker. | Authenticated reads -> offsets/view | Enable RLS, restrict internal helpers and preserve view security explicitly. Tenant tests hide other-shop rows. |
| Backend identity used current_user inside SECURITY DEFINER, seeing the owner instead of the caller. | Authenticated RPC -> period/member guard | Migration 67 uses request role or direct session identity. Nonmember rejected; member/admin/service cases pass. No claim of production exploitation. |
| Reversal could strand posted allocations/active offsets; UI promised linked returns would be deleted. | Delete UI -> reversal -> bills | Block unsafe reversal and correct wording. Rejected paid-bill reversal rolls stock back; successful sale/purchase/return/payment edits and cancellations pass fixtures. |

## Verification

- **17 source-function tests passed**, using actual functions and synthetic records.
- **5 disposable PostgreSQL tests passed**: parent migration/workflow test plus four security/default-amount subtests. Engine: PostgreSQL 18.6, PGlite 0.5.11.
- Fresh schema through migration 68 loads. Return rows created before 66 remain unchanged afterward.
- SQL assertions passed for exact amounts, discount cents, historical prices/party, purchase-lot cost, offsets, dated dues, cash refusal, separate accounts, allocation, edits, cancellations, rollback, helper permissions and tenant isolation.
- **2 source-browser tests passed**: anonymous login and delayed authenticated synthetic startup. External requests blocked/stubbed; no real credentials.
- **Build passed**: npm run build. Generated files remain local.
- **1 built-distribution browser test passed**: anonymous startup at localhost:3000.
- **Syntax passed**: 27 non-vendor external scripts and 4 inline scripts.
- **git diff --check passed**, with an existing CRLF normalization warning for .gitignore.
- No configured root lint/typecheck scripts are available.
- **Untested:** actual production dataset/login, live financial reconciliation and concurrent database sessions.

Earlier browser attempts failed because the server was stopped, then passed after restart. An initial syntax command treated an ES module as a classic script; corrected Node checks passed. These were harness/environment failures. The installed Chromium binary was selected explicitly because the package's preferred version was unavailable.

Reproduce from the project directory:

```powershell
node --test tests/stability.test.cjs tests/postgres.test.cjs
# Keep npm.cmd run dev running in another terminal.
$env:KOSH_TEST_BROWSER='C:\Users\tanvi\AppData\Local\ms-playwright\chromium_headless_shell-1228\chrome-headless-shell-win64\chrome-headless-shell.exe'
node --test tests/startup-browser.test.cjs
npm.cmd run build
# With npm.cmd run frontend running separately:
$env:KOSH_TEST_URL='http://localhost:3000'
node --test --test-name-pattern='anonymous startup' tests/startup-browser.test.cjs
```

PGlite is test-only in tests/package.json; reinstall with npm.cmd ci --prefix tests if needed. Browser tests use the existing Playwright installation in qa_output/node_modules. Other machines need that dependency and a compatible browser/path.

The SQL fixture rolls back its synthetic records. The harness creates only an in-memory database; see the [PGlite API](https://pglite.dev/docs/api). PostgreSQL documents that [DROP EXPRESSION preserves stored column data](https://www.postgresql.org/docs/17/sql-altertable.html); the test also verifies preservation directly.

## Remaining production checks and limits

1. **Do not run SQL 65 or 66 alone, or blindly run every SQL file.** Migrations 64-68 are locally tested; actual server version, installed definitions and migration history remain unknown. View security requires PostgreSQL 15 or later. Review installed state and prepare the applicable forward migration before production execution. Editing local SQL does not update the database.
2. Later-numbered files include old compatibility/maintenance scripts. Reapplying 95 after the current schema removes loan source support; 94-98 overlap fixes already incorporated into the fresh schema. The harness does not blindly reapply them.
3. PGlite uses one connection. Simultaneous posting/payment/edit/reversal, locking and idempotency races need multi-session PostgreSQL staging tests.
4. Production records were not reconciled or rewritten. Orphan allocations, incorrect old offsets or return values require a read-only discrepancy report before data repair. Dated reports retain the existing posted/reversed model rather than reconstructing every prior revision.
5. Synthetic startup checks do not prove the user's real login, Supabase configuration or every stalled authentication/network request works. Reproduced startup causes were repaired; the actual dataset has not been verified.
6. Historical mixed payments and advances lack a unique inferred account and retain unscoped compatibility behavior on edit. Distinct party IDs sharing phone/name, every multi-line return edit combination, full backup/restore and every offline-report path are not exhaustively verified.
7. Frontend account-scope payloads require migration 68 for backend enforcement. Local frontend changes alone do not activate SQL repairs. Localhost can still use its configured remote database; test mutations here used isolated fixtures only.

## Every file changed in this repair phase

| File | Reason |
|---|---|
| frontend/app.js | Single startup load and safe slow-load status. |
| frontend/index.html | Startup status, cutoff caching, grouping, purchase reconciliation, exact return calculations, deletion wording and loan scope. |
| frontend/data/server-totals.js | Preserve dated snapshots and discard stale responses. |
| frontend/data/load-shop.js | Whole-payment metadata/scope, source line order and exact return amounts. |
| frontend/data/write-shop.js | Correct return parent, exact edit/refund amount and payment scope. |
| frontend/modules/credit-page.js | Return-only credits and settlement classification. |
| frontend/modules/payments.js | Consistent bill dialog, whole-document editing and account scope. |
| frontend/modules/invoice.js | Three-decimal returned/remaining quantities. |
| db/postgres/64_return_bill_offsets.sql | Consistent settlement/balances/dated dues, allocation checks, RLS/helper access; remove automatic historical settlement. |
| db/postgres/65_return_cancel_guards.sql | Reversal guards and view security; remove automatic historical deletion. |
| db/postgres/66_return_posting_guards.sql | Exact-amount schema/trigger and original-invoice pricing; restore posting safeguards. |
| db/postgres/67_backend_identity_guard.sql | Correct caller identity through SECURITY DEFINER. |
| db/postgres/68_payment_account_scope.sql | Optional customer/supplier/loan allocation scope. |
| tests/stability.test.cjs | 17 source-function regression tests. |
| tests/startup-browser.test.cjs | Isolated browser startup checks. |
| tests/postgres-return-regression.sql | Financial/stock/edit/reversal fixtures with rollback. |
| tests/postgres.test.cjs | In-memory migration, row-preservation, permissions and workflow harness. |
| tests/package.json | Test-only PostgreSQL engine dependency. |
| tests/package-lock.json | Reproducible dependency lock. |
| docs/stability-audit-2026-10-25.md | Audit, repair rationale, evidence and handoff. |

The build regenerated ignored local outputs: frontend/dist/index.html, service-worker.js, app.js, config.js; calc/financial.js; data/{auth,load-shop,server-totals,supabase-api,write-shop}.js; modules/{adjustments,backup,cashbook,credit-page,entry-cart,inventory,invoice,payments,reliability,reports,statement}.js; ui/{dashboard,tx-render}.js. It copied the manifest and six icons. This is not deployment.

Pre-existing changes in .gitignore, .vscode, qa_output, frontend/data/auth.js, frontend/data/supabase-api.js, frontend/modules/reports.js and frontend/ui/tx-render.js were preserved. Some files repaired here also contained earlier changes; this list describes this phase, not authorship of every working-tree difference.

## What the user should do now

Keep npm.cmd run dev running and open or refresh http://localhost:3100 for the local loading check. No SQL execution is needed merely to launch the frontend. Do not test financial writes against production to validate these drafts. Database repairs remain pending installed-state review, staging verification and explicit production authorization. Nothing was deployed or applied to the production database.
