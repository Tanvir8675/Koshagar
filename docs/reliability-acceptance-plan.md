# ERP reliability acceptance requirements

User requirement, 2026-10-29: the frontend must not be the accounting authority. Normal operations and edge cases must reconcile to independently calculated expected amounts down to the paisa. This is an acceptance target, not a guarantee that all cases have passed.

## Remaining work

- Inventory frontend financial calculations. Keep previews clearly provisional; use database-confirmed totals for final balances and reports. Never authorize writes from cached or provisional balances.
- Prepare independently worked examples for purchase, sale, discount, freight, partial payment, returns, refund, credit settlement, edit and reversal. Compare line amounts, bill totals, allocations, cash, stock cost, COGS and profit at each step.
- Include fractional quantities, cumulative rounding, final-unit depletion, multiple partial returns, zero/full settlement, forbidden overpayment and insufficient stock/cash.
- Check double submits, concurrent tabs, permissions, closed periods, session expiry and interrupted requests. Resolve unknown write outcomes without duplicate entry, including after reload.
- Verify rollback leaves all connected records unchanged when a write fails; reconcile successful writes and export/restore results.
- Record database, browser and independent accounting evidence separately. A passing test covers its stated scenario only.
- Fresh live backup, reviewed deployment and before/after reconciliation remain deployment steps; no live deployment is implied by local or staging passes.

## Result-message behavior implemented locally

Persistent centered result box with an OK button replaces disappearing toast messages. A database-confirmed command can show success. Confirmed save followed by failed refresh has a distinct warning; an unknown outcome is not presented as success. Errors remain visible for acknowledgement. Preview/local notices do not receive a database-confirmed success heading.

Validation: 28 stability/write tests and 76 ERP acceptance checks passed. Staging UI payment of 1 succeeded and the result box persisted; customer due changed from 30 to 29, paid amount from 70 to 71. This is synthetic QA data only. Mobile layout verification is included in the implementation task.

## Network outcome hardening — October 29

- Unkeyed financial reversals now report unknown outcomes on transport failure, without automatic replay.
- Financial gateway responses (408/502/503/504), malformed/empty successful responses and rejection after a previously unanswered retry do not imply definite failure or success.
- Ordinary database validation rejection still reports its actual error. Read-only scalar RPC responses remain supported.
- 29 stability/write tests plus 76 ERP acceptance checks passed; diff whitespace check passed.
- Browser interception returned a synthetic 502 for a reversal without forwarding it to the database. Exactly one request occurred; a persistent unknown-status box appeared and further writes were blocked. Interception was removed, connection restored and the original sale verified present.
- Durable recovery after reload remains unfinished. Current unknown-outcome protection blocks the current session; reload alone is not proof that an earlier request failed. Do not present this as complete recovery.

## Durable posting recovery implementation

Implemented for the explicit idempotent posting allowlist (including sale, purchase, return and payment). Before sending, the app persists the original request scoped by project, signed-in user and shop. Storage failure prevents sending. Web Locks serialize the marker/request across same-origin tabs. Reload finds the pending request and blocks new financial commands. The explicit Recover saved request button reuses the original body and idempotency key; it does not invent a replacement entry. Recovery may complete an original request that never reached the server. No background/offline queue sends transactions automatically.

Confirmed recovery clears the marker and reloads the UI to clear stale entry forms. A rejected/unknown recovery retains the marker because it cannot disprove an earlier commit. This deliberately requires investigation if the original request can no longer succeed (for example a subsequently closed period). Clearing browser site data removes local recovery information; cross-device recovery is not implemented.

Validation: 31 stability/write tests passed, including persistence across an API reload, exact-body/key recovery, blocked new entry, storage failure and definitive rejection. Browser simulation dropped two payment requests, reloaded the app, recovered the exact original body and verified the success/reload flow. ALL payment POSTs in that simulation were intercepted; database payments remained 71. This is not a real committed-transaction recovery test.

Automatic approval review rejected the proposed real staging synthetic-payment recovery test as a consequential financial transaction. It was not executed. Database-backed end-to-end recovery verification remains pending. Unkeyed edit/reversal durable recovery is also still pending; the existing unknown-outcome protection for those operations covers the current session only.

## Edit and reversal recovery follow-up

The earlier pending implementation status is superseded for keyed `edit_document` and supported `reverse_document` calls. They now persist the original request before sending. Edit recovery reuses the original key and document ID; migration 30 checks that key before reversal, and migration 69 authorizes/locks the wrapper. No automatic transport retry was added for edits.

