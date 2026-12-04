# Return comment restoration — 2026-10-31

## Follow-up verification
Migration79 and all five rollback suites passed on the actual Oct30 business backup in network-disabled PostgreSQL17; reconciliation preserved through64–79. This supersedes the pending Docker status below. RLS regression verifies admin has real summary rows while an unrelated authenticated shop member sees none; anon has no SELECT grant.

Chromium test `return-summary-browser.test.cjs` passed: sale and purchase original/net display rows plus invoice renderers, desktop1280/mobile390, 0.125 returned /0.875 remaining,12.50 returned /87.50 remaining, missing summary unavailable. All external traffic blocked; synthetic rows only.17 database/browser tests passed in that run. This is source-renderer coverage, not authenticated Supabase loading or installed staging migration79. Staging end-to-end and updated production build remain pending; nothing deployed.

Local candidate only. No live/staging SQL or frontend deployment. Release remains on hold.

- Added migration79 read-only security-invoker v_return_line_summary. It allocates header discount using the same cumulative currency rounding as post_return, sums posted returns only, and supplies original/returned/remaining base quantities and goods values. Freight, cash refunds and invoice due are distinct; negative historical residuals are not silently clamped away.
- Loader attaches shop-scoped summaries to original transaction lines; normal snapshots retain them for offline read-only display. Unavailable summary never invents remaining money.
- Transaction return comments and printed invoice use one formatter: returned quantity, return amount, remaining quantity, remaining goods value labelled “not bill due”. Fractional quantities are no longer truncated to two decimals in the transaction return note. Unit text is escaped.
- Local PostgreSQL/renderer/stability suite47passed: discount0.01/freight0.02 invoice gives eligible99.99, returned33.33 and remaining66.66; reversed return removed from summary; fractional0.125/0.875 and zero amounts display; wrong-line/null data yields unavailable instead of a made-up amount.
- The new read-only view is not installed in Supabase. Missing view gracefully leaves amounts unavailable. Must install and verify in staging before claiming UI completion. Actual browser layout/invoice check and cross-shop view verification still pending. Build/manifest from Oct30 remain stale.
- Backup rehearsal runner now includes79 and bill lifecycle test; that newly extended combination has not yet been run against actual-backup Docker (previous evidence through78 remains valid for its stated scope).
