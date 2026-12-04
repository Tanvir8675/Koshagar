# Live preflight findings — 2026-10-30

Source: user-supplied live release_preflight captured 2026-10-30T08:16:30Z. Previous submission was explicitly confirmed staging; do not conflate them.

- Live record_payment/post_return and other function hashes match the earlier legacy inventory. record_payment has no validation/overpayment marker; financial write helpers/private wrappers are absent from the inventory.
- Exact-cost columns and restore context are absent; return_lines.line_total and stock_lot_consumption.amount remain generated. Purchase summary (75) exists; 76/77 reporting/lot functions are absent.
- Stock mismatch, invalid lot quantity, cross-shop cash account and invalid allocation-party/shop checks returned no findings. These do not test over-settlement correctness.
- The same three bills remain negative: -303.80, -456.00, -1740.20 (total -2500). The third was previously -740.20, so its balance is another 1000 lower. This suggests additional settlement on the affected bill but does not identify the payment without fresh allocation details.
- Original shop stock is now quantity 6519.5/value 399348.64; live has changed since staging backup. Do not deploy the old staging repair as a current live repair.
- Updated supabase-negative-bills-diagnostic.sql to include all related-party payments, their allocation targets and payment-linked net cash out. It remains read-only.

Next: obtain fresh diagnostic from live, confirm the reported payment identity, prepare a current-state repair and prevention plan with fresh backup. No live data/function mutations performed.
