# পরবর্তী UI কাজ — user-এর নির্ধারিত priority

আগে চলমান database/transaction reliability ও production-readiness যাচাই শেষ করতে হবে। নিচের কাজগুলো user এখন করতে বলেননি; পরে করতে বলেছেন।

1. Transaction-এর return note-এ returned quantity, returned amount, remaining quantity ও remaining amount স্পষ্টভাবে দেখানো। Invoice preview-এ থাকা breakdown-এর সঙ্গে scope/rounding মিলাতে হবে।
2. Search box-গুলোতে displayed invoice ID দিয়ে search করা যায় না—stored number এবং displayed INV-PUR/INV-SEL format দুটো মিলিয়ে পরীক্ষা ও সংশোধন।
3. Report-এ মূল transaction-এর নিচে return bill থাকায় খুঁজে পাওয়া কঠিন—return record আলাদাভাবে খুঁজে পাওয়ার ব্যবস্থা, মূল bill-এর link বজায় রেখে।

এই তালিকা record করা হয়েছে; এই ধাপে ওই UI পরিবর্তনগুলো করা হচ্ছে না।