Reversal recovery performs only a shop-scoped, RLS-protected GET of the original document. It clears the marker only when the exact document is confirmed reversed. Posted, missing, inaccessible or mismatched records keep the marker and do not trigger a new reversal. An unresolved posted reversal still requires investigation; absence of proof is not treated as safe permission to repeat it.

Tests: 10 write-reliability tests passed, including reversal read-only recovery and exact edit-body preservation. Disposable PostgreSQL suite: 9 passed. Its new behavioral test edited a payment from 40 to 30 twice using one key and verified one replacement, one edit link, net cash 30 and customer due 70 against a sale of 100. This test ran only in memory, without staging/live credentials. Real staging network-recovery verification remains pending.

## Report authority checkpoint

Sales and Ledger report rendering now requires complete finite database cash/profit/position fields. While missing, it clears previously displayed figures and offers Retry database totals instead of local estimated balances. Retry invalidates only that period's financial caches; unrelated stock/bill caches remain intact. Customer receivable headline amounts now use the database's customer_receivable field, rather than frontend party netting or a receivable total that also included supplier credits.

Validation: 25 stability tests passed, including rejection of absent/incomplete report results and clearing stale balances. Actual staging browser test intercepted the profit_summary read, verified that report totals were withheld, then removed interception and verified Retry displayed database totals again. No database writes were made.

This is not completion of the frontend authority audit: Purchase report totals, dashboard fallback, product/category aggregation and some derived presentation figures remain to review. They must not be described as already fully database-authoritative.

## Dashboard and purchase headline totals follow-up

Dashboard rendering now requires verified database cash/profit/position values. Missing data clears old figures and offers an explicit retry. The supplier cash card reads database cash flows and is labelled Supplier Cash Out (Net), because payments against old bills are cash flow, not new purchases. Its supplier due is the database's total supplier payable.

Migration 75_purchase_report_summary.sql adds a read-only, membership-checked, RLS-respecting summary. Purchase headline cost, quantity, counts, cash flow and dated supplier due now require that response. Net Purchase Cost is recorded goods minus bill discount plus freight minus returns; cash flow and all supplier due are separate figures, not an invented cash-plus-due identity. Product/category/supplier breakdown aggregation still requires further authority review.

Local database case: an older credit bill of 100, a new three-unit bill of 100 with bill discount 0.01/freight 0.02, a supplier payment of 30 and one-unit return of 33.33. Expected and actual current-period cost 66.68, cash out 30.02, all supplier due 136.66 and net quantity 2. Prior-day cost/due remained 100. Cross-shop summary access was also tested as denied.

Migration 75 has NOT been applied to Supabase. Until applied in staging, the updated Purchase report intentionally withholds its headline figures instead of using frontend fallback. The existing staging browser was unavailable during this follow-up; no new browser pass is claimed. Do not deploy this frontend to live without its verified migration.

Update: the user subsequently reported migration 75 ran successfully in the staging SQL Editor. This supersedes the installation status above; authenticated browser/result verification is still pending. The previous ephemeral test browser had closed, so the next visible test session uses automation port 9225 to avoid the earlier duplicate-port confusion.

Authenticated staging check: purchase_report_summary returned HTTP 404 stating the function was absent from the API schema cache. The Purchase report correctly withheld unverified totals. User-reported SQL success has therefore not yet been independently verified as available to the app. staging-75-verify.sql checks function installation and requests schema-cache reload without changing business records.

## Migration 75 verified in staging

The user clarified that the initial migration 75 execution was accidentally on live, then reported applying it to staging. Migration 75 defines a read-only reporting function and grants; it does not rewrite historical business records. No live rollback was attempted. Live installation is user-reported, not independently inspected.

Authenticated staging API and browser verification subsequently passed for QA shop c6ae3df7-8d34-4291-a28f-5caadebf81be: October 28 net purchase cost 100, net cash out 30, supplier due 70, quantity 10 and one purchase line. October 27 cost was zero. October 29 cost/cash out were zero while prior supplier due remained 70. Dashboard displayed database supplier due 70 and zero current-day supplier cash out. Pre-install failed-result caches were refreshed using Retry.

Intercepting the purchase-summary read withheld estimates and cleared the report; removing interception and Retry restored verified values. The browser was left on the October 28 purchase report. All verification in this subsection was read-only; no transactions were posted or reversed.

2026-10-29: Added migration 76 read-only purchase product/category/supplier breakdown. UI uses database breakdown or an unavailable/retry state; sale/dashboard requires server product totals. Local PostgreSQL + stability suite: 37 passing, including exact 66.68 breakdown reconciliation after discount/freight/return. Staging 76 application and browser verification still pending. No live migration performed. Zero-value purchase freight inventory costing remains an edge case to investigate separately.

