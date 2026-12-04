# ERP হিসাব, সম্পর্ক ও transaction lifecycle অডিট

তারিখ: ২৬ অক্টোবর ২০২৬, Asia/Dhaka। পর্যায়: audit ও repair proposal; application repair শুরু হয়নি।

## ১. নির্বাহী সারাংশ

**বর্তমান সিদ্ধান্ত: Not Ready — production ব্যবহারের জন্য অনুমোদন দেওয়ার যথেষ্ট প্রমাণ নেই; বর্তমান local code-তেও পুনরুৎপাদিত defect রয়েছে।**

আগের `stability-audit-2026-10-25.md`, এই কথোপকথনে চালানো ২২টি passing test, বর্তমান working-tree পরিবর্তন এবং transaction/schema map ব্যবহার করা হয়েছে। পুরো codebase পুনরায় পড়ে একই কাজ করা হয়নি। আগের coverage-এর বাইরে backup/restore, permission, input validation, purchase report, advances ও rounding-এর অংশ লক্ষ্য করে পরীক্ষা করা হয়েছে।

নতুন audit runner-এ **৫১টি check: ৩৫টি PASS, ১৬টি প্রত্যাশিত ফলের সঙ্গে অমিল, কোনো harness ERROR নেই**। ১৬টি অমিল মানে ১৬টি আলাদা bug নয়: একই root cause-এর একাধিক check আছে। নিচে ১৩টি নিশ্চিত defect/হিসাবের অসামঞ্জস্য এবং একটি policy-dependent advance discrepancy আলাদা করে লেখা হয়েছে।

ভালো দিক: সাধারণ cash/credit sale, supplier purchase, partial payment, FIFO, return settlement, invoice correction, linked payment/return থাকলে edit প্রত্যাখ্যান, reversal এবং মাঝপথে ব্যর্থ sale-এর rollback নির্বাচিত fixture-এ সঠিক। দুর্বল দিক: viewer-এর write permission, অন্য shop-এর cash account গ্রহণ, cached retry result-এর authorization, backup পুনরুদ্ধার এবং কয়েকটি report/valuation calculation।

এই turn-এ application JS/HTML বা database migration বদলানো হয়নি। নতুন audit runner, ফলাফল ও প্রতিবেদন যোগ হয়েছে। Production database-এ যোগাযোগ, migration, reset, deployment বা historical data repair করা হয়নি। আগে থেকেই থাকা local repair-গুলোকে production-এ চালু ধরে নেওয়া হয়নি।

## ২. প্রমাণ, সীমা ও পুনরুৎপাদন

- Runner: [erp-audit-2026-10-26.cjs](../qa_output/erp-audit-2026-10-26.cjs)
- পূর্ণ expected/actual ফল: [results.json](../qa_output/erp-audit-2026-10-26-results.json)
- স্বাধীন হিসাবের sheet: [calculations.md](../qa_output/erp-audit-2026-10-26-calculations.md)
- আগের targeted audit: [stability-audit-2026-10-25.md](stability-audit-2026-10-25.md)

চালানোর command:

```powershell
node qa_output/erp-audit-2026-10-26.cjs
```

এটি installed test dependency দিয়ে নতুন in-memory PGlite তৈরি করে, local SQL 01–68 প্রয়োগ করে, synthetic shop/user/stock বানায় এবং শেষে database বন্ধ করে। URL, credential বা persistent database ব্যবহার করে না। 90–99-এর maintenance/compatibility SQL চালায় না। `exit 0` অর্থ audit চালানো শেষ হয়েছে; সব check পাস করেছে—এমন অর্থ নয়। JSON-এর `summary` দেখতে হবে।

Posting পরীক্ষা `authenticated` role এবং synthetic JWT claim দিয়ে করা হয়েছে; fixture setup এবং diagnostic query admin context-এ। Viewer ও nonmember আলাদাভাবে পরীক্ষা হয়েছে। Frontend-এর purchase-report এবং auto-backup/import routing-এর আসল function VM-এ চালানো হয়েছে, পূর্ণ browser UI নয়।

Expected money application helper থেকে আনা হয়নি; সরাসরি পয়সা/টাকার সহজ arithmetic। তুলনা fixed-point BigInt-এ। `net_profit` actual column হলো audit query-তে বাস্তব `profit_summary.profit` থেকে posted expenses বিয়োগ; এটিকে browser-rendered net profit হিসেবে দাবি করা হচ্ছে না। প্রত্যাখ্যাত operation-এর আগে/পরে stock/cash/dues ছাড়াও ১৭টি সম্পর্কিত table-এর row count মিলিয়ে দেখা হয়েছে।

