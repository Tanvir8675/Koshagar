# Migration 83 and loan Undo on staging (2026-12-04)

- The user applied `db/postgres/83_new_loans_need_a_lender_party.sql` to staging and ran
  `docs/staging-loan-party-test.sql` (LOAN PARTY TEST PASSED).
- Screen test (`scripts/verify-staging-loan-party.cjs`, QA shop): a purchase of 20 x 10 = 200 with cash 141
  asked for funding, and a 59 loan from "QA Lender" was taken. The database recorded the loan WITH a lender
  party, cash 0 and payable 129 (the hand-worked figures). The purchase was cancelled through the screen
  (cash 200, payable 129).
- The user undid the loan (with the admin PIN) from the Report ledger. The database shows the loan bill
  `reversed`, and the books are back to baseline: stock 5 / 50, cash 141, receivable 29, payable 70, no open loans.
- Undo is now offered in three places: Dashboard (today's investment ledger), Report ledger loan cards
  (each "Borrowed" line), and Credit → Loan (each loan, "↩ Undo Loan"). The Credit button was render-checked
  with an in-memory loan only (nothing written) and calls the same `undoInvestmentTx` with the loan id.
- Second cycle, screen only (`scripts/verify-staging-loan-undo.cjs`): the loan was undone from the new
  Credit → Loan "↩ Undo Loan" button. The user typed the admin PIN and the script confirmed. The screen showed
  "Saved successfully ↩️ Loan entry undone", and the books returned to baseline (cash 141, payable 70, no open loans).
  A local test (tests/stability.test.cjs) also proves the text and that a loan is reversed as a loan.

User decisions: PAY-2026-000049's 0.01 on live stays as it is. Old party-less loans stay; only new loans need a party.
