# স্বাধীন হিসাব ও actual result — ২৬ অক্টোবর ২০২৬

Production data নয়। Expected ফল application calculator থেকে নেওয়া হয়নি। প্রত্যেক case-এর actual ফল JSON-এ সংরক্ষিত আছে।
Default initial state: stock ২০ unit @ ৳১০ = ৳২০০; opening cash ৳১০০০; customer/supplier due ০। Opening date ২৫ অক্টোবর, operation date ২৬ অক্টোবর।
একই shop-এর ধারাবাহিক case group: S01–S02, S03–S08, S09–S10, S11–S15, S16–S17, S18–S20, S22–S24, S26–S27, S31–S32, S33–S34। অন্য group নতুন fixture দিয়ে শুরু।
S09–S10 ও S28-এ opening stock ০। S11–S15-এ opening stock ০, cash ৳২০০০০। S30-এ opening stock ০, purchase ২৫ তারিখে। G02/G06/G07/G08/G09/G11-এ opening stock ০। UI cases-এর synthetic input JSON-এ আছে।
qty = বর্তমান stock; value = বর্তমান lot value; cash = default account balance; customer_due/supplier_due = পাওনা/দেনা; customer_refund/supplier_credit = বিপরীত দিকের return balance; revenue/cogs/profit = database summary। net_profit audit query-তে profit থেকে expense বিয়োগ; পুরো browser display নয়।
Expected monetary values পয়সা/টাকার independent literal arithmetic; comparison fixed-point। G08 advance policy এবং G11 account-report scope সিদ্ধান্তের সঙ্গে যুক্ত। FAIL মানে পরিমাপ করা mismatch; severity ও ব্যাখ্যা মূল Bangla report-এ।

ফল: 76 PASS; 0 mismatch; 0 harness ERROR।

## S01 — PASS

Full cash sale: 5×20=100, COGS 5×10=50

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 15 | 15 | 0 |
| value | 150 | 150 | 0 |
| cash | 1100 | 1100 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 100 | 100 | 0 |
| cogs | 50 | 50 | 0 |
| profit | 50 | 50 | 0 |
| net_profit | 50 | 50 | 0 |

## S02 — PASS

Paid sale then refund 2×20=40; stock +2, COGS -20

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 17 | 17 | 0 |
| value | 170 | 170 | 0 |
| cash | 1060 | 1060 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 60 | 60 | 0 |
| cogs | 30 | 30 | 0 |
| profit | 30 | 30 | 0 |
| net_profit | 30 | 30 | 0 |

## S03 — PASS

Credit sale 100; no cash receipt

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 15 | 15 | 0 |
| value | 150 | 150 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 100 | 100 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 100 | 100 | 0 |
| cogs | 50 | 50 | 0 |
| profit | 50 | 50 | 0 |
| net_profit | 50 | 50 | 0 |

## S04 — PASS

100 - 40 - 20 = 40 receivable

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 15 | 15 | 0 |
| value | 150 | 150 | 0 |
| cash | 1060 | 1060 | 0 |
| customer_due | 40 | 40 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 100 | 100 | 0 |
| cogs | 50 | 50 | 0 |
| profit | 50 | 50 | 0 |
| net_profit | 50 | 50 | 0 |

## S05 — PASS

Editing a sale after multiple receipts must preserve dependency guard