প্রথম runner launch-এ test dependency-এর package-export path ভুল ছিল; audit harness-এ `createRequire` দিয়ে সংশোধন করা হয়েছে। এটি application failure ছিল না। পরের run-গুলোতে scenario বাড়ানো ও audit comparison নির্ভুল করার কাজ হয়েছে; প্রত্যাশিত ফল application-এর ভুল ফলের সঙ্গে মিলিয়ে বদলানো হয়নি।

JSON-এ সংশ্লিষ্ট SQL/JS/test file-এর SHA-256 fingerprint আছে। পরবর্তী কাজে আগে fingerprint/diff মিলিয়ে পরিবর্তিত বা অযাচাইকৃত অংশই পুনরায় দেখতে হবে।

## ৩. বর্তমান architecture ও authoritative হিসাব

Frontend entry/report → `KoshWrite` RPC adapter → PostgreSQL posting/edit/reversal function → document, stock, allocation ও cash rows → `KoshLoad`/`KoshTotals` → screen/report। পুরোনো SQLite ও worker data-layer বর্তমান build-এ বন্ধ; সেগুলো দ্বিতীয় live database নয়।

| হিসাব | মূল তথ্য/উৎস | নিয়ম |
|---|---|---|
| Stock quantity | `inventory_movements` | opening + received − issued ± adjustment |
| Stock valuation | `stock_lots` | অবশিষ্ট lot quantity × landed unit cost |
| COGS | `stock_lot_consumption`, `sale_lines.cogs_amount` | FIFO posting-এর সময় freeze হয় |
| Invoice line | sale/purchase line generated `line_total` | round(base quantity × base-unit price, 2) − line discount |
| Sale net | line totals ও header discount | sum(lines) − bill discount |
| Purchase goods | purchase lines ও header discount | sum(lines) − bill discount |
| Freight | `purchases.extra_cost` | supplier goods due-তে নয়; cash out ও landed cost-এ যায় |
| Initial due | `party_bills.amount` | invoice goods/net − initial payment; পূর্ণ invoice total নয় |
| Subsequent payment | `payments`, `payment_allocations` | side-scoped, oldest eligible bill first |
| Return | original invoice line + `return_lines` | cumulative original discounted amount; quantity limit |
| Cash/account balance | `opening_cash`, `cash_ledger` | account-specific opening + signed movements |
| Trading profit | `profit_summary` | net sales − net COGS − signed stock loss |
| Net profit | trading profit ও expenses | trading profit − operating expense |

Database quantity সাধারণত ৩ decimal, unit cost/price ৪ decimal, money ২ decimal। Frontend JavaScript Number ব্যবহার করে। Percentage purchase discount adapter-এ fixed line-discount amount-এ রূপান্তর হয়; backend generated line-total client-এর জমা দেওয়া total বিশ্বাস করে না। তবে নিচের validation ও rounding ঘাটতি আছে।

Cash receipt আর sales revenue এক নয়: S03-এ credit sale revenue ৳১০০ হলেও cash বাড়েনি; S04-এ receipt ৳৬০ cash বাড়িয়েছে, revenue আবার বাড়ায়নি। Freight, supplier payment, loan principal ও owner capital-কে operating expense ধরে profit কমানো যাবে না।

## ৪. Parent-child ও dependency map

```mermaid
flowchart TD
  Shop[Shop / Members / Accounting periods] --> Sale[Sales]
  Shop --> Purchase[Purchases]
  Sale --> SL[Sale lines]
  Purchase --> PL[Purchase lines]
  PL --> Lots[Stock lots]
  Lots --> Consume[Stock lot consumption]
  SL --> Consume
  SL --> Movement[Inventory movements]
  PL --> Movement
  Sale --> Return[Returns]
  Purchase --> Return
  Return --> RL[Return lines linked to original lines]
  RL --> Lots
  RL --> Consume
  RL --> Movement
  Sale --> Bills[Party bills]
  Purchase --> Bills
  Return --> Bills
  Pay[Payments] --> Allocation[Payment allocations]
  Allocation --> Bills
  Bills --> Offset[Return bill offsets]
  Sale --> Cash[Cash ledger]
  Purchase --> Cash
  Return --> Cash
  Pay --> Cash
  Adjust[Stock adjustments] --> Lots
  Adjust --> Movement
  Expense[Expenses / Capital / Withdrawals / Loans] --> Cash
  Audit[Audit log / Document edits / Reversals] -. records lifecycle .-> Sale
  Audit -. records lifecycle .-> Purchase
```

এই diagram-এ সব arrow physical foreign key নয়। `sale_lines.sale_id`, `purchase_lines.purchase_id`, return-এর original document/line reference, allocation-এর payment/bill এবং offset-এর source/target bill physical FK। `source_table/source_id`, document edit/reversal link-এর কিছু অংশ polymorphic logical link।