2026-10-29 user requirement correction: offline LAST-SYNCED READ-ONLY browsing is intentional and must remain available. Restored cached dashboard/sale/purchase/ledger viewing, retaining red timestamp banner and online-only write guards. Entry fields now disabled during cached mode while search/report filters remain usable, restored on reconnect. 39 local regression/write-safety tests passed. Browser replay attempted but CDP 9225 was unavailable; real-browser offline verification remains pending. User reports migration 76 succeeded.

User instruction (2026-10-29): Before changing any intentionally designed functionality, explain the proposed behavior change and obtain the user's agreement. Preserve last-synced offline read-only browsing with timestamp banner, disabled entry controls, working search/filters, and online-only writes. Do not treat the database-authority requirement as permission to remove offline viewing.

Browser evidence 2026-10-29 (authenticated staging, port 9225): offline-view-regression.cjs passed with actual browser network disabled. Last-synced dashboard, Sales/Ledger/Purchase reports rendered without unavailable/NaN/undefined; cached products preserved, stock search and report date filter usable; entry inputs disabled. Reconnection removed banner and restored controls. Zero unexpected financial write requests observed. verify-76-readonly.cjs confirmed authenticated migration 76 RPC: 2026-10-28 QA purchase cost 100, product/category/supplier breakdown sums all 100. No business mutations. This covers the selected QA snapshot and report date, not every offline scenario or all accounting edge cases.

2026-10-29 additional read-only staging verification: staging-report-matrix.cjs checked QA shop and restored business-shop copy over 5 ranges each (Oct27, Oct28, Oct29, Oct1-29, Jan1-Oct29). All 80 comparisons passed: purchase product/category/supplier amounts and quantities, sale product revenue vs profit summary net revenue, cash movement including opening resets, closing equation, and purchase cash buckets. Initial naive cash-in-minus-out assertion differed for business-copy YTD; independent opening_cash and cash_ledger reads reconciled the documented opening-anchor reset behavior. No application behavior or database data was changed. Browser UI daily/weekly/monthly/yearly Purchase report headline cost/due matched RPC values and breakdowns loaded. These checks establish internal agreement for the selected ranges, not independent correctness of every historical source entry. Permission/concurrency, real committed-response-loss recovery, zero-priced purchase freight edge case, and live rollout remain outstanding.

2026-10-29: Reproduced zero-priced purchase freight bug locally (10 paid freight, stock value 0). User explicitly approved quantity-proportional freight allocation across zero-priced invoice lines. Added forward migration 77_zero_value_freight.sql: future lot cost initialization and report shares use cumulative base-quantity rounding; existing lots/documents are not rewritten. Local database tests: 13 passed, including freight 3.33/6.67, stock/COGS/reversal, viewer read vs write denial, private-function/anon execution restrictions. Staging migration 77 and staging-zero-price-freight-test.sql remain pending. Concurrency test updated to include migration 77; no live changes.

2026-10-29 browser multiple-tab transport verification: browser-two-tab-recovery.cjs passed using a same-session popup and a shared localStorage probe. Earlier CDP-created page had isolated storage and was rejected as an invalid same-session setup; its simulation marker was resolved only through intercepted mock recovery. Final test: real browser Web Locks held the second tab while the first request was active; first request's two failed attempts used identical bodies; unresolved outcome prevented second tab from sending; reload preserved pending request; explicit recovery used identical original body and cleared the marker across both tabs. All payment POSTs in the valid test were intercepted, and before/after real payment rows matched exactly. No application behavior changed. This tests browser transport/locking/reload behavior, NOT a real Supabase committed-payment lost-response recovery. That separate end-to-end case remains pending, along with release preparation.

2026-10-29 real local commit/lost-reply integration PASSED: tests/concurrency-docker.cjs loaded through migration 77 in a network-disabled disposable PostgreSQL 17 container. Actual frontend/data/supabase-api.js used a fetch adapter executing record_payment in PostgreSQL; both initial and immediate retry replies were discarded AFTER commit was visible in a separate SQL session. Recreating the client with persisted pending storage and recovering sent the identical body/key; exactly one payment and one idempotency row existed, cash rose by 10 and receivable fell by 10. Existing concurrent overpayment, same-key retry, final-stock and backup-roundtrip checks also passed. This is a real local database integration test, not Supabase/PostgREST/browser E2E. No live or staging records changed.