Operation-এর আগের actual state: `{"qty":15,"value":150,"cash":1060,"customer_due":40,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":100,"cogs":50,"profit":50,"net_profit":50}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `HAS_PAYMENTS: a payment has already been settled against this bill. Undo the payment first, then edit the bill.`

Operation-এর পরের actual state: `{"qty":15,"value":150,"cash":1060,"customer_due":40,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":100,"cogs":50,"profit":50,"net_profit":50}`

## S06 — PASS

Cancel a bill with posted allocations: reject atomically

Operation-এর আগের actual state: `{"qty":15,"value":150,"cash":1060,"customer_due":40,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":100,"cogs":50,"profit":50,"net_profit":50}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `HAS_PAYMENTS: undo allocated payments before cancelling this bill.`

Operation-এর পরের actual state: `{"qty":15,"value":150,"cash":1060,"customer_due":40,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":100,"cogs":50,"profit":50,"net_profit":50}`

## S07 — PASS

Reverse receipt 20: cash -20, due +20

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 15 | 15 | 0 |
| value | 150 | 150 | 0 |
| cash | 1040 | 1040 | 0 |
| customer_due | 60 | 60 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 100 | 100 | 0 |
| cogs | 50 | 50 | 0 |
| profit | 50 | 50 | 0 |
| net_profit | 50 | 50 | 0 |

## S08 — PASS

Return credit 20 after receipt 40: 100 - 40 - 20 = 40 due

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 16 | 16 | 0 |
| value | 160 | 160 | 0 |
| cash | 1040 | 1040 | 0 |
| customer_due | 40 | 40 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 80 | 80 | 0 |
| cogs | 40 | 40 | 0 |
| profit | 40 | 40 | 0 |
| net_profit | 40 | 40 | 0 |

## S09 — PASS

Credit purchase 10×10=100

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 10 | 10 | 0 |
| value | 100 | 100 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 100 | 100 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## S10 — PASS

Purchase return before payment: 100 - 20 = 80 payable

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 8 | 8 | 0 |
| value | 80 | 80 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 80 | 80 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## S11 — PASS

10000 purchase; pay 6000: due 4000

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 100 | 100 | 0 |
| value | 10000 | 10000 | 0 |
| cash | 14000 | 14000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 4000 | 4000 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## S12 — PASS

10000 - 6000 - 2000 = 2000 payable

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 100 | 100 | 0 |
| value | 10000 | 10000 | 0 |
| cash | 12000 | 12000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 2000 | 2000 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## S13 — PASS

Editing purchase after supplier payment rejects without changing records

Operation-এর আগের actual state: `{"qty":100,"value":10000,"cash":12000,"customer_due":0,"supplier_due":2000,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `HAS_PAYMENTS: a payment has already been settled against this bill. Undo the payment first, then edit the bill.`

Operation-এর পরের actual state: `{"qty":100,"value":10000,"cash":12000,"customer_due":0,"supplier_due":2000,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

## S14 — PASS

Partial-paid purchase return 1000: remaining due 1000

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 90 | 90 | 0 |
| value | 9000 | 9000 | 0 |
| cash | 12000 | 12000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 1000 | 1000 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## S15 — PASS

Correcting bill with both return and payment rejects atomically

Operation-এর আগের actual state: `{"qty":90,"value":9000,"cash":12000,"customer_due":0,"supplier_due":1000,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `HAS_RETURNS: a return has already been filed against this bill. Undo the return first, then edit the bill.`

Operation-এর পরের actual state: `{"qty":90,"value":9000,"cash":12000,"customer_due":0,"supplier_due":1000,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

## S16 — PASS

Edit posted sale 5×20 to 4×25: revenue100, COGS40

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 16 | 16 | 0 |
| value | 160 | 160 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 100 | 100 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 100 | 100 | 0 |
| cogs | 40 | 40 | 0 |
| profit | 60 | 60 | 0 |
| net_profit | 60 | 60 | 0 |

## S17 — PASS

Cancel replacement sale: restore full stock and balance

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 20 | 20 | 0 |
| value | 200 | 200 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## S18 — PASS

Second line exceeds stock after first consumes 2 units; entire sale rolls back

Operation-এর আগের actual state: `{"qty":20,"value":200,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `INSUFFICIENT_STOCK: the product is short by 82.000.`

Operation-এর পরের actual state: `{"qty":20,"value":200,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

## S19 — PASS

Hard delete parent with line children must reject

Operation-এর আগের actual state: `{"qty":20,"value":200,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `DELETE_FORBIDDEN: sales is a posted document and cannot be deleted. Post a reversal instead.`

Operation-এর পরের actual state: `{"qty":20,"value":200,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

## S20 — PASS

Sequential retry with same key creates one document

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| same_document | true | true | 0 |
| qty | 18 | 18 | 0 |
| customer_due | 40 | 40 | 0 |

## S21 — PASS

Sale profit50 - damage20 - expense7 = net23

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 13 | 13 | 0 |
| value | 130 | 130 | 0 |
| cash | 1093 | 1093 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 100 | 100 | 0 |
| cogs | 50 | 50 | 0 |
| profit | 30 | 30 | 0 |
| net_profit | 23 | 23 | 0 |

## S22 — PASS

Multiple returns:5 sold - 2 - 1 =2 retained; receivable40

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 18 | 18 | 0 |
| value | 180 | 180 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 40 | 40 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 40 | 40 | 0 |
| cogs | 20 | 20 | 0 |
| profit | 20 | 20 | 0 |
| net_profit | 20 | 20 | 0 |

## S23 — PASS

Reverse last return: stock -1, receivable +20

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 17 | 17 | 0 |
| value | 170 | 170 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 60 | 60 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 60 | 60 | 0 |
| cogs | 30 | 30 | 0 |
| profit | 30 | 30 | 0 |
| net_profit | 30 | 30 | 0 |

## S24 — PASS

Cumulative return may not exceed original quantity5

Operation-এর আগের actual state: `{"qty":17,"value":170,"cash":1000,"customer_due":60,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":60,"cogs":30,"profit":30,"net_profit":30}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `RETURN_EXCEEDS_ORIGINAL: 2.000 already returned of 5.000 sold; cannot return a further 4.000.`

Operation-এর পরের actual state: `{"qty":17,"value":170,"cash":1000,"customer_due":60,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":60,"cogs":30,"profit":30,"net_profit":30}`

## S25 — PASS

Remove 3×30 line from posted invoice; keep 2×20

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 18 | 18 | 0 |
| value | 180 | 180 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 40 | 40 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 40 | 40 | 0 |
| cogs | 20 | 20 | 0 |
| profit | 20 | 20 | 0 |
| net_profit | 20 | 20 | 0 |

## S26 — PASS

5×20 - line discount10 - bill discount5 =85

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 15 | 15 | 0 |
| value | 150 | 150 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 85 | 85 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 85 | 85 | 0 |
| cogs | 50 | 50 | 0 |
| profit | 35 | 35 | 0 |
| net_profit | 35 | 35 | 0 |

## S27 — PASS

Full return credits exactly85 after both discounts

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 20 | 20 | 0 |
| value | 200 | 200 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## S28 — PASS

Goods100-discount10=90; freight20; cash40+20; supplier due50; stock cost110

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 10 | 10 | 0 |
| value | 110 | 110 | 0 |
| cash | 940 | 940 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 50 | 50 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## S29 — PASS

FIFO:20×10 + 5×30 =COGS350; 5×30 stock remains

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 5 | 5 | 0 |
| value | 150 | 150 | 0 |
| cash | 2000 | 2000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 300 | 300 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 1000 | 1000 | 0 |
| cogs | 350 | 350 | 0 |
| profit | 650 | 650 | 0 |
| net_profit | 650 | 650 | 0 |

## S30 — PASS

26th return must not reduce payable or inventory on25th

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| due | 100 | 100.00 | 0 |
| value | 100 | 100.00 | 0 |

## S31 — PASS

API quantity0.125: revenue2.50, COGS1.25

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 19.875 | 19.875 | 0 |
| value | 198.75 | 198.75 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 2.5 | 2.5 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 2.5 | 2.5 | 0 |
| cogs | 1.25 | 1.25 | 0 |
| profit | 1.25 | 1.25 | 0 |
| net_profit | 1.25 | 1.25 | 0 |

## S32 — PASS

Fractional full return restores all balances

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 20 | 20 | 0 |
| value | 200 | 200 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## S33 — PASS

One receipt70 settles invoice40 plus30 of invoice60

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| due | 30 | 30 | 0 |
| allocations | 30.00,40.00 | 30.00,40.00 | 0 |

## S34 — PASS

Correct receipt70 to50: due50, cash1050

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 15 | 15 | 0 |
| value | 150 | 150 | 0 |
| cash | 1050 | 1050 | 0 |
| customer_due | 50 | 50 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 100 | 100 | 0 |
| cogs | 50 | 50 | 0 |
| profit | 50 | 50 | 0 |
| net_profit | 50 | 50 | 0 |

## S35 — PASS

Refund30 on a20 return must reject atomically

Operation-এর আগের actual state: `{"qty":18,"value":180,"cash":1040,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":40,"cogs":20,"profit":20,"net_profit":20}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `REFUND_EXCEEDS_RETURN: cash refund exceeds the historical return amount.`

Operation-এর পরের actual state: `{"qty":18,"value":180,"cash":1040,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":40,"cogs":20,"profit":20,"net_profit":20}`

## G01 — PASS

Negative cash_paid must reject, not inflate customer debt

Operation-এর আগের actual state: `{"qty":20,"value":200,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `INVALID_AMOUNT: cash_paid must be finite and nonnegative.`

Operation-এর পরের actual state: `{"qty":20,"value":200,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

## G02 — PASS

Negative cash_paid must reject, not inflate supplier debt

Operation-এর আগের actual state: `{"qty":0,"value":0,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `INVALID_AMOUNT: cash_paid must be finite and nonnegative.`

Operation-এর পরের actual state: `{"qty":0,"value":0,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

## G03 — PASS

Viewer must not post a financial transaction

Operation-এর আগের actual state: `{"qty":20,"value":200,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `READ_ONLY_ROLE: a viewer cannot change financial records.`

Operation-এর পরের actual state: `{"qty":20,"value":200,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

## G04 — PASS

Cash account from an inaccessible shop must reject

Operation-এর আগের actual state: `{"qty":20,"value":200,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `CASH_ACCOUNT_NOT_FOUND: choose an active account belonging to this shop.`

Operation-এর পরের actual state: `{"qty":20,"value":200,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

## G04b — PASS

No cross-shop cash ledger/account relation

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| crossed | 0 | 0 | 0 |

## G05 — PASS

Three 1.00 sale lines less 0.01 header discount: item revenues must total 2.99

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| product_revenue | 2.99 | 2.99 | 0 |
| invoice_revenue | 2.99 | 2.99 | 0 |

## G06 — PASS

Three 1.00 purchase lines less 0.01 discount: lot value2.99

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 3 | 3 | 0 |
| value | 2.99 | 2.99 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 2.99 | 2.99 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## G07 — PASS

300×1 - 200 discount = inventory cost100

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 300 | 300 | 0 |
| value | 100 | 100 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 100 | 100 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## G08 — PASS

Confirmed policy 2026-10-27: reject a new advance with no outstanding bill

Operation-এর আগের actual state: `{"qty":0,"value":0,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `OVERPAYMENT: payment exceeds the outstanding balance on the selected account.`

Operation-এর পরের actual state: `{"qty":0,"value":0,"cash":1000,"customer_due":0,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":0,"cogs":0,"profit":0,"net_profit":0}`

## G09 — PASS

Backup must retain return settlement relationship

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| exported_offsets | 1 | 1 | 0 |

## G10 — PASS

An exported ordinary trading backup must restore into an empty shop

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| restored | true | true | 0 |

## UI01 — PASS

Purchase report:10 received - 2 returned = 8 units, 100 - 20 =80

Input: `{"txns":[{"id":"p","productId":"item","type":"purchase","qty":10,"total":100,"grossAmount":100,"billId":"b","docBillDiscount":0}],"purchRetTxnsAll":[{"id":"r","productId":"item","type":"return","returnType":"purchase-return","qty":2,"total":20,"linkedTxId":"p"}],"purchTxQ":""}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 8 | 8 | 0 |
| spend | 80 | 80 | 0 |
| net_total | 80 | 80 | 0 |

## UI02 — PASS

Purchase report header discount:100 - 10 =90

Input: `{"txns":[{"id":"p","productId":"item","type":"purchase","qty":10,"total":100,"grossAmount":100,"billId":"b","docBillDiscount":10}],"purchRetTxnsAll":[],"purchTxQ":""}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| net_total | 90 | 90 | 0 |

## UI03 — PASS

Scheduled online backup must use a format accepted by its own restore

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| route | server_restore | server_restore | 0 |

## G11 — PASS

Account sum1000 cash +500 bank =1500; shop snapshot must retain both openings

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| account_sum | 1500 | 1500 | 0 |
| snapshot | 1500 | 1500 | 0 |

## G12 — PASS

A nonmember retry must not receive another shop cached transaction result

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| refused | true | true | 0 |

## C01 — PASS

Two150-unit sales consume exact100 cost, no stock residual

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 0 | 0 | 0 |
| value | 0 | 0 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 300 | 300 | 0 |
| supplier_due | 100 | 100 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 300 | 300 | 0 |
| cogs | 100 | 100 | 0 |
| profit | 200 | 200 | 0 |
| net_profit | 200 | 200 | 0 |

## C02 — PASS

Reversing first split sale restores exactly50 cost

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 150 | 150 | 0 |
| value | 50 | 50 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 150 | 150 | 0 |
| supplier_due | 100 | 100 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 150 | 150 | 0 |
| cogs | 50 | 50 | 0 |
| profit | 100 | 100 | 0 |
| net_profit | 100 | 100 | 0 |

## C03 — PASS

Current and dated exact stock value agree

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| value | 50 | 50.00 | 0 |

## C04 — PASS

Three partial returns restore exact original COGS1

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 3 | 3 | 0 |
| value | 1 | 1 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 1 | 1 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## C05 — PASS

Undo middle return restores its exact0.34 COGS

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 2 | 2 | 0 |
| value | 0.66 | 0.66 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 1 | 1 | 0 |
| supplier_due | 1 | 1 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 1 | 1 | 0 |
| cogs | 0.34 | 0.34 | 0 |
| profit | 0.66 | 0.66 | 0 |
| net_profit | 0.66 | 0.66 | 0 |

## C06 — PASS

Damage removes exact100 cost

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 0 | 0 | 0 |
| value | 0 | 0 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 100 | 100 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | -100 | -100 | 0 |
| net_profit | -100 | -100 | 0 |

## C07 — PASS

Damage reversal restores exact100 stock cost

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 300 | 300 | 0 |
| value | 100 | 100 | 0 |
| cash | 1000 | 1000 | 0 |
| customer_due | 0 | 0 | 0 |
| supplier_due | 100 | 100 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 0 | 0 | 0 |
| cogs | 0 | 0 | 0 |
| profit | 0 | 0 | 0 |
| net_profit | 0 | 0 | 0 |

## C08 — PASS

Reversed damage current/dated valuation agree

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| value | 100 | 100.00 | 0 |

## C09 — PASS

Consumed opening lot cannot be canceled using stock from another purchase

Operation-এর আগের actual state: `{"qty":20,"value":400,"cash":1000,"customer_due":200,"supplier_due":300,"customer_refund":0,"supplier_credit":0,"revenue":200,"cogs":100,"profit":100,"net_profit":100}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `ADJUSTMENT_STOCK_CONSUMED: undo dependent stock transactions before this opening or correction.`

Operation-এর পরের actual state: `{"qty":20,"value":400,"cash":1000,"customer_due":200,"supplier_due":300,"customer_refund":0,"supplier_credit":0,"revenue":200,"cogs":100,"profit":100,"net_profit":100}`

## C10 — PASS

Partial payments retained;120 on100 receivable is rejected atomically

Operation-এর আগের actual state: `{"qty":15,"value":150,"cash":1000,"customer_due":100,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":100,"cogs":50,"profit":50,"net_profit":50}`

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| rejected | true | true | 0 |
| unchanged | true | true | 0 |
| unchanged_records | true | true | 0 |

Actual error: `OVERPAYMENT: payment exceeds the outstanding balance on the selected account.`

Operation-এর পরের actual state: `{"qty":15,"value":150,"cash":1000,"customer_due":100,"supplier_due":0,"customer_refund":0,"supplier_credit":0,"revenue":100,"cogs":50,"profit":50,"net_profit":50}`

## C11 — PASS

Partial receipt40 on100 remains supported

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 15 | 15 | 0 |
| value | 150 | 150 | 0 |
| cash | 1040 | 1040 | 0 |
| customer_due | 60 | 60 | 0 |
| supplier_due | 0 | 0 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 100 | 100 | 0 |
| cogs | 50 | 50 | 0 |
| profit | 50 | 50 | 0 |
| net_profit | 50 | 50 | 0 |

## C15 — PASS

Invoice reads payment40 plus return20 against total100

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| total | 100 | 100 | 0 |
| paid_at_posting | 0 | 0 | 0 |
| later_payments | 40 | 40 | 0 |
| return_adjustment | 20 | 20 | 0 |
| due | 40 | 40 | 0 |

## C16 — PASS

Settled invoice retains payment and return breakdown

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| later_payments | 80 | 80 | 0 |
| return_adjustment | 20 | 20 | 0 |
| due | 0 | 0 | 0 |

## C17 — PASS

Supplier invoice uses database payment and return balance

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| total | 100 | 100 | 0 |
| paid_at_posting | 0 | 0 | 0 |
| later_payments | 30 | 30 | 0 |
| return_adjustment | 20 | 20 | 0 |
| due | 50 | 50 | 0 |

## C12 — PASS

Full backup preserves posted/reversed allocations, exact cost and return offsets

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 165 | 165 | 0 |
| value | 55 | 55 | 0 |
| cash | 1030 | 1030 | 0 |
| customer_due | 105 | 105 | 0 |
| supplier_due | 100 | 100 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 135 | 135 | 0 |
| cogs | 45 | 45 | 0 |
| profit | 90 | 90 | 0 |
| net_profit | 90 | 90 | 0 |

## C13 — PASS

Return offset15 survives restore exactly once

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| amount | 15 | 15.00 | 0 |

## C14 — PASS

Trusted restore context never remains committed

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| count | 0 | 0 | 0 |

## B01 — PASS

Every exported business table preserves non-ID fields after restore

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| matching | true | true | 0 |

## B02 — PASS

Checksum mismatch rolls back seeded masters and every inserted record

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| refused | true | true | 0 |
| rows_unchanged | true | true | 0 |
| context_empty | true | true | 0 |

Actual error: `RESTORE_CHECKSUM_MISMATCH: stock_value differs from the backup.`

## B03 — PASS

Inconsistent stock rolls back the complete restore

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| refused | true | true | 0 |
| rows_unchanged | true | true | 0 |
| context_empty | true | true | 0 |

Actual error: `RESTORE_STOCK_MISMATCH: ledger quantities do not match lots.`

## B04 — PASS

Non-owner cannot restore another shop

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| refused | true | true | 0 |
| rows_unchanged | true | true | 0 |
| context_empty | true | true | 0 |

Actual error: `NOT_OWNER: only the owner can restore into a set of books.`

## B05 — PASS

A populated shop cannot be overwritten

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| refused | true | true | 0 |
| rows_unchanged | true | true | 0 |
| context_empty | true | true | 0 |

Actual error: `SHOP_NOT_EMPTY: these books already have entries in them. A restore fills an EMPTY set of books - reset first, then restore into the fresh ones.`

## B06 — PASS

Return backup missing settlement relationships is refused

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| refused | true | true | 0 |
| rows_unchanged | true | true | 0 |
| context_empty | true | true | 0 |

Actual error: `BACKUP_VERSION_INCOMPLETE: this older return backup lacks settlement offsets. Re-export from its source before restoring.`

## B07 — PASS

Restored return reverses linked lots and offsets like the source

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| qty | 150 | 150 | 0 |
| value | 50 | 50 | 0 |
| cash | 1030 | 1030 | 0 |
| customer_due | 120 | 120 | 0 |
| supplier_due | 100 | 100 | 0 |
| customer_refund | 0 | 0 | 0 |
| supplier_credit | 0 | 0 | 0 |
| revenue | 150 | 150 | 0 |
| cogs | 50 | 50 | 0 |
| profit | 100 | 100 | 0 |
| net_profit | 100 | 100 | 0 |

## B08 — PASS

New sale after restore uses a fresh invoice number

| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |
|---|---:|---:|---:|
| fresh | true | true | 0 |
| stock_consistent | true | true | 0 |

