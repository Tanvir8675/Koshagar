# Reliability checkpoint — 2026-10-29

Continues browser-acceptance-results-2026-10-28.md. Changes are local; live deployment has not been performed.

## Additional staging browser evidence from the preceding session

Only synthetic shop c6ae3df7-8d34-4291-a28f-5caadebf81be was mutated.

- Lost payment response: one immediate retry used the identical idempotency key; two requests produced one payment.
- Payment edit from 10 to 5 succeeded. Edit from 5 to 31 was rejected as overpayment, retaining the original 5. Reversal of that payment succeeded.
- Double-clicking Save during a delayed request produced one payment POST.
- After a confirmed payment save, deliberately failing subsequent reads closed the form, blocked further writes and warned against entering the payment again. Reconnection showed the saved payment.
- Final observed fixture totals: customer due 20, supplier due 50, stock quantity 4, stock value 40, cash 30, revenue 80, profit 40.

## Local fixes and regression checks

- Confirmed saves are distinguished from refresh failures, preventing misleading save-failed feedback and repeat entry.
- Only explicitly allowlisted idempotent posting RPCs get one identical immediate network retry. Unknown keyed write outcomes block the current UI. No offline entry queue was added.
- Overpayment previews now state that the amount exceeds the outstanding balance.
- Weekly/monthly transaction lists use the same selected-day cutoff as report totals.
- Custom ranges entered in reverse order now normalize consistently for both transaction lists and report totals. Added inclusive-boundary and outside-range regression assertions.
- After the final custom-range fix, 27 stability/write-reliability tests and 76 ERP acceptance checks passed. `git diff --check` passed.

## Outstanding verification

### October 29 resumed browser verification

The visible signed-in browser was found at `http://[::1]:9223`; `127.0.0.1:9223` belongs to a different, signed-out test browser. Reuse the IPv6 endpoint without relaunching or closing the user's browser. The local frontend remains `http://127.0.0.1:4174/`.

Verified project and switched to the dedicated QA shop before testing. Its baseline had changed since the preceding checkpoint: customer payments totaled 70, capital investment 100, cash 140, customer due 10, supplier due 50, stock 4/value 40. No assumption of the earlier baseline was used.

- UI cancellation of the sale was rejected because allocated payments exist; sale and return remained intact.
- UI cancellation of the purchase was rejected because stock had been consumed; purchase remained intact.
- UI reversal of the sale return succeeded: customer due 30, stock value 30, revenue 100/profit 50.
- UI reversal of the purchase return succeeded: supplier due 70, stock 5/value 50. Cash remained 140.
- Sale invoice after reversal: original total 100, paid at posting 0, later payments 70, return offset 0, due 30.
- Daily, weekly, monthly and yearly report UI checks: October 27 excluded the October 28 transaction and showed zero revenue; October 28 included it with revenue 100/profit 50.
- Custom range before the transaction showed no transactions. Reversed custom dates are rejected explicitly by the report UI with no totals shown; helper normalization does not override that UI validation.

These actual browser checks supersede the earlier unverified status for the specific cancellation/reversal and date-boundary scenarios above. Full combinatorial browser coverage and unknown-network-outcome recovery remain outstanding. Synthetic returns are now reversed in staging; original business records and live production remain untouched.

Both network attempts failing leaves an unknown outcome requiring history verification; durable recovery across reloads remains a review item. Unkeyed reversal transport failures also need outcome-recovery review. Broader combinations of permissions, concurrent edits and report filters are not covered by the specific browser checks above.

The SQL smoke, backup roundtrip and concurrency evidence is separate from browser coverage. These checks do not establish that every edge case passes or justify a 100% reliability claim. Deferred return notes, invoice-ID search and return navigation remain deferred.