একটি bill-এর অনেক line ও return থাকতে পারে। Payment ↔ bill সম্পর্ক allocation table দিয়ে many-to-many। Return credit ↔ bill settlement offset table দিয়ে সংযুক্ত। UUID parent identity এবং user-visible bill number আলাদা। `ON DELETE RESTRICT`, no-delete trigger ও reversal records history রক্ষা করে।

Actual lifecycle posted → reversal + replacement। `edit_document` একই database transaction-এ পুরোনো প্রভাব reverse করে নতুনটি পোস্ট করে। Linked payment বা active return থাকলে bill edit প্রত্যাখ্যান করে। এটি বর্তমান explicit policy; audit-এ একে bug বলা হয়নি। স্বয়ংক্রিয় child cascade বা paid bill rewrite প্রস্তাব করা হচ্ছে না।

## ৫. বর্তমান নিশ্চিত defect ও অসামঞ্জস্য

### ERP-01 — Negative initial payment গ্রহণ — High, P0

**প্রমাণ:** G01/G02। ৳১০০ invoice-এ `cash_paid=-10` দিলে sale ও purchase দুটোই সফল; cash বদলায় না, কিন্তু customer/supplier due হয় ৳১১০। Expected: invalid input প্রত্যাখ্যান এবং সব record অপরিবর্তিত।

**Root cause:** `06_functions.sql:306`-এর `post_sale` ও effective `50_import_allows_history.sql:35`-এর `post_purchase` maximum cash যাচাই করে, minimum zero যাচাই করে না। Initial cash আলাদা typed column নয়, তাই table CHECK এটি আটকায় না। প্রভাব stock, party ledger, invoice ও audit-এ।

**Fix:** common monetary validation দিয়ে negative/non-finite cash ও inconsistent total সীমা posting-এর আগে প্রত্যাখ্যান। বর্তমান valid cash/credit/partial policy থাকবে। ভুলভাবে null/zero নিষিদ্ধ করলে credit sale বন্ধ হতে পারে। G01/G02 rejection এবং S01–S15 positive fixtures একসঙ্গে যাচাই করতে হবে।

### ERP-02 — Viewer financial write করতে পারে — High, P0

**প্রমাণ:** G03। `shop_members.role='viewer'` দিয়ে ১ unit × ৳২০ cash sale সফল; stock ২০→১৯, cash ১০০০→১০২০। Expected: viewer read-only।

**Root cause:** `assert_period_writable` শুধু membership চায়; owner/viewer role আলাদা করে না (`55_restore_backend_exemption.sql:42`; 57/67 backend identity সংশোধন করেছে, role authorization নয়)। Definer posting function table RLS পেরিয়ে write করে।

**Fix:** সব financial mutation entrypoint-এ explicit owner/write-role guard; export ও read permission পৃথক। Owner/backend workflows বজায় রাখতে হবে। ভুল guard import/restore বা owner posting বন্ধ করতে পারে। Owner success, viewer rejection, nonmember rejection এবং সব mutation category দিয়ে regression দরকার।

### ERP-03 — অন্য shop-এর cash account দিয়ে posting — High, P0

**প্রমাণ:** G04/G04b। Target shop-এর membership সরিয়ে দেওয়ার পরও তার account UUID source shop-এর ৳২০ sale-এ গ্রহণ হয়। Source stock কমে, নিজের drawer cash বাড়ে না; `cash_ledger.shop_id != cash_accounts.shop_id` এমন ১টি row তৈরি হয়। এটি অন্য shop-এর নগদ সরানোর প্রমাণ নয়; ভুল account reference-সহ financial record তৈরির প্রমাণ।

**Root cause:** explicit `cash_account_id`-এর ownership check নেই; default account lookup সঠিক shop দেখে, supplied account path তা করে না। একক account FK shop equality enforce করে না।

**Fix:** supplied account একই shop-এর active account কি না common helper-এ যাচাই; ledger/payment relation-এর database constraint বিবেচনার আগে existing rows read-only inspect। Valid bank/mobile-money account ব্যবহার চালু থাকবে। Historical inactive account reversal ভুলভাবে আটকালে correction ভাঙতে পারে; নতুন posting আর historical reversal-এর নিয়ম আলাদা যাচাই দরকার।

### ERP-04 — Cached idempotency result-এর আগে authorization হয় না — High, P0

**প্রমাণ:** G12। Nonmember user একই shop ID ও বিদ্যমান idempotency key দিলে পুরোনো sale-এর ID, invoice number ও amount/cost/profit result পায়। Fixture-এ ১ unit × ৳২০-এর cached result ফেরত এসেছে। Key ও shop ID জানা লাগছে; arbitrary key discovery বা production leak দাবি করা হচ্ছে না।

