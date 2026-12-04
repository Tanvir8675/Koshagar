# Failure cases on screen against the real staging database, 2026-12-04

QA shop `c6ae3df7…`, staging only. `scripts/verify-staging-failure-cases.cjs`. Every test sale is 1x10 cash (+10), and counts of posted sales prove "once, never twice". Baseline: stock 5/50, cash 141, receivable 29, payable 70, 1 posted sale.

- A. Save double-clicked: exactly 1 sale posted (cash 151), then cancelled back to baseline.
- B. Committed, reply lost (Playwright let the request reach the database, then dropped the reply). The app retried once in the background with the same idempotency key: 2 database calls, 1 sale. Box: "Save status not confirmed". After closing it, the app showed the red "No connection" read-only banner with entry fields disabled. After a reload it asked again ("An earlier save is not confirmed. Recover…") with "Recover saved request". Recover answered "The original action is confirmed completed"; still 1 sale, cash 151, pending marker cleared. Cancelled back to baseline.
- C. Lost before reaching the database (request aborted): same box, 0 sales. After reconnect and reload, Recover sent the original request: exactly 1 sale. Cancelled back to baseline.

This closes the item Codex left open: "Real Supabase committed-response-loss browser coverage remains unverified". Two tabs saving at once was verified by Codex on 2026-10-29 (Web Locks; intercepted requests) and is not repeated here.
