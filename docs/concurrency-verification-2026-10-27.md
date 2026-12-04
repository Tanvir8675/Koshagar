# Isolated PostgreSQL concurrency verification

Executed `node tests/concurrency-docker.cjs` successfully on 2026-10-27 using the cached Supabase PostgreSQL 17.11 image. The disposable container had no network or host data mounts and was removed afterward. Only synthetic records were used; live and staging were not changed.

Loaded repository migrations 01–74. Each scenario used independent psql sessions. A separate transaction held the shop financial lock; both contenders were observed waiting on the advisory lock before release.

- Two payments of 60 against 100 outstanding: one succeeded, one raised OVERPAYMENT.
- Two retries with the same key for the remaining 40: both returned the same result and only one additional payment existed.
- Two sales requesting the final five stock units: one succeeded, one raised INSUFFICIENT_STOCK.
- Final stock reconciliation had no findings and no bill balance was negative.

Scope: these are direct PostgreSQL admin-session concurrency checks. The separate staging smoke test covers authenticated-role posting. Browser request races, concurrent sale/return or reversal combinations, and application backup roundtrip remain separate verification work. These results do not certify complete production readiness.
