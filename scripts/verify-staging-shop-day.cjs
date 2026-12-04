// Staging QA shop only. A practical shop day, done entirely through the screen,
// then checked three ways at the end of the day: hand math, the database, and
// what the screens show. Everything is undone afterwards.
// Start (QA baseline): cash 141; 5 widgets @10 (value 50); QA Customer owes 29;
// QA Supplier is owed 70.
//  1. Buy 10 @12 from QA Supplier, pay 60 now     cash  81  owed 130  stock 15 (value 170)
//  2. Cash sale, 5 @20 = 100 (cost 5 x 10 = 50)     cash 181            stock 10 (value 120)
//  3. Credit sale to QA Customer, 3 @20 = 60,
//     20 received (cost 3 x 12 = 36)              cash 201  due 69    stock  7 (value  84)
//  4. QA Customer pays 30 of the old due          cash 231  due 39
//  5. QA Customer returns 1 from sale 3 (20):
//     the due is settled first, no cash           cash 231  due 19    stock  8 (value  96)
//  6. Tea and snacks, expense 25                  cash 206
//  7. Pay QA Supplier 50                          cash 156  owed  80
// End of day: cash 156, customers owe 19, supplier owed 80, stock 8 worth 96.
// Profit today: revenue 100 + 60 - 20 = 140; cost 50 + 36 - 12 = 74; gross 66.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/shop-day-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
const BASE={qty:5,value:50,cash:141,receivable:29,payable:70};
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 const ready=async()=>{await p.waitForFunction(()=>typeof runEngineCommand==='function'&&window.ACTIVE_SHOP_ID&&window.KoshApi&&typeof data!=='undefined'&&Array.isArray(data.transactions),null,{timeout:60000});await p.waitForTimeout(2500);
  assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);};
 await p.reload();await ready();
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID,c2=n=>Math.round(n*100)/100;
  const[s,c,d]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  const side=k=>c2(d.filter(x=>x.direction===k).reduce((a,x)=>a+Number(x.balance),0));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:side('receivable'),payable:side('payable')};
 });
 const profit=()=>p.evaluate(async t=>(await KoshApi.rpc('profit_summary',{p_shop:ACTIVE_SHOP_ID,p_from:t,p_to:t}))[0],today);
 const dialog=p.locator('#actionResultDialog');
 const close=async()=>{for(let i=0;i<5&&await dialog.isVisible();i++){await dialog.getByRole('button',{name:'OK',exact:true}).click();await p.waitForTimeout(400);}};
 const ok=async step=>{await expect(dialog).toBeVisible({timeout:45000});const k=await dialog.getAttribute('data-kind');const t=(await dialog.innerText()).replace(/\s+/g,' ');await close();
  assert.equal(k,'success',step+': '+t);log('  ',step,'->',t.slice(0,120));};
 const expectBooks=async(step,want)=>{const s=await snap();log(step,JSON.stringify(s));assert.deepEqual(s,{...BASE,...want},step);};
 const today=await p.evaluate(()=>todayStr());
 const pick=async()=>{await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();};
 const entry=async btn=>{await close();await p.evaluate(()=>{try{clearEntryBill();clearEntryDraft();}catch{}});await p.locator('#nav-entry').click();await p.locator(btn).click();await p.locator('#eDate').fill(today);await p.locator('#eDate').press('Tab');};
 await close();
 await expectBooks('Start',{});
 const profit0=await profit();log('Profit before the day',JSON.stringify(profit0));
 // Everything posted from here is undone at the end.
 const since=await p.evaluate(async()=>(await KoshApi.rpc('shop_cash',{p_shop:ACTIVE_SHOP_ID}))&&new Date(Date.now()-120000).toISOString());

 // 1. Morning purchase.
 await entry('#btnBuy');await pick();await p.locator('#eQty').fill('10');await p.locator('#ePrice').fill('12');
 await p.locator('#eSupplier').fill('QA Supplier');await p.locator('#eSupplierPhone').fill('01700000001');await p.locator('#eSupplierPhone').press('Tab');await p.waitForTimeout(300);
 await p.locator('label.toggle-switch:has(#isPartialPay)').click();await p.locator('#eSupplierPaid').fill('60');
 await p.locator('#saveBtn').click();await ok('1 purchase');
 await expectBooks('1. after the purchase',{cash:81,payable:130,qty:15,value:170});

 // 2. Walk-in cash sale.
 await entry('#btnSale');await pick();await p.locator('#eQty').fill('5');await p.locator('#ePrice').fill('20');
 await p.locator('#saveBtn').click();await ok('2 cash sale');
 await expectBooks('2. after the cash sale',{cash:181,payable:130,qty:10,value:120});

 // 3. Credit sale to QA Customer.
 await entry('#btnSale');await pick();await p.locator('#eQty').fill('3');await p.locator('#ePrice').fill('20');
 await p.locator('#eSaleCustomer').fill('QA Customer');await p.locator('#eSaleCustomerPhone').fill('01700000002');await p.locator('#eSaleCustomerPhone').press('Tab');await p.waitForTimeout(300);
 await p.locator('label.toggle-switch:has(#isCreditSale)').click();await p.locator('#ePaidAmt').fill('20');
 await p.locator('#saveBtn').click();await ok('3 credit sale');
 await expectBooks('3. after the credit sale',{cash:201,receivable:69,payable:130,qty:7,value:84});
 const creditSale=await p.evaluate(()=>data.transactions.filter(t=>t.type==='sale'&&t.customerPhone==='01700000002').sort((a,b)=>new Date(b.date)-new Date(a.date))[0]);

 // 4. QA Customer pays 30 against the account ("Pay All Bills"): the oldest bill
 //    (29) is settled first and 1 goes to today's bill.
 await close();await p.locator('#nav-credit').click();await p.locator('#creditModeCustomer').click();await p.waitForTimeout(600);
 await p.getByRole('button',{name:'💰 Pay All Bills'}).first().click();await p.locator('#pmAmount').fill('30');await p.locator('#pmNote').fill('QA shop day');
 await p.locator('#payModal button[onclick="savePayment()"]').click();await ok('4 customer payment');
 await expectBooks('4. after the customer pays 30',{cash:231,receivable:39,payable:130,qty:7,value:84});

 // 5. QA Customer returns 1 from the credit sale.
 await entry('#btnSaleReturn');await p.locator('#linkedTxSearch').fill(creditSale.billId);await p.locator('#linkedTxResults > div').first().click();
 await p.locator('#eQty').fill('1');await p.locator('#eReturnReason').fill('QA shop day');await p.locator('#saveBtn').click();await ok('5 return');
 await expectBooks('5. after the return',{cash:231,receivable:19,payable:130,qty:8,value:96});

 // 6. Expense.
 await close();await p.locator('#nav-dashboard').click();await p.waitForTimeout(500);
 await p.locator('#expenseAmount').fill('25');await p.locator('#expenseNote').fill('QA shop day tea');await p.locator('#expenseSaveBtn').click();await ok('6 expense');
 await expectBooks('6. after the expense',{cash:206,receivable:19,payable:130,qty:8,value:96});

 // 7. Pay the supplier 50.
 await close();await p.locator('#nav-credit').click();await p.locator('#creditModeSupplier').click();await p.waitForTimeout(600);
 const sid=await p.evaluate(()=>(data.supplierCredits||[]).filter(c=>!c.isLoan&&c.supplierPhone==='01700000001'&&getSupplierDue(c)>0.001).sort((a,b)=>new Date(a.date)-new Date(b.date))[0]?.id);
 await p.locator(`button[onclick="openSupplierPayModal('${sid}')"]`).first().click();await p.locator('#supPmAmount').fill('50');
 await p.locator('#supPayModal button[onclick="saveSupplierPayment()"]').click();await ok('7 supplier payment');

 // ---- End of day: hand math = database ----
 const END={cash:156,receivable:19,payable:80,qty:8,value:96};
 await expectBooks('END OF DAY (database)',END);
 const profit1=await profit();log('Profit after the day',JSON.stringify(profit1));
 const d=k=>Math.round((Number(profit1[k])-Number(profit0[k]))*100)/100;
 assert.deepEqual({revenue:d('net_revenue'),cost:d('net_cost'),profit:d('profit')},{revenue:140,cost:74,profit:66});
 log('PASS: database = hand math. Cash 156, customers owe 19, supplier owed 80, stock 8 worth 96; revenue 140, cost 74, profit 66');

 // ---- End of day: the screens show the same ----
 await p.reload();await ready();await close();
 const pageText=async(nav,extra)=>{await close();await p.locator(nav).click();if(extra)await p.locator(extra).click();await p.waitForTimeout(1500);return (await p.locator('.page.active').innerText()).replace(/\s+/g,' ');};
 const dash=await pageText('#nav-dashboard');
 assert.match(dash,/Cash in Hand[^৳]{0,60}৳\s?156\b/i,'dashboard cash in hand');
 const credit=await pageText('#nav-credit','#creditModeCustomer');
 assert.match(credit,/TOTAL CUSTOMER DUE ৳19\b/i);assert.match(credit,/TOTAL SUPPLIER DUE ৳80\b/i);
 const stock=await pageText('#nav-stock');
 assert.match(stock,/TOTAL INVENTORY VALUE ৳96\b/i);assert.match(stock,/QA Test Widget.{0,80}Stock: 8\b/);
 await close();await p.locator('#nav-report').click();await p.locator('#rDate').fill(today);await p.locator('#rDate').press('Tab');await p.locator('#rTabSale').click();await p.waitForTimeout(2500);
 const report=(await p.locator('.page.active').innerText()).replace(/\s+/g,' ');
 log('Report (sale tab, today):',report.slice(0,700));
 await p.screenshot({path:'qa_output/shop-day-report.png',fullPage:false});
 log('PASS: the dashboard (cash 156), credit page (19 / 80) and stock page (8, worth 96) all show the database figures');

 // ---- Undo the whole day, newest first ----
 const sinceQ=encodeURIComponent(since);
 const del=async(tab,kind,search,id)=>{await close();await p.locator('#nav-report').click();await p.locator('#rDate').fill(today);await p.locator('#rDate').press('Tab');
  await p.locator(tab).click();await p.locator(search).fill('');if(await p.locator(`#rTxKind_${kind}_all`).count())await p.locator(`#rTxKind_${kind}_all`).click();
  await p.locator(`button[onclick="deleteTx('${id}')"]:visible`).click();await p.locator('#appConfirmOkBtn').click();await ok('undo '+kind);};
 const posted=(table,lt,fk)=>p.evaluate(async([table,lt,fk,sinceQ])=>{const docs=await KoshApi.selectAll(table,'shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&created_at=gte.'+sinceQ+'&select=id');
  const out=[];for(const d of docs)for(const l of await KoshApi.select(lt,fk+'=eq.'+d.id+'&select=id'))out.push(l.id);return out;},[table,lt,fk,sinceQ]);
 // Payments (supplier, then customer).
 for(const [type] of [['supplier'],['customer']]){
  const ids=await p.evaluate(async([sinceQ,type])=>(await KoshApi.selectAll('payments','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&created_at=gte.'+sinceQ+'&direction=eq.'+(type==='supplier'?'out':'in')+'&select=id')).map(x=>x.id),[sinceQ,type]);
  for(const id of ids){const row=await p.evaluate(([id,type])=>paymentRowsForType(type).find(r=>String(r.paymentId||r.id)===String(id))?.id,[id,type]);
   await close();await p.evaluate(([row,type])=>{deletePaymentEntry(row,type);},[row,type]);await p.locator('#appConfirmOkBtn').click();await ok('undo '+type+' payment');}
 }
 // Expense.
 const expIds=await p.evaluate(()=>(data.extraExpenses||[]).filter(e=>/QA shop day/.test(e.note||'')).map(e=>String(e.id)));
 for(const id of expIds){await close();await p.locator('#nav-dashboard').click();await p.evaluate(id=>{deleteExtraExpense(id);},id);
  try{await p.locator('#appConfirmOkBtn').waitFor({state:'visible',timeout:3000});await p.locator('#appConfirmOkBtn').click();}catch{}await ok('undo expense');}
 for(let ls;(ls=await posted('returns','return_lines','return_id')).length;)await del('#rTabSale','sale','#rSaleTxSearch',ls[0]);
 for(let ls;(ls=await posted('sales','sale_lines','sale_id')).length;)await del('#rTabSale','sale','#rSaleTxSearch',ls[0]);
 for(let ls;(ls=await posted('purchases','purchase_lines','purchase_id')).length;)await del('#rTabPurchase','purchase','#rPurchTxSearch',ls[0]);
 await expectBooks('After undoing the day',{});
 log('PASS all: a full shop day through the screen matches hand math, the database and every screen; undone to baseline');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
