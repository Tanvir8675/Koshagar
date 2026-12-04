# Release প্রস্তুতি — ৩০ অক্টোবর ২০২৬

## Release স্থগিত
User-এর নির্দেশ অনুযায়ী সব বাকি functionality ও verification শেষ হওয়ার আগে rollout নয়। নিচের deployment ধাপ ভবিষ্যতের পরিকল্পনা। নতুন local migration 78 loan-reversal constraint fix staging/browser verification-এর অপেক্ষায় আছে; এখন live-এ চালাবেন না।

## বর্তমান অবস্থা
- Ajad live allocation repair সফল; live reconciliation-এর পাঁচটি finding array খালি। User app-এ ৳৪,৩০৯.৮০ মিলিয়েছেন। এই নির্দিষ্ট incident বন্ধ।
- Fresh business backup-এর local PostgreSQL copy-তে migrations 64–77, reconciliation preservation, transaction/backup/freight tests পাস। Auth/Storage platform restore পরীক্ষার অন্তর্ভুক্ত নয়।
- `npm.cmd run build` সফল। Built/obfuscated frontend দিয়ে anonymous login এবং slow startup browser tests: 2 passed, কোনো page error নেই। Test-এর external network requests blocked ছিল; এটি authenticated live workflow test নয়।
- Build file hashes: `release-build-manifest-2026-10-30.json`। আবার build করলে manifest-ও নতুন করতে হবে।
- নতুন frontend deploy হয়নি; live-এ পুরো 64–77 rollout হয়নি।

## পরবর্তী deployment ধাপ
1. Deployment window-তে writes pause; live schema preflight ও reconciliation আবার সংগ্রহ। কাজ চলতে থাকলে পুরোনো backup-কে current snapshot ধরা যাবে না—fresh backup নিতে হবে।
2. Reviewed migration files 64–77 সংখ্যার ক্রমে apply করতে হবে। 75 live-এ আগেই ছিল; reviewed create-or-replace definition-ই ব্যবহার করতে হবে। 69-এর পরে 66/68 আলাদা করে পুনরায় চালানো যাবে না: public wrappers overwrite হওয়ার ঝুঁকি আছে। Error হলে পরের file চালানো যাবে না।
3. Post-migration reconciliation pre-deployment snapshot-এর সঙ্গে মিলাতে হবে। Ajad repair আবার চালানো যাবে না। Synthetic smoke tests live-এ নয়।
4. একই verified build `frontend/dist` deploy; পুরোনো code ও নতুন DB-এর মাঝের সময়ে writes বন্ধ থাকবে। Offline last-synced viewing ও timestamp banner ইচ্ছাকৃত আচরণ—অপরিবর্তিত।
5. Login/read-only screens, Ajad due, stock/report figures, cached offline viewing এবং refresh/reconnect যাচাইয়ের পরে writes resume।

## সীমা
Real Supabase committed-payment lost-response browser verification এখনও সম্পন্ন হয়নি; local PostgreSQL commit/recovery এবং browser interception পরীক্ষার প্রমাণ আলাদা। Full combinatorial edge-case coverage বা 100% error-free দাবি করা হচ্ছে না। Expanded return notes, invoice-ID search, return navigation deferred আছে।
