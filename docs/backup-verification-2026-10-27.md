# Backup verification status

The extended acceptance run passed 76 checks. The PostgreSQL regression suite passed 8 tests, including the new staging backup script.

The same staging SQL also passed in isolated Docker PostgreSQL 17.11 through `node tests/concurrency-docker.cjs`, using authenticated-role calls. Both synthetic shops rolled back to the pre-test count. All three concurrency scenarios passed afterward, and the disposable container was removed. The test runner accounts for the default shop automatically created by the auth-user trigger.

New backup coverage checks every exported business table's non-ID values (regenerated IDs and lot sequence numbers are excluded), stock valuation, dues, return offsets, and posted/reversed payment history. Return reversal after restore exercises the restored relationships. A subsequent sale verifies that invoice numbering continues without collision.

Rejection checks cover a wrong stock-value checksum, inconsistent stock, a non-owner caller, a non-empty destination and missing return offsets. Failed restores preserve pre-existing destination rows and leave no restore privilege context.

## Staging step

In project `pntsyrtjjpdfdswxbufb`, run the entire `docs/staging-backup-roundtrip-test.sql` as the SQL Editor postgres role. Keep the final ROLLBACK. The script creates synthetic source and target shops and switches to the authenticated role for the export/restore calls. It does not copy the original shop's private data into another shop.

Expected result: `STAGING BACKUP ROUNDTRIP PASSED - fixtures will roll back`, stock quantity 165, stock value 55, customer due 105, supplier due 100.

User reported successful staging execution on 2026-10-27: `STAGING BACKUP ROUNDTRIP PASSED - fixtures will roll back`, stock quantity 165, stock value 55, customer due 105, supplier due 100. All reported values match the expected result. The supplied script ends with ROLLBACK; its test records are not intended to persist.

Live deployment remains a separate step. Full browser acceptance is still outstanding. Storage files, authentication configuration and external services are outside the application's shop JSON backup.