**Root cause:** `post_sale`-এ `idempotent_hit` membership guard-এর আগে return করে; অন্য posting/edit path-এ একই pattern আছে।

**Fix:** cache hit দেওয়ার আগেই caller/shop authorization; request operation ও payload compatibility check; concurrency-এর জন্য atomic key ownership আলাদাভাবে সমাধান। Successful original request-এর legitimate retry সচল রাখতে হবে, এমনকি পরে period close হলে retry result-এর policy স্পষ্ট করতে হবে। G12 এবং S20 দুটোই পাস করতে হবে।

### ERP-05 — Trading backup restore UUID error — High, P1; migration-এর পূর্বশর্ত

**প্রমাণ:** G10। ১০×৳১০ purchase এবং ২-unit return-এর exported file empty synthetic shop-এ restore করলে `invalid input syntax for type uuid`। Error-এ থাকা `19` synthetic numeric row ID। Expected: সম্পূর্ণ সম্পর্কসহ restore বা আগে থেকেই বোধ্য validation failure।

**Root cause:** `36_restore_shop_data.sql:41`-এর `_restore_map` তৈরি করার loop audit_log বাদে প্রতিটি `id` UUID ধরে। `inventory_movements` ও `cash_ledger`-এর ID bigint। Data insertion পর্যন্ত পৌঁছানোর আগেই mapping ভাঙে।

**Fix:** schema অনুযায়ী UUID identity remap এবং bigint identity generation আলাদা করা; FK/polymorphic references preserve; atomic restore ও rollback বজায় রাখা। Amount পুনর্গণনা করে ইতিহাস বদলানো যাবে না। ID remap ভুল হলে children ভুল parent পেতে পারে। Full export→empty restore→ledger/lot/payment/audit comparison ছাড়া ready বলা যাবে না।

### ERP-06 — Auto backup নিজস্ব online restore-এ গ্রহণযোগ্য নয় — High, P1

**প্রমাণ:** UI03। `runAutoBackupIfNeeded` আসল function চালিয়ে generated file নিজস্ব import routing-এ দিলে `legacy_rejected`; expected `server_restore`। File `version:1`; online restore `format_version:2` চায়।

**Root cause:** manual export server export ব্যবহার করে; scheduled export এখনো `buildBackupPayload` local legacy shape ব্যবহার করে (`frontend/modules/backup.js:375`, `:634`)।

**Fix:** online scheduled backup-ও authoritative server payload নেবে; successful export/write-এর পরেই last-backup date। Offline legacy file-কে restorable online backup বলে চিহ্নিত করা যাবে না। Native/browser download behavior রাখতে হবে। Network failure, canceled write, full roundtrip ও UI03 regression লাগবে।

### ERP-07 — Backup-এ return settlement offsets অনুপস্থিত — High, P1

**প্রমাণ:** G09। Source-এ ৳২০ return credit settle করার ১টি `party_bill_offsets` row আছে; exported payload-এ ০টি। `37_export_the_reasons.sql:21` ও restore table list migration64-এর নতুন relationship বহন করে না।

**Expected:** কোন return কোন bill-এর কত টাকা মেটাল তা exactভাবে ফিরে আসা। Restore trigger আবার অনুমান করে allocation করলে history/order বদলাতে পারে। ERP-05 আগে ব্যর্থ হওয়ায় এই run-এ completed restore-এর balance drift মাপা যায়নি—শুধু relationship omission নিশ্চিত।

**Fix:** version-aware offset export/remap/restore; restore চলাকালে settlement trigger যেন duplicate বা নতুন অনুমিত offset না বানায়। পুরোনো backup compatibility স্পষ্ট রাখতে হবে। Original ও restored offset identity-map, amount, bill balance এবং dated dues তুলনা দরকার।

### ERP-08 — Purchase breakdown linked return বাদ দেয় — High, P1

**প্রমাণ:** UI01। ১০ unit/৳১০০ purchase থেকে ২ unit/৳২০ linked return হলে expected net ৮/৳৮০; function দেয় ১০/৳১০০।

**Root cause:** `frontend/calc/financial.js:775`-এ `filter(t => !isLinkedReturnTx(t))`; বর্তমান loader মূল invoice রাখে, তাই return আর অন্যভাবে কমানো হয় না। Product/category breakdown, net total ও screen-এর return-deducted বক্তব্য অসামঞ্জস্যপূর্ণ।

**Fix:** current authoritative transaction shape-এ linked return একবারই subtract; original invoice display intact; old imported netted-history record-এ double subtraction এড়ানো। Same-period, return-only later period, full/partial return এবং original-invoice fixture দরকার।

### ERP-09 — Purchase report header discount বাদ পড়ে — Medium, P1

