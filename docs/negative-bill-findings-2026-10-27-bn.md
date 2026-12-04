# তিনটি negative bill: CSV-ভিত্তিক diagnosis

## Staging progress

সর্বশেষ user result: staging apply checks passed, corrected target due ও supplier net payable উভয়ই 4387.80। পরবর্তী আলাদা reconciliation-এ negative_bill_balances খালি এবং সব আগের stock/cash/signed-outstanding totals অপরিবর্তিত; persistent staging correction যাচাই হয়েছে। Transaction/invoice RPC smoke test প্রস্তুত ও local test পাস, staging result pending। Browser এবং multi-session concurrency এখনও যাচাই হয়নি।

Staging preview result পাওয়া গেছে: `PREVIEW PASSED - changes will be rolled back`, target due 4387.80 এবং unchanged supplier net payable 4387.80। Preview rollback হয়েছে; persistent repair এখনও user result দিয়ে নিশ্চিত করা হয়নি। পৃথক `staging-allocation-repair-apply.sql` প্রস্তুত; এতে একই assertions এবং audit-এর পরে COMMIT আছে। Local test-এ commit persistence, audit entry এবং দ্বিতীয়বার চালালে no-change refusal পাস করেছে। শুধু staging project-এ ব্যবহারের জন্য; live execution approval নয়।

User reported staging project `pntsyrtjjpdfdswxbufb`-এ backup restore ও migration 64–74 সফল। Migration-এর পরে দেওয়া reconciliation-এর সব stock/cash/outstanding aggregate ও তিনটি negative balance আগের baseline-এর সঙ্গে মিলে গেছে। এটি record-by-record comparison বা concurrency test নয়। Live project পরিবর্তন হয়নি।

`staging-allocation-repair-preview.sql` একটি transaction-এর মধ্যে proposal যাচাই করে এবং শেষে ROLLBACK করে। পুরো file একসঙ্গে চালাতে হবে; COMMIT দিয়ে বদলানো যাবে না। Four-to-two allocation merge-এর জন্য table lock রেখে কেবল no-delete trigger সাময়িকভাবে বন্ধ করে সঙ্গে সঙ্গে পুনরায় চালু করা হয়; অন্য validation triggers চালু থাকে। Before/after audit-ও preview transaction-এর অংশ, তাই rollback হয়। Local `node --test tests/allocation-repair.test.cjs` পরীক্ষায় target due 4387.80, net payable অপরিবর্তিত, allocation/audit rollback ও changed-target refusal যাচাই হয়েছে। Staging preview result এখনও pending।

Source: user-supplied `Supabase Snippet Untitled query (1).csv`, ২৭ অক্টোবর ২০২৬। এটি সরাসরি database connection থেকে নেওয়া নতুন snapshot নয়।

## যা প্রমাণিত

একই supplier party `06340873-6d5d-425a-8fa7-660945a483b1`, shop `33609dce-fc4d-4030-9bf6-5d1e3defc6a8`। Posted purchase return `PRT-2026-000009` (3280) থেকে ২৫ অক্টোবর 14:52:11 UTC-তে পুরোনো তিন bill-এ credit offset দেওয়া হয়েছে। এর পরে posted payment PAY-2026-000222 (500) ও PAY-2026-000225 (1000) ওই settled অংশে আবার allocate হয়েছে।

| Bill | Bill amount | Posted allocations | Return offset | Balance |
|---|---:|---:|---:|---:|
| 9abc361e… | 8200.00 | 8200.00 | 303.80 | -303.80 |
| 455a9853… | 456.00 | 456.00 | 456.00 | -456.00 |
| 002b66f0… | 2128.00 | 740.20 | 2128.00 | -740.20 |

এটি duplicate cash payment প্রমাণ করে না। একই bill-এর দায় return offset ও পরে payment allocation দিয়ে অতিরিক্ত মেটানো হয়েছে। Existing RPC allocation guard সেই state আটকায়নি; ঠিক কোন historical execution path ব্যবহৃত হয়েছে তা CSV একা প্রমাণ করে না। Local 64-এর offset-aware bill_balance/trigger এবং পরবর্তী write guards এই ধরনের posting প্রতিরোধের জন্য আছে।

## প্রস্তাবিত allocation correction — এখনও apply হয়নি

Cash, payment amount, return, original bill amount ও stock পরিবর্তন ছাড়াই একই supplier-এর পরবর্তী outstanding purchase bill `afe51b0f-fd36-45e8-8c6a-6ae478893ffd`-এ নিচের payment অংশগুলো স্থানান্তর করা candidate repair:

| Payment | Source allocation ID | Amount |
|---|---|---:|
| PAY-2026-000222 | 507cf2c2-7579-43fc-9f8a-ca050aa967c8 | 303.80 |
| PAY-2026-000222 | 30a8ddf8-d759-48f6-a6e5-0a957cdde34c | 196.20 |
| PAY-2026-000225 | 7d07ea3b-3e2e-4def-b8eb-d1faa97d9f94 | 259.80 |
| PAY-2026-000225 | c95f9914-854e-412a-a853-dbb35a7e9429 | 740.20 |

Snapshot অনুযায়ী source bill তিনটির balance 0 হবে; target bill balance 5887.80 থেকে 4387.80 হবে। সংশ্লিষ্ট supplier-এর signed net payable এখনো 4387.80-ই থাকবে: 5887.80 - 1500। শুধু negative rows zero করা হলে net debt ভুলভাবে 1500 বেড়ে যেত। App positive-only due গণনা করলে display ফল আলাদা হতে পারে; UI পরীক্ষা করতে হবে।

এটি reviewed proposal, executable live repair নয়। পূর্ণ backup, staging restore, missing migration validation, target/source row status ও current balance assertions, payment totals preservation, audit entry এবং rollback test ছাড়া production update নয়। Target-এ একই payment-এর allocation থাকলে unique(payment_id,bill_id) মেনে merge প্রয়োজন। পুরোনো allocation হারিয়ে না ফেলতে before/after audit snapshot রাখতে হবে। Statement দিয়ে negative balance clamp করা বা cash payment reverse করে cash ফেরত এসেছে দেখানো যাবে না।
