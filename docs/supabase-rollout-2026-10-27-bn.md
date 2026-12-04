# Supabase staging ও migration নির্দেশনা — ২৭ অক্টোবর ২০২৬

অবস্থা: local candidate; live deployment হয়নি। Live schema/version অজানা, তাই নিচের ক্রম conditional, এখনই production SQL চালানোর নির্দেশ নয়।

## আগে schema চিহ্নিত করুন

### Supabase CSV যাচাই — ২৭ অক্টোবর

পরবর্তী user-supplied reconciliation-এ stock_mismatches, invalid_lot_quantities, cross_shop_cash_accounts ও invalid_payment_allocations খালি। তবে shop `33609dce-fc4d-4030-9bf6-5d1e3defc6a8`-এ তিন bill negative: `9abc361e-7691-4e65-9826-ab94ed313ce3` = -303.80, `455a9853-849b-4a4d-a72b-539f46fef539` = -456.00, `002b66f0-78a5-4633-b30a-d084c39098be` = -740.20; মোট -1500.00। কারণ এখনও অজানা; overpayment/return overlap ধরে কোনো record edit করা হয়নি। `supabase-negative-bills-diagnostic.sql` দিয়ে active/reversed payment allocations, return offsets ও related-party bills পড়তে হবে। Negative balances থাকায় outstanding totals যাচাইকৃত পাওনা/দেনা হিসেবে গ্রহণ করা যাবে না। Cash ledger in/out totals-ও opening cash-সহ current cash balance নয়।

User-supplied `Supabase Snippet Untitled query.csv`-এর পাঁচটি function definition পরীক্ষা করা হয়েছে। এগুলো কেবল formatting/hash-এর পার্থক্য নয়:

- `post_return` এখনও payload-এর unit_price থেকে return amount নেয়; স্থানীয় 66-এর historical invoice pricing ও অতিরিক্ত validation নেই।
- `is_backend_session` এখনও current_user দেখে backend নির্ধারণ করে; স্থানীয় 67-এর caller/session identity correction নেই।
- `record_payment`-এ স্থানীয় 68-এর party_side scope নেই।
- `settle_return_bill`-এ পুরোনো v_source.amount/offset overwrite আচরণ আছে; স্থানীয় 64-এর current balance ও locking revision নেই।
- `restore_shop_data`-তে পুরোনো UUID mapping ও cash_accounts-before-opening_cash deletion আছে; 70-এর roundtrip fixes নেই।

আগের inventory-তে 69-এর helper, 72-এর exact-cost columns এবং 74-এর invoice RPC অনুপস্থিত। 65 ও অন্য সব prerequisite এই পাঁচটি definition দিয়ে যাচাই করা যায় না। তাই এই database-কে validated 01–68 baseline বলা যাবে না এবং সরাসরি 69 থেকে শুরু করা যাবে না।

পরবর্তী read-only ধাপ: financial reconciliation result সংগ্রহ। এরপর production backup থেকে staging restore-এ prerequisites যাচাই করে **স্থানীয় 64 → 65 → 66 → 67 → 68 → 69 → 70 → 71 → 72 → 73 → 74** candidate ক্রম পরীক্ষা করতে হবে। এটি production execution approval নয়। 64, 65, 67, 68-এ explicit BEGIN/COMMIT নেই; staging runner-এ প্রতিটি file-কে transaction দিয়ে চালাতে হবে। Existing historical offsets স্বয়ংক্রিয়ভাবে পুনরায় settle বা delete করা যাবে না।

`docs/supabase-schema-preflight.sql` কেবল read-only inventory। SQL Editor-এ সঠিক project নিশ্চিত করে চালিয়ে ফল সংরক্ষণ করুন। কোনো password, connection string বা service-role key শেয়ার করতে হবে না। Function উপস্থিত থাকা দিয়ে তার definition সঠিক বা সব migration complete প্রমাণ হয় না; inventory ও migration history মিলিয়ে baseline নিশ্চিত করতে হবে।

Baseline 01–68 নিশ্চিত না হলে 69 দিয়ে শুরু করবেন না। Missing earlier migrations আলাদা করে যাচাই করতে হবে। Existing database-এ 01 থেকে সব পুনরায় চালাবেন না। 90–99 maintenance/compatibility/reset scripts এই rollout-এর অংশ নয়।

## Backup ও staging

Production-এর পূর্ণ database backup নিন, roles/grants ও Supabase Auth-সহ restore পদ্ধতি নিশ্চিত করুন। App JSON export পূর্ণ database backup-এর বিকল্প নয়। আলাদা staging project-এ restore পরীক্ষা করুন; production credentials frontend test-এ ব্যবহার করবেন না। Backup-এ ব্যক্তিগত data থাকলে নিরাপদ স্থানে রাখুন।

01–68 baseline থাকা staging-এ প্রথমে `docs/supabase-financial-reconciliation.sql` চালিয়ে ফল সংরক্ষণ করুন। প্রথম পাঁচটি query-র nonempty result তদন্ত করতে হবে। শেষ তিনটি query আগে/পরে তুলনার baseline; এগুলো সব historical discrepancy শনাক্ত করার নিশ্চয়তা নয়।

## নির্দিষ্ট migration ক্রম