**প্রমাণ:** UI02। Line total ৳১০০ ও header discount ৳১০ হলে expected net ৳৯০; aggregator ৳১০০ দেয়।

**Root cause:** `buildPurchaseReportAggregates` `t.total` যোগ করে, `docBillDiscount` বিয়োগ করে না; loader line total ও header discount আলাদাভাবে দেয়। Line discount-এর কিছু পথ কাজ করলেও header discount path আলাদা।

**Fix:** bill discount একবার গণনা এবং product/category share exact করা; purchase cash/party balance বদলানোর দরকার নেই। বহু line-এ header discount বারবার subtract হওয়ার regression ঠেকাতে হবে। UI02, multi-line bill, mixed line/header discount ও return coverage দরকার।

### ERP-10 — Product sales revenue invoice-এর সঙ্গে ১ পয়সা মেলে না — Medium, P2

**প্রমাণ:** G05। তিনটি ৳১ line থেকে bill discount ৳০.০১: invoice revenue ৳২.৯৯, product summary ৳৩.০০।

**Root cause:** `42_product_sales.sql` ও `financial.js:693` প্রতিটি discount share আলাদাভাবে round করে। SQL comment-এ পুরোনো deliberate tolerance নথিভুক্ত আছে। কিন্তু এখন return-এর cumulative-cent allocation অন্য নিয়ম ব্যবহার করে; পুরো returned bill-এর product revenue-তেও residual থাকার সম্ভাবনা তৈরি হয়।

**Fix:** অনুমোদিত একটিমাত্র deterministic cent-allocation rule invoice/return/product report-এ ব্যবহার। মূল invoice discount/value থাকবে; allocation বদলালে per-product historical profitability বদলাতে পারে—এটি report correction হিসেবে স্পষ্ট করতে হবে। ৩-line ও বহু-line/full-return sum tests দরকার।

### ERP-11 — Purchase discount allocation lot value বাড়ায় — Medium, P2

**প্রমাণ:** G06। তিনটি ৳১ line, discount ৳০.০১; payable ঠিক ৳২.৯৯, lot stock value ৳৩.০০।

**Root cause:** effective `post_purchase`, `50_import_allows_history.sql:119`, প্রতিটি proportional discount/freight share স্বাধীনভাবে round করে; সব share-এর যোগফল header amount-এর সমান করার remainder logic নেই। প্রভাব valuation এবং পরের COGS/profit।

**Fix:** discount/freight cents cumulative allocation, তারপর unit cost নির্ণয়। পুরোনো posted lot cost blanket rewrite নয়। ভুল পরিবর্তনে existing COGS পুনর্লিখিত হতে পারে। Equal/unequal lines, freight+discount এবং downstream sale tests দরকার। ERP-12 আলাদা precision issue; এটি ঠিক করলেই সেটি ঠিক হবে না।

### ERP-12 — চার decimal lot unit cost থেকে exact total হারায় — Medium, P2

**প্রমাণ:** G07। ৩০০×৳১ − ৳২০০ discount = ৳১০০ stock cost; stored rate ০.৩৩৩৩ × ৩০০ → ৳৯৯.৯৯। Payable ৳১০০।

**Root cause:** exact landed amount ভাগ করে ৪ decimal unit rate রাখা, পরে `v_stock_value` সেই rate থেকে total বানায়। Quantity/price scale অনুযায়ী পার্থক্য জমতে পারে; শুধু দুই-decimal display বদলালে ঠিক হবে না।

**Fix:** lot-এর exact cost basis ও cumulative consumption/residual policy নির্ধারণ অথবা অনুমোদিত bounded rounding adjustment। এটি valuation policy/schema-সংবেদনশীল; রিপোর্ট অনুমোদনের পরে আলাদা ছোট design review দরকার। Existing history/COGS preservation, split sale, partial return, final lot exhaustion পরীক্ষার শর্ত।

### ERP-13 — একাধিক account-এর opening summary-তে হারায় — Medium, P2, conditional scope

**প্রমাণ:** G11। Cash opening ৳১০০০ + bank opening ৳৫০০; account-specific balance sum ৳১৫০০, `business_snapshot.cash_in_hand` ৳১০০০।

**Root cause:** `39_cash_summary.sql:67`-এর `opening_cash_on` shop-এর একটি opening row `LIMIT 1` দিয়ে নেয়, কিন্তু movement shop-wide aggregate করে। Multi-account opening এবং movement scope মেলে না।

**Fix:** যদি summary সব liquid accounts বোঝায়, account-by-account anchor নিয়ে aggregate; যদি শুধুই drawer বোঝায়, opening ও movement দুটোই drawer-scoped করে bank আলাদা দেখানো। বর্তমান frontend সাধারণত default drawer ব্যবহার করে; একাধিক bank UI/transfer workflow সম্পূর্ণ যাচাই হয়নি। Single-drawer historical totals বজায় রেখে different-date/same-date openings ও transfers পরীক্ষা দরকার।

