# Wrong-order action feedback — 2026-10-31

Local changes only; no live or staging deployment.

- Added clear instructions for active return, return settlement and consumed opening/adjustment stock errors; payment dependency messages direct the user to payment history.
- runEngineCommand shows “Action blocked. Resolve the linked entries first.” for seven named dependency rejections, using the existing persistent result dialog. Other save failures and unknown-outcome handling remain separate.
- Behavioral tests cover actual API error translation through the command handler: one request only, no success result, definitive rejection clears its own pending marker, error remains actionable. Stability + write reliability: 40 passed.
- Prior database lifecycle tests establish rollback/dependency behavior for selected cases. These new UI tests mock the API; they are not an authenticated browser-to-Supabase lifecycle pass.
- The Oct30 frontend/dist build and its manifest are now STALE relative to source. Do not deploy that artifact as containing these changes. Build and browser verification must be repeated after source changes are finalized.
- Release remains on hold. Missing frontend scenarios, deferred return comments/search/navigation and policy review of party-less loan RPC remain outstanding.

## Browser evidence
`tests/dependency-feedback-browser.test.cjs` passed in Chromium against readable source. Seven dependency codes at desktop1280/mobile390 widths (14 cases): actual KoshApi error translation through runEngineCommand into native dialog; exactly one synthetic intercepted POST per action; error kind/actionable undo text; no recovery button for definitive rejection; dialog fits viewport; stays visible beyond5.5seconds; OK dismisses; pending marker cleared; zero page errors. All nonlocal network blocked except test.invalid RPC fulfilled locally, service workers blocked, fresh browser context, auth guard stubbed only to reach the tested command handler. No real login, business transaction, Supabase call, or live deployment. This validates feedback behavior, not actual signed-in workflow or database rollback.
