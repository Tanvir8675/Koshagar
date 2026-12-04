# Authenticated staging database-outage verification

Passed `node scripts/verify-staging-readonly.cjs` on 2026-10-31 against staging project pntsyrtjjpdfdswxbufb, synthetic QA shop c6ae3df7-8d34-4291-a28f-5caadebf81be.

The actual browser reloaded the local candidate frontend while staging Supabase requests were deliberately aborted. Application JavaScript and local assets stayed reachable. No application state flag or accounting data was injected.

- Cached stock row retained its displayed unit price10, quantity5 and value50.
- Red read-only banner included the last snapshot date, rather than an unspecified earlier session.
- Purchase/sale quantity and price fields were disabled; stock, credit and report filters remained usable.
- Supplier credit and purchase-report invoice search remained readable from the cached snapshot.
- Restoring the connection and clicking Try again removed the banner and enabled entry fields.
- Payment rows before/after matched. No financial posting request was attempted; the test also intercepts and blocks posting endpoints defensively.

Test harness initially compared innerText with textContent whitespace, then omitted dismissal of the reconnect information dialog. Both harness issues were corrected; application behavior was not changed. Final complete run passed.

Scope: database/API outage with reachable frontend, not cold-start loading of all assets without internet, all cached report dates, or an uncertain committed write. Existing intentional read-only behavior is preserved. No live deployment.

Next prerequisite: apply reviewed migrations78 (loan reversal audit type) and79 (read-only return line summary) to staging only, then exercise their actual frontend workflows. They have already passed local database/backup tests but remain unverified as installed staging definitions.
