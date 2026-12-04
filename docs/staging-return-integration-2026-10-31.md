# Staging return verification

User reported migrations78 and79 applied successfully to staging. No live deployment performed.

Authenticated actual API -> KoshLoad.loadInto -> returnSummaryLabel integration passed for31 returned source lines in the restored staging business shop:24sale/7purchase,16partial/15full. All returned/remaining quantities and amounts matched the database view. Active books unchanged. This is loader/formatter integration, not navigation/screenshot coverage of every row.

Actual QA browser operation: selected INV-SEL-2026-000001 through the sale-return picker, entered quantity1 with test reason, clicked Save Entry. Database stock5/value50 became6/value60; receivable29 became9; net cash stayed141. Then used the report return-row Delete button and confirmation to cancel it. Database returned to stock5/value50,receivable29,cash141. Normal reversed history is retained: return cd0c8c7e-9957-46bd-b444-0673b513653c, line e24e9256-1538-4628-b395-61b5b81f73aa, SRT-2026-000002. Only QA shop c6ae3df7-8d34-4291-a28f-5caadebf81be was written.

The harness initially read the old hidden success dialog attribute before cancellation finished and checked totals too early. Follow-up confirmed the new cancellation success message, reversed database status and restored balances. Harness now waits for visible cancellation-specific success. No duplicate return was posted to retry the test.

Visible browser listener uses http://[::1]:9225; an older inaccessible browser still occupies127.0.0.1:9225. Use STAGING_CDP_URL to select the logged-in visible session. Do not ask for another login merely because the older listener is unauthenticated.

Remaining: actual loan/investment UI lifecycle and additional bill edit/cancel combinations, return navigation and full displayed-note checks. Migration78 user success is not yet browser loan-reversal evidence.
