# Actual multiline sale UI verification

Staging pntsyrtjjpdfdswxbufb, QA shop c6ae3df7-8d34-4291-a28f-5caadebf81be only. Script verify-staging-multiline-sale.cjs completed exit0; durable progress log qa_output/multiline-sale.log.

Two lines of the same product:1 at20.01 and2 at20.02, header discount0.01. Actual UI cart posted INV-2026-000005; stock quantity2/value20,cash201.04,combined dues99. Edited first line to21.01: replacement INV-2026-000006 kept second line40.04 and header discount0.01; cash202.04,stock2/value20,dues99.

Selected one row's Delete and confirmed. Existing behavior cancels the entire source bill. Both lines reversed and DB restored exact baseline stock5/value50,cash141,combined dues99. Test history remains reversed; no active fixture. Live untouched.

UX finding: row Delete title and confirmation describe one line, but backend cancellation affects the entire bill. Test verifies current behavior, not that this UI communication is adequate. Must clarify whole-bill scope before release; do not silently implement line deletion or change accounting workflow. Distinct-product multiline, purchase freight edit and return amount combinations remain outside this test.
