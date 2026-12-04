# Browser acceptance checkpoint

Update: basic transaction flow, invoice settlement, reload and controlled failed-balance-request checks have now run. See `browser-acceptance-results-2026-10-28.md`; the earlier in-progress notes below describe the starting state, not the final result.

Staging project: `pntsyrtjjpdfdswxbufb`. Local app: `http://127.0.0.1:4174/`.

Dedicated test shop already created: `c6ae3df7-8d34-4291-a28f-5caadebf81be`, named `ERP Browser QA 2026-10-27`. Do not create a duplicate or use the restored business shop for synthetic transactions.

Confirmed UI: owner login, empty test dashboard, product creation (`QA Test Widget`, category `QA`). Purchase form was populated for 10 units at 10, supplier `QA Supplier`, synthetic phone `01700000001`. Purchase save was NOT confirmed. The partial-payment toggle remained unchecked at the last observation. Recheck server/UI records before submitting anything.

On 2026-10-28, the previous local server and browser had stopped. Restarted both. New temporary browser requires user login. No credentials or authentication state have been copied into repository files.

Remaining: purchase/save, sale, partial receipts, overpayment refusal, sale/purchase returns, supplier payment, reload and invoice comparisons. Expected final quantities/amounts are in `staging-browser-acceptance-2026-10-27-bn.md`. Browser end-to-end acceptance is still pending.
