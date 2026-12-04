# Staging browser transaction যাচাই

অবস্থা: pending। Browser-control helper `native pipe unavailable` হওয়ায় agent logged-in browser চালাতে পারেনি। Local frontend regression 20/20 পাস; এটি browser end-to-end test-এর বিকল্প নয়।

শুধু `http://127.0.0.1:4174/`-এর STAGING TEST banner-সহ app ব্যবহার করুন, project `pntsyrtjjpdfdswxbufb`। নতুন আলাদা test shop নিন; restored original shop-এর bill ব্যবহার করবেন না। নিচের fixture-এর opening cash ও stock শূন্য, discount/extra cost শূন্য, এবং customer/supplier আলাদা নতুন party রাখুন।

| ধাপ | কাজ | প্রত্যাশিত ফল |
|---|---|---|
| 1 | নতুন test product 10 PCS × ৳10 purchase, paid 0 | Stock 10, value 100, supplier due 100 |
| 2 | 5 PCS × ৳20 sale, paid 0 | Stock 5, value 50, customer due 100 |
| 3 | Customer payment receive 40 | Customer due 60, cash 40 |
| 4 | ওই sale থেকে 1 PCS return, cash refund 0 | Return amount 20, customer due 40, stock 6/value 60 |
| 5 | Customer payment receive 41 চেষ্টা | প্রত্যাখ্যান; নতুন payment/history/cash entry হবে না |
| 6 | Supplier payment 30 | Supplier due 70, cash 10 |
| 7 | ওই purchase থেকে 2 PCS return, cash refund 0 | Return amount 20, supplier due 50, stock 4/value 40 |
| 8 | Browser reload, credit/stock/report খুলুন | Customer due 40, supplier due 50, cash 10, stock 4/value 40 |
| 9 | Sale invoice preview | Original 100, initial paid 0, later paid 40, return adjustment 20, due 40 |
| 10 | Purchase invoice preview | Original 100, initial paid 0, later paid 30, return adjustment 20, due 50 |

এই browser fixture SQL rollback test-এর মতো নিজে থেকে মুছে যাবে না। Test shop স্পষ্ট নামে রাখুন। কোনো ধাপে mismatch হলে পরের mutation থামিয়ে ওই ফল সংরক্ষণ করুন। কোনো ফল না দেখে এই checklist-কে passed হিসেবে চিহ্নিত করা যাবে না।

পরবর্তী acceptance: browser edit/reversal, reload-এর পরে server state, failed network/retry এবং shop-switch isolation। Deferred return-note/search/report UI কাজ আলাদা তালিকায় আছে। Live rollout এখনও করা হয়নি।
