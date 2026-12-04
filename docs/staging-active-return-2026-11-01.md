# Active return UI guards — in progress

## Completed verification

After login, database inspection found earlier PUR-2026-000005 and PRT-2026-000002 both reversed; stock5/value50. Cleanup had completed, but original purchase guard output was unavailable. Repeated only the purchase fixture with durable progress log qa_output/active-return-guards.log to resolve the evidence gap.

New PUR-2026-000006 line15b15792-701b-44e1-bd4b-1394c67dc5cc; return line9086fe04-bd40-4f0b-b3bb-4920c4bb5cd2. Actual UI edit/cancel with active return both rejected;13 complete DB tables identical before/after failed attempts. UI reversal of return followed by original bill cancellation restored exact baseline qty5,value50,cash141,receivable29,payable70. Script completed exit0. Together with observed sale results below, both single-line active-return dependency cycles now have browser/database evidence. Normal reversed QA history retained; no active fixture remains. Live untouched.

Staging project pntsyrtjjpdfdswxbufb, QA shop c6ae3df7-8d34-4291-a28f-5caadebf81be only.

Observed passing script output: credit sale INV-2026-000004,line72632b3e-6b49-46e8-a289-c35b5e8cacd1; return linecb73788a-19e7-4c85-a29c-a106ba4ff3c3. Active-return edit and cancellation rejected,13 complete DB tables unchanged. Undo return then bill cancellation restored baseline qty5,value50,cash141,receivable29,payable70.

Purchase created: PUR-2026-000005,lineeab29aa5-09ea-4d1d-910e-830b2742a2bb. Return line810fe0a6-b53e-44d4-89ee-7150747d7d99 created. Last observed output stops there. Tool session and browser disappeared before final output could be recovered. Do not claim purchase guards/cleanup passed; inspect current persisted state after login and resume only missing steps. Do not rerun whole fixture creation blindly.

Script scripts/verify-staging-active-return-guards.cjs. Initial pre-save harness attempts hit a hidden checkbox/custom toggle and a party suggestion overlay; corrected by clicking the visible toggle label after blurring party input. No documents were posted in those attempts.

Restarted test server and visible browser as detached processes to avoid command-session lifecycle coupling. App auto-lock/password behavior unchanged. Fresh browser needs user login; no credentials captured.