প্রতিটি file সম্পূর্ণ চালান, সফল হওয়ার পরে পরেরটি:

1. `db/postgres/69_financial_write_guards.sql`
2. `db/postgres/70_backup_roundtrip.sql`
3. `db/postgres/71_report_discount_and_cash_totals.sql`
4. `db/postgres/72_exact_inventory_cost.sql`
5. `db/postgres/73_adjustment_reversal_integrity.sql`
6. `db/postgres/74_invoice_settlement.sql`

File-গুলোর নিজস্ব transaction আছে। মাঝপথে error হলে থামুন; আলাদা statement skip করে এগোবেন না। 72/73 function-body patch করে, তাই আগে প্রয়োগ হয়েছে এমন file অন্ধভাবে আবার চালাবেন না। Failed transaction rollback এবং সফল migration history আলাদা রাখুন।

এরপর একই reconciliation SQL আবার চালান। Migration historical money/quantity rewrite করার কথা নয়। অপ্রত্যাশিত পরিবর্তন হলে staging-এ তদন্ত করুন। Frontend এবং SQL একসঙ্গে version করুন: নতুন invoice preview-এর জন্য 74 আবশ্যক; RPC unavailable হলে verified invoice print বন্ধ থাকে।

## Staging acceptance

- Customer ও supplier: bill 100, payment 40, noncash return 20 → due 40; আরও payment 40 → due 0। Invoice-এ original total, paid at posting, later payments, applied return credit ও current bill due যাচাই করুন।
- একাধিক bill-এ oldest-first settlement বজায় আছে। Linked return note এবং সেই bill-এ applied return credit আলাদা তথ্য; শুধু linked return amount বাদ দিয়ে due নির্ণয় করবেন না।
- Fully paid bill return, cash refund, return reversal, payment reversal, তিন-দশমিক quantity, discount ও freight পরীক্ষা করুন। Cash refund ও noncash credit যেন দ্বিগুণ সমন্বয় না হয়।
- দুইটি স্বতন্ত্র database connection দিয়ে একসঙ্গে same-key payment retry, ভিন্ন-key overpayment, last-stock sale এবং sale/return চালান। একটিমাত্র session-এর sequential test concurrency প্রমাণ করে না। এই পরীক্ষা এখনো pending।
- Owner write, viewer read-only, অন্য shop-এর access rejection এবং expired login যাচাই করুন।
- Staging snapshot export করে আলাদা empty test shop-এ restore করুন; exact inventory cost, return offsets, reversed payment এবং current due মিলান। Production shop-এ restore test নয়।
- Browser-এ sale/purchase invoice, original return notes, credit page, reload, print preview ও connection-failure flow যাচাই করুন। Invoice current settlement freshly fetched; original lines loaded state থেকে আসে। Concurrent external edits হলে reload করে পুনরায় খুলুন।

## Production gate ও rollback

উপরের staging result, actual-data reconciliation ও concurrency result ছাড়া production-ready ঘোষণা নয়। Production apply করার আগে reviewed backup, maintenance window, সঠিক project এবং user approval লাগবে। Maintenance-এ writes বন্ধ রেখে final backup → approved missing migrations → reconciliation → matching frontend → smoke tests → writes চালু করুন।

কোনো migration fail করলে writes বন্ধ রাখুন এবং failure record করুন। SQL definition পরিবর্তন undo করতে আন্দাজে DROP/reset চালাবেন না। Reviewed forward fix অথবা পরীক্ষিত পূর্ণ database restore ব্যবহার করুন; restore করলে backup-এর পরের writes হারাতে পারে, তাই writes বন্ধ রাখার ধাপ জরুরি।

## Local evidence (earlier checkpoint; see update below)

`node tests/erp-acceptance.cjs`: 68 acceptance checks passed (disposable PGlite; production নয়)। `node --test tests/stability.test.cjs tests/postgres.test.cjs` দিয়ে SQL এবং frontend regression চালানো হয়। PGlite বাস্তব PostgreSQL engine হলেও Supabase hosting, PostgREST/schema cache, network ও multi-session concurrency-এর বিকল্প নয়।

Known remaining work: actual deployed baseline verification, real multi-session concurrency, actual-data staging restore/reconciliation এবং full browser acceptance। Production-ready বা 100% error-free দাবি করা হয়নি।

## Updated verification checkpoint — 2026-10-27

- User-reported staging migrations 64–74 completed. Allocation repair committed in staging; subsequent reconciliation has no negative bills and unchanged stock/cash totals.
- Staging authenticated transaction smoke test passed. Browser login and the displayed stock/invoice settlement were checked with the user.
- Local acceptance coverage now passes 76 checks; PostgreSQL regression suite passes 8 tests, including backup roundtrip and rollback failures.
- Real isolated PostgreSQL concurrent payment/retry/last-stock checks are recorded in `docs/concurrency-verification-2026-10-27.md`.
- User reported staging backup roundtrip PASS: stock quantity 165, value 55, customer due 105, supplier due 100. The script retains its final ROLLBACK. Results and limits are in `docs/backup-verification-2026-10-27.md`.
- Full browser acceptance and live rollout remain outstanding. Deferred return-note/search/report UI issues are recorded separately in `docs/erp-deferred-ui-2026-10-27-bn.md`.
