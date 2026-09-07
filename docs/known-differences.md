# Where the new books differ from the old app, and why

POWER HOUSE (shop `33609dce-fc4d-4030-9bf6-5d1e3defc6a8`) was carried over from
the old Firestore app on 5 September 2026 and reconciled against it on
7 September 2026.

Both sides were compared by **running each app's own code over its own data** —
the old app at commit `c385eb9` (the build deployed at myshop-d52c3.web.app)
over its live Firestore document, and the current source over Supabase. Every
figure on the dashboard, stock, credit and report screens was compared, for each
of the six months and for the year.

Everything below is a difference that survives, on purpose or because fixing it
would cost more than it is worth. **Nothing here is unexplained.** If a figure
ever looks wrong, check this list before assuming the new books are at fault.

---

## 1. Roni — 392.00 the old app still shows as owed

**The old app is wrong, and it contradicts itself.**

Bill `1200000172` (1 August 2026, shown in the app as `INV-SEL-2026-000445`):

```
Torch SD 2690          25 × 165 = 4,125.00
মিনি টর্চ লাইট 8670    12 ×  68 =   816.00
Torch (mom) 676        10 ×  98 =   980.00
                                 ──────────
goods                              5,921.00     ← the bill header says this too
cash at the counter                  400.00
so the credit was                  5,521.00
```

But the old app's **credit record** for the same bill says `total = 5,529.00`,
which is 5,921.00 − 392.00. Working from that, it thought only 5,129.00 was
owed, so when the shopkeeper entered a payment of 5,521.00 it cut the payment
down and wrote the reason into the payment's own note:

```
Import adjusted overpayment from ৳5,521 to ৳5,129
```

Someone later added a separate 392.00 payment to make up the gap, and that was
later deleted. The old app therefore still shows 392.00 outstanding on a bill
its own lines say is settled.

The new books hold the full 5,521.00 and the bill is settled. **No outside
evidence is needed to decide this** — the old app's bill and its credit record
disagree with each other by exactly 392.00.

*Effect: customer due is 392.00 lower here than in the old app, and cash 392.00
higher.*

---

## 2. Another clipped payment — 128.64

Same mechanism, different customer: the old app settled a return by shrinking
the bill it came from, which made an already-full payment look like an
overpayment, so it cut the payment to fit. The money had been handed over.

The import restores such payments, but only as far as the bill has room — see
the long note in `tools/import-to-supabase.mjs`.

*Effect: cash is 128.64 higher than the old app shows.*

---

## 3. The 19 July return that lives inside the 9 July bill

Bill `1200000133` (monir uncle, 9 July, `INV-2026-000355`). Five items were
returned on 19 July, 1,598.51 in all, with no cash refunded. The old app settled
such returns by shrinking the original bill, and the import copied that:

```
original bill        6,262.59
returned 19 July   − 1,598.51
                   ──────────
bill as imported     4,664.08     ← what the app shows, and what the customer kept
less cash             2,950.00
still owed            1,714.08
```

**Every figure is right.** monir uncle's due is 183.49 in both apps, and the
printed invoice matches the goods the customer actually kept.

**What is missing:** the return does not appear as its own document, so the July
return report reads 321.24 instead of 1,919.75, and the year 4,273.24 instead of
5,871.75. Asking "what did monir uncle bring back, and when" will not find it.

This is **the only document in 993 with this shape**. Correcting it would mean
unwinding a settled bill and a real customer payment of 1,710.59 —
`edit_document()` refuses it for that reason, and the refusal is right. Left as
it is, deliberately.

`tools/import-to-supabase.mjs` no longer folds returns, so no future import can
repeat this.

---

## 4. Dates: 77 transactions sit one day earlier than the Dhaka calendar

Entries made between midnight and 6 a.m. Dhaka time carry the previous day's
date, because the timestamp's UTC date is what was stored. The old app's daily
and yearly reports did the same, so the two agree — but a paper book that puts
those entries on the following day will not match, day by day.

The old app's **monthly** report was the odd one out: it grouped by local month
while everything else grouped by the stored date, so 13 transactions worth
80,185.00 of cash landed in a different month there than in its own daily view
(March→April 16,595.00, April→May 63,590.00). The new books use one stored
`business_date` everywhere and cannot disagree with themselves.

---

## 5. Deliberate improvements

| Change | Effect |
|---|---|
| A loan is not supplier due (`59_loan_is_not_supplier_due.sql`) | Abbu's 20,061.00 has its own line; the old app counted loans nowhere |
| FIFO costing | Profit differs from the old app by ~58.00 over the year; FIFO is auditable lot by lot, the old per-unit cost was not |
| Stock adjustment valued at FIFO cost | 1 August damage: 10.00, not the 19.00 typed in |
| Stock value at FIFO, not average | ~1.00 difference |
| Dues counted on the side that raised the bill (`62_due_totals_by_side.sql`) | Report, dashboard and credit page now show the same figures |
| Parties instead of typed names | 70 suppliers, not 85 — `Bangladesh Electronic` / `Electric` / `electronics` are one supplier |
| Old bill numbers restored (`60_old_bill_numbers_restored.sql`) | A customer's slip saying `INV-1200000133` finds the bill |
| Bill discounts restored to the lines (`tools/restore-bill-discounts.mjs`) | Invoices show List → Discount → Payable again; 694.76 of distributor discount is back on the purchase report |

---

## 6. Rounding

Two paisa on purchase cash, one paisa on payment allocation. `numeric(18,4)`
truncation on one purchase line (`1200000156`, 3,160.68 against the old app's
3,160.69).

---

## Reconciled totals, 7 September 2026

|  | old app | new books |
|---|---:|---:|
| cash in hand | 11,016.26 | 11,536.92 |
| customer due | 34,622.10 | 34,230.10 |
| supplier due | 16,559.80 | 16,559.80 |
| loan due | not counted | 20,061.00 |
| stock value | 378,164.65 | 378,165.64 |

The cash and customer-due gaps are items 1 and 2 above — both of them the old
app's arithmetic, not the new books'.

Matching **stock quantities: all 358 products. Cash ledger: every category, every
month. Per-product sales and purchases: all 256 and all 354. Sale categories: all
19. Stock alerts: 114 low, 74 out.**
