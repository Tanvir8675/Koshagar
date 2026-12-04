# Staging browser acceptance — 2026-10-28

Actual headed Playwright browser, authenticated owner, staging project `pntsyrtjjpdfdswxbufb`. Dedicated synthetic shop `c6ae3df7-8d34-4291-a28f-5caadebf81be` (`ERP Browser QA 2026-10-27`). Shop creation used the existing application API; product and transaction entry used the UI. Original business-shop records were not used for mutations.

## Observed results

- Product created through Product Setup; initial stock and cash zero.
- Purchase 10 × 10 on credit: supplier due 100.
- Sale 5 × 20 on credit: customer due 100.
- Customer payment 40, followed by sale return 1 × 20: customer due 40.
- Payment attempt 41: inline overpayment rejection; history remained at 40.
- Supplier payment 30, purchase return 2 × 10: supplier due 50.
- Reloaded stock: 4 units, value 40. Dashboard cash: 10; revenue 80; profit 40.
- Sale invoice: original total 100, initial paid 0, later paid 40, return offset 20, due 40.
- Purchase invoice: original total 100, initial paid 0, later paid 30, return offset 20, due 50.

## Bugs found and corrected locally

1. Dashboard category/bill summary subtracted a sale return twice (60 instead of 80). Operational aggregation now receives original rows; returns are applied once, and category revenue includes allocated header discounts. Browser recheck showed category revenue 80/profit 40 and original bill 100/net 80.
2. Reload briefly showed pre-offset dues (customer 60, supplier 70). Loading now awaits the authoritative bill-balance query before enabling the books. A failed query falls back to read-only cached books.
3. Offline fallback lost verified return offsets. Snapshots now retain verified per-bill balances; read-only dues use those balances only for the matching cached shop. Controlled failure of the bill-balance request showed customer 40/supplier 50 with a read-only banner. Network interception was removed and online loading restored afterward.

Frontend regression suite: 23 passed, including raw-versus-net return aggregation, header discounts, asynchronous load readiness, and cached-versus-live balances.

## Scope and remaining work

This validates the basic browser purchase/sale/payment/return sequence, invoices, reload and failed balance requests. It does not certify all browser edit/reversal flows, browser double-submit races, or every report/date combination. SQL reversal/concurrency tests are separate evidence. The overpayment form also displayed a misleading “Fully Settled” preview alongside its rejection; no payment was saved. This display wording remains to be corrected with payment UI work.

Synthetic records remain in the named staging shop for inspection. No live migrations, live repair or production frontend deployment were performed. Deferred return-note, invoice search and report-navigation tasks remain in their own list.
