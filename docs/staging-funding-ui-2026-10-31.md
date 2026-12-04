# Staging funding UI checkpoint

## Final result — 2026-11-01

After user completed password and Undo confirmation, authenticated database verification PASSED: loan45be3a28-10c9-44b7-bbfe-f2ec2883320a reversed, loan due0, cash141, stock value50, customer due29, supplier due70, repaymentf3776a4b-42d2-42c4-9b47-6deb68190d9b reversed. Actual Loan tab showed no loan records. This completes the described purchase-funded loan -> partial repayment -> repayment reversal -> purchase cancellation -> loan reversal UI cycle. Normal reversed QA audit history remains; original business records and live project untouched.

The final undo success text still called the loan an investment. Local candidate now selects Loan entry undone for capitalSource loan; investment message unchanged. This last text-only adjustment has not yet been exercised by another committed loan reversal. Earlier pending entries below are chronological checkpoints superseded by these final results, not additional outstanding cleanup.

QA shop c6ae3df7-8d34-4291-a28f-5caadebf81be only; staging project pntsyrtjjpdfdswxbufb. Live untouched.

Actual dashboard Invest Save created capital movement7f83b489-0283-41c4-bab1-bb1c773d4cfb for50.01 on2026-10-31. Database row posted once; success dialog appeared. Dashboard opening remained141, Investment In50.01, expected cash191.01. Customer due29 and supplier due70 unchanged.

Clicked its existing Undo button. Intended password/reason security dialog appeared. Reason populated with QA investment lifecycle reversal; user completed the security/confirmation flow. No password captured and no bypass.

Follow-up verification PASSED: capital movement status reversed; signed cash ledger total141; stock value50; customer due29. Dashboard opening141, investment/funding in0, cash in hand141 and supplier due70. Persistent success dialog said Investment entry undone. Test entry remains as reversed audit history; no active test investment remains. This completes the tested investment posting/undo cycle, not all funding edge cases.

Visible browser CDP http://[::1]:9225. Keep it open. Loan UI lifecycle still pending.

## Loan frontend cycle in progress

2026-11-01 follow-up: browser session was closed, so final loan reversal remains unverified. Candidate frontend now labels loan-tab payment button/modal/due/validation/success as loan rather than supplier, and restores supplier labels when opening an ordinary supplier payment. Allocation code and password workflow unchanged. Stability/write-reliability40tests passed; authenticated browser recheck pending. No live deployment.

After user login on2026-11-01, actual DB confirmed loan STILL POSTED, due200.02,cash341.02,stock50. Actual browser loan button/modal showed Pay Loan, Loan Amount, Loan Due; opening an ordinary supplier payment afterward restored Pay Supplier, Total Purchase Amount, Supplier Due. Both forms cancelled without posting. Opened Oct31 report loan Undo security dialog; requested user complete password Continue AND subsequent Undo confirmation. Final reversal still pending at this checkpoint.

Actual purchase funding UI rejected a missing loan due date. After entering2026-11-30, loan200.02 and fully-paid purchase300 posted. Loan45be3a28-10c9-44b7-bbfe-f2ec2883320a; bill9eacdf2f-8d85-4ba5-9035-8e3aa7082965; purchase line f48915dc-9555-4470-95f1-d556b8e9b5bd, PUR-2026-000002. Cash141+200.02-300=41.02.

Loan-tab repayment30.01 posted as payment f3776a4b-42d2-42c4-9b47-6deb68190d9b (UI allocation/history ID729fc15d-db1a-4d73-bbab-992306823eec). DB loan due170.01 and cash11.01 confirmed. UI defect found: loan-tab button/modal/success incorrectly say Supplier/Total Purchase Amount; allocation itself reduced the loan bill correctly. Label fix pending; no policy change needed.

Repayment removed using its history trash button and confirmation: reversed. Purchase cancelled from report row and confirmation: success. Verified DB loan due200.02, cash341.02, stock value50, repayment reversed. Loan itself STILL POSTED. Loan Undo password dialog opened with reason QA loan lifecycle reversal; user input required. After final undo expect cash141, stock50, no remaining loan due. Do not claim lifecycle complete before that check.
