# Return note and loan state: staging verification, 2026-12-04

Staging `pntsyrtjjpdfdswxbufb`, QA shop `c6ae3df7-8d34-4291-a28f-5caadebf81be` only. Live is untouched.

## Loan cycle: closed
The database showed loan `45be3a28…` reversed, net loan cash 0, cash 141, payable 70 (the QA supplier bill only), receivable 29. The screen showed Credit → Loan "Total Loan Due ৳0 / No loans records", supplier due ৳70, customer due ৳29, and dashboard opening and cash in hand ৳141. Both sides agree. The user completed the final Undo on 2026-11-01.
Open: the reworded success text "Loan entry undone" has not been displayed yet, because no loan has been undone since that change. Check it on the next loan cycle.

## Return note (user request, 2026-10-27): passed on both sides
`scripts/verify-staging-return-note.cjs`, run twice, each time through the real UI. Sale 3x10, discount 1, fully paid (INV-SEL-2026-000011 on the first run); a sale return of 1 unit.
- Hand calculation: return amount round(29x1/3) = 9.67; remaining 2 units worth 19.33; cash +29 - 9.67.
- Database `v_return_line_summary`: returned 1 / 9.67, remaining 2 / 19.33. Cash 160.33 = 141 + 19.33.
- Report row and printed invoice both read: "Returned: 1 PCS · Return amount: ৳9.67 / Remaining: 2 PCS · Remaining goods value: ৳19.33 (not bill due)". The invoice also shows "Current bill due: ৳0".
- Undoing the return and then cancelling the sale restored stock 5/50, cash 141, receivable 29, payable 70 exactly.
- Screenshots: qa_output/return-note-invoice.png and qa_output/return-note-report.png.