## ৬. Business-policy সিদ্ধান্ত ও অযাচাইকৃত ঝুঁকি

**POL-01 — Advance accounting; G08-এ পরিমাপ করা অমিল।** নতুন shop-এর cash ৳১০০০। Customer advance ৳৫০ নিলে cash হয় ৳১০৫০ এবং unallocated payment ৳৫০; business worth-ও ৳১০৫০ হয়। Economic net-assets অর্থে worth হওয়া উচিত ৳১০০০, কারণ ৳৫০ customer obligation। তবে বর্তমান source comment স্পষ্টভাবে due-summary থেকে advance বাদ দেওয়ার পুরোনো সিদ্ধান্ত দেখায়। তাই এটিকে নিঃশর্তভাবে নতুন accounting policy চাপিয়ে ঠিক করা যাবে না। সিদ্ধান্ত দরকার: advance backend-এ নিষিদ্ধ হবে, নাকি পৃথক directional customer/supplier advance account ও worth reconciliation সমর্থন করবে। শুধু screen-এ amount লুকানো গ্রহণযোগ্য নয়।

**RISK-01 — Concurrent duplicate request।** `idempotent_hit` পড়ে কাজ শুরু হয়; শেষে key insert `ON CONFLICT DO NOTHING`। দুই request আগে একই key miss করলে document-number lock পরে serialize করলেও key পুনরায় যাচাই হয় না। Sequential retry S20 পাস; true simultaneous retry পরীক্ষা হয়নি। Atomic claim/locking ও operation/payload matching যাচাইয়ের জন্য multi-session PostgreSQL দরকার।

**RISK-02 — Concurrent cash out।** Selected spend functions balance পড়ে পরে ledger লেখে; সবার জন্য common cash-account lock দেখা যায়নি। FIFO stock lots এবং payment bills-এ row lock আছে, কিন্তু তা সব cash document type-কে serialize করে না। উদাহরণ: ৳১০০ drawer থেকে একসঙ্গে ৳৮০ expense ও ৳৮০ supplier payment—দুটো আগে balance পড়লে ঝুঁকি। Dynamic reproduction হয়নি; confirmed loss বলা হচ্ছে না।

**RISK-03 — History restatement।** বর্তমান reversal original business_date-এ compensating movement লেখে; reports reversed document সব cutoff থেকে বাদ দেয় (`40_ledger_as_of.sql`-এ documented)। ফলে আজ correction করলে আগের দিনের পুনরায় তৈরি report বদলাতে পারে। এটি historical revision snapshot নয়। Closed-period/current-period correction policy আগে নিশ্চিত করতে হবে।

**RISK-04 — Frontend quantity precision।** Backend fractional0.125 sale/return S31/S32 পাস। `index.html`-এর non-return entry path-এ এখনও কিছু `round2` আছে, যেখানে return path `roundQuantity` ব্যবহার করে। সব unit/entry/cart/print path browser-এ পরীক্ষা হয়নি; ৩ decimal quantity-এর end-to-end নিশ্চয়তা নেই।

**RISK-05 — Retry after response loss।** Adapter-এ optional action key না দিলে নতুন key হয়। একই request transport retry বনাম user আবার Save চাপার lifecycle আলাদা; হারানো response-এর পরে persistent action-key continuity যাচাই বাকি।

**RISK-06 — Historical/imported records।** `known-differences.md`-এ পুরোনো folded return, date offset এবং rounding exception নথিভুক্ত আছে। বর্তমান live data পুনরায় যাচাই করা হয়নি। নতুন fixture-এর netting rule পুরোনো imported shape-এ অন্ধভাবে প্রয়োগ করা যাবে না।

**RISK-07 — Restore-এর পরবর্তী বাধা।** UUID failure প্রথম blocker। এটি সরালেই সম্পূর্ণ restore সঠিক হবে বলা যায় না: generated/serial columns, base-unit trigger, offset settlement order, existing seed data, audit identity এবং checksum handling একসঙ্গে roundtrip করতে হবে।

স্থানীয় shell-এ `psql`, `postgres`, `initdb`, `docker` command পাওয়া যায়নি। PGlite এক session; Promise দিয়ে parallel call চালিয়ে সেটিকে বাস্তব concurrent transaction test বলা হয়নি। কোনো production credential বা installation অনুমান করা হয়নি।

## ৭. Independent calculation coverage

সম্পূর্ণ per-check expected/actual sheet সংযুক্ত। প্রধান sequence-গুলোর ফল:

