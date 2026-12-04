# Release checkpoint — 2026-10-29

## Latest status — 2026-10-30
User confirmed live app Ajad outstanding 4309.80; focused incident is verified in DB and UI. Production build completed, and the obfuscated artifact passed both startup-browser tests (anonymous login, delayed single-load startup; zero page errors). External network blocked during these tests. Build manifest and deployment sequence saved in release-build-manifest-2026-10-30.json / release-next-steps-2026-10-30-bn.md. Nothing deployed in this step.

Local release rehearsal passed on the actual fresh business backup after the focused repair: all migrations 64–77 applied, reconciliation unchanged, transaction smoke test / backup roundtrip / zero-price freight rollback test all passed. Command: `node scripts/verify-business-backup-local.cjs <backup-directory> --release-rehearsal`. Disposable network-disabled PostgreSQL 17; no remote deployment. Auth functions/users were scaffolded, so this does not establish real authentication/browser/platform compatibility. Remaining gates include matching frontend build checks, live UI confirmation and controlled rollout.

The user applied the focused Ajad live allocation repair and prevention: target due 3387.80, unchanged supplier net payable 4309.80. Subsequent live reconciliation has all five finding arrays empty, including zero negative bill balances. Fresh backup 20261030-143115-56fcfae0 passed an isolated Docker business restore (35 public tables, row counts/FKs, preview rollback and local repair). This does not verify Supabase Auth/Storage recovery. Live app display confirmation and full migration/frontend rollout remain pending. Earlier entries below are chronological, not current deployment instructions.

## Preserved product behavior
- Offline last-synced read-only browsing with timestamp banner; entry disabled, search/report filters usable.
- Database posting remains authoritative; no offline write queue.
- Initial opening cash carries forward; subsequent funding is investment or loan.
- Partial payment supported; overpayment refused.
- Explain and obtain user agreement before altering intentional functionality.

## Evidence already obtained
- Staging migrations 64–76 reported applied; 75/76 read APIs verified.
- Migration 77 freight rule explicitly approved; user reported the corrected staging freight test passed with rollback.
- Staging historical allocation repair and reconciliation passed; this is not proof of live repair.
- Selected staging report matrix: 80 comparisons across 10 shop/date ranges passed, including documented opening-balance anchors.
- Browser offline/reconnect, search/filter and input-lock checks passed.
- Same-session multiple-tab lost-reply/recovery simulation passed without payment changes.
- Local permission, rounding, return, restore and concurrency coverage passed (see individual test logs).

## Remaining release gates
- Real local PostgreSQL commit/lost-reply integration PASSED: two lost replies, recovered identical key/body, one payment, cash +10, receivable -10. Supabase E2E remains separate below.
- A real Supabase committed-payment lost-response browser test remains unverified; local SQL and intercepted browser tests do not replace that evidence.
- Obtain current live read-only schema inventory and financial reconciliation. Live was not kept in sync with staging; only migration 75 was reported accidentally applied there.
- Review any remaining live historical repair against CURRENT records; do not reuse staging repair as a live deployment script.
- Fresh production backup and verified target/migration plan before any rollout.
- Deploy matching database definitions and frontend, then post-deployment checks before resuming writes.

Deferred UI work remains separate: expanded return notes, invoice-ID search and easier return navigation.