| Sequence | স্বাধীন হিসাব | ফল |
|---|---|---|
| Cash sale | opening stock২০@১০; sell৫@২০ → stock১৫, cash+১০০, COGS৫০, profit৫০ | S01 PASS |
| Paid sales return | উপরের sale থেকে২ ফেরত/refund৪০ → stock১৭, net revenue৬০, COGS৩০ | S02 PASS |
| Credit ও দুই receipt | sale১০০ − receipt৪০ − receipt২০ = due৪০ | S03/S04 PASS |
| Payment reversal + return | receipt২০ reverse → due৬০; return২০ → due৪০ | S07/S08 PASS |
| Supplier credit + return | purchase১০০ − return২০ = payable৮০ | S09/S10 PASS |
| Partial supplier sequence | purchase১০০০০ − initial৬০০০ − later২০০০ − return১০০০ = payable১০০০ | S11/S12/S14 PASS |
| Paid/returned bill edit | child dependencies থাকলে reject; state ও table counts অপরিবর্তিত | S05/S06/S13/S15 PASS |
| Posted quantity/price edit | ৫×২০ থেকে৪×২৫; revenue১০০, COGS৪০ | S16 PASS |
| Remove line | ২×২০ + ৩×৩০ থেকে দ্বিতীয় line বাদ → revenue৪০ | S25 PASS |
| Multi-step returns | sold৫ − return২ − return১; পরে শেষ return reverse | S22–S24 PASS |
| Multiple discounts | ৫×২০ − line১০ − bill৫ = ৮৫; full return৮৫ | S26/S27 PASS |
| Freight | goods১০০ − discount১০ =৯০; cash৪০+freight২০; due৫০; stock cost১১০ | S28 PASS |
| FIFO | ২০@১০ + ৫@৩০ = COGS৩৫০; remaining৫@৩০=১৫০ | S29 PASS |
| Date cutoff | ২৬ তারিখ return-এর আগে ২৫ তারিখের due/value১০০ থাকে | S30 PASS |
| Decimal quantity | ০.১২৫×২০=২.৫০; cost১.২৫; full return restores | S31/S32 PASS |
| One payment, multiple bills | bill৪০ ও৬০; payment৭০ → allocations৪০+৩০; payment edit৫০ → due৫০ | S33/S34 PASS |
| Stock loss ও expense | sales profit৫০ − damage২০ − expense৭ = net২৩ | S21 PASS |
| Failed operation | প্রথম line consume করার পর দ্বিতীয় line insufficient stock → পুরো operation rollback | S18 PASS |
| Delete/retry/excess refund | hard delete rejected, same-key sequential retry once, refund৩০ on return২০ rejected | S19/S20/S35 PASS |

যা করা হয়নি: multi-session concurrency, real timeout/retry browser sequence, VAT/tax policy, physical stock count, production transaction reconciliation, actual bank transfer UI, সব invoice/export layout, সব device/browser, full successful backup roundtrip। Product/customer/supplier master data creation fixture-এ হয়েছে; barcode/POS/peripheral usability exhaustive test নয়। এই সীমাগুলোকে PASS হিসেবে গণনা করা হয়নি।

## ৮. অগ্রাধিকারভিত্তিক remediation plan

| ধাপ | কাজ | নির্ভরতা ও গ্রহণের শর্ত |
|---|---|---|
| P0-1 | ERP-01–04: negative input, write-role, account ownership, retry authorization | প্রথমে local checkpoint; current valid workflows ও nonmember/viewer rejection; atomic failure state unchanged |
| P1-1 | ERP-05–07: full restore, scheduled backup format, offset preservation | Migration বা production repair-এর আগে disposable full backup roundtrip; UUID/serial/FK/offset/ledger comparisons |
| P1-2 | ERP-08/09: purchase return ও discount report | Core bill values বজায় রেখে report aggregates ঠিক; legacy import compatibility fixture |
| P2-1 | ERP-10/11: deterministic discount/freight allocation | এক rule invoice/report/return-এ; cent sum এবং subsequent COGS tests |
| P2-2 | ERP-12, POL-01, ERP-13: exact lot cost, advance, multi-account semantics | আগে valuation/advance/account reporting policy নিশ্চিত; তারপর ছোট scoped schema/report change |
| P2-3 | RISK-01/02/05: concurrency ও retry lifecycle | Real disposable multi-session PostgreSQL; cash/stock/bill duplicate/failure assertions |
| P3 | Error wording, unsupported backup explanation, display precision | Financial fixes স্থিতিশীল হওয়ার পরে; unrelated redesign নয় |

প্রতিটি code fix-এর আগে বর্তমান modified/untracked files-সহ local checkpoint নিতে হবে। নতুন regression-এ আগে ব্যর্থতা ধরে রাখতে হবে; fix-এর পরে তা পাস করতে হবে। পুরোনো ২২টি test এবং affected নতুন fixtures চালাতে হবে। Generated build বা সব test প্রতিবার অকারণে পুনরাবৃত্তি নয়; সংশ্লিষ্ট কাজ পাসের পরে final integrated check।

Production-এর জন্য আলাদা gate: read-only installed definition/migration inventory → applicable forward migration review → verified restorable backup → staging → explicit production authorization। 64/65/66/67/68 বা 94–98 অন্ধভাবে চালানো যাবে না; local SQL-তে পরিবর্তন মানেই live server পরিবর্তন নয়।

## ৯. পরিবর্তনের প্রভাব ও data repair

ERP-01–04 নতুন invalid/unauthorized request আটকাবে; existing valid financial totals বদলানোর উদ্দেশ্য নেই। ERP-05–07 operational recovery ও history preservation ঠিক করবে। ERP-08–11 রিপোর্ট ও নতুন allocation-এর হিসাব বদলাবে; original document amount এবং existing recorded cash receipt অকারণে rewrite করা যাবে না। ERP-12 valuation representation বদলাতে পারে, তাই historical COGS preservation আলাদা acceptance condition। Advance ও multi-account policy অনুমোদন ছাড়া silently netting করা যাবে না।

কোনো real record corrupt হয়েছে কি না এই audit থেকে বলা যায় না। Read-only discrepancy query দিয়ে negative-cash দ্বারা অতিরিক্ত party bill, cross-shop account reference, ledger/lot gap, missing offset, unsupported backup এবং report discrepancy শনাক্ত করতে হবে। Repair migration ও historical-data correction আলাদা কাজ; blanket recalculation অনুমোদিত নয়।

## ১০. ক্ষেত্রভিত্তিক readiness

| ক্ষেত্র | মূল্যায়ন |
|---|---|
| Frontend correctness | Purchase aggregate এবং scheduled backup-এ নিশ্চিত সমস্যা; পুরো browser/invoice verification বাকি |
| Backend business logic | Standard sequences পাস; negative cash ও cached authorization gap আছে |
| Database integrity | Direct parent FK ও rollback কাজ করেছে; cross-shop account relation ঢুকেছে; backup mapping অসম্পূর্ণ |
| Accounting | সাধারণ cash/credit/returns সঠিক fixture-এ; discount/valuation ও advance worth discrepancy আছে |
| Inventory | FIFO ও stock movements পরীক্ষায় মিলে; lot monetary residual এবং actual physical reconciliation বাকি |
| Lifecycle/reversals | Dependency refusal ও atomic correction ভালো; concurrent behavior ও historical-policy সীমা আছে |
| Reporting/reconciliation | Purchase return/discount, product cents এবং multi-account opening mismatch পুনরুৎপাদিত |
| Automated coverage | আগে২২ PASS; নতুন৫১ check-এ৩৫ PASS/১৬ mismatch; এটি exhaustive certification নয় |
| Operational reliability | সাধারণ exported backup restore ব্যর্থ; scheduled file online restore-এ rejected; production recovery নিশ্চিত নয় |

**চূড়ান্ত audit readiness: Not Ready।** Phase 5-এর নতুন application fixes এই প্রতিবেদনের repair plan অনুমোদনের পরে হবে। Phase 6 final acceptance এখনও হয়নি। এই প্রতিবেদন audit-এর উপলব্ধ code ও isolated execution অংশ সম্পন্ন করেছে; live-data এবং concurrency acceptance খোলা আছে।
# ২৭ অক্টোবর ২০২৬ — পরবর্তী সংশোধনের অবস্থা

এই সংযোজন মূল audit findings মুছে দিচ্ছে না। Local migration 69–73-এর পরে 74_invoice_settlement.sql যোগ হয়েছে। Sale/purchase invoice preview এখন database RPC থেকে original total, posting-time payment, later payment allocation, ওই bill-এ applied return credit এবং current due নেয়। সংযোগ/RPC ব্যর্থ হলে verified invoice print বন্ধ থাকে। Original line-এর linked return quantity/amount note বজায় আছে। Settlement-এর oldest-first policy পরিবর্তন করা হয়নি।

৬৮টি acceptance check পাস; নতুন regression-এ invoice fetch failure, shop switch ও modal close-এর পরে stale response পরীক্ষা রয়েছে। Deployment inventory ও reconciliation SQL disposable database-এ চালানোর test যোগ হয়েছে। Supabase-এ কোনো migration apply করা হয়নি।

Migration ক্রম, backup, staging acceptance ও production gates: [২৭ অক্টোবর rollout নির্দেশনা](supabase-rollout-2026-10-27-bn.md)। Live schema inventory, actual-data reconciliation, multi-session concurrency এবং full browser acceptance এখনও বাকি; production-ready ঘোষণা নয়।

