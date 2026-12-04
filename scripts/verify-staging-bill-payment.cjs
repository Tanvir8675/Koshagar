// Staging QA shop only, after migration 82. The screen sends only what the user
// chose; the database computes the money. Worked by hand (exact decimals):
//  1. Cash sale 3 x 3.335 = 10.005 -> 10.01. The rate is kept as typed (4
//     decimals, as unit_price holds); the database computes the total and pays
//     it in full: cash +10.01, due 0.  (Money is whole taka in the shop, but
//     rates stay fractional so bill totals come out right.)
//  2. Cart sale 1 x 100.50, discount 1% = 1.005 -> 1.01. Net 99.49, cash +99.49.
//  3. The edit form shows the stored rate 3.335. Edit sale 1 (paid in full
//     10.01) to 2 x 4 = 8: stays paid in full, 2.01 refunded, due 0.
//  4. Credit sale 2 x 10, received 5 (due 15); edit to 1 x 3 = 3: payment capped
//     at 3, 2 refunded, due 0.
// Everything is cancelled through the screen; the books must equal the baseline.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/bill-payment-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
const c2=n=>Math.round(n*100)/100;
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 const QA='c6ae3df7-8d34-4291-a28f-5caadebf81be';
 const ready=async()=>{await p.waitForFunction(()=>typeof runEngineCommand==='function'&&window.ACTIVE_SHOP_ID&&window.KoshApi&&typeof data!=='undefined'&&Array.isArray(data.transactions),null,{timeout:60000});await p.waitForTimeout(2500);
  assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co',QA]);};
 await p.reload();await ready();
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID,c2=n=>Math.round(n*100)/100;
  const[s,c,d]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  const side=k=>c2(d.filter(x=>x.direction===k).reduce((a,x)=>a+Number(x.balance),0));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:side('receivable'),payable:side('payable')};
 });
 // The database's own view of one sale: header, lines, cash and due.
 const saleFacts=id=>p.evaluate(async id=>{
  const c2=n=>Math.round(n*100)/100;
  const [s]=await KoshApi.select('sales','id=eq.'+id+'&select=bill_discount,status');
  const lines=await KoshApi.select('sale_lines','sale_id=eq.'+id+'&select=id,line_total,unit_price');
  const cash=await KoshApi.select('cash_ledger','source_id=eq.'+id+'&select=direction,amount');
  const bills=await KoshApi.select('party_bills','source_id=eq.'+id+'&select=id');
  let due=0;for(const bl of bills){const [v]=await KoshApi.select('v_bill_balances','bill_id=eq.'+bl.id+'&select=balance');due+=Number(v?.balance||0);}
  const gross=lines.reduce((a,l)=>a+Number(l.line_total),0);
  return {status:s.status,gross:c2(gross),discount:Number(s.bill_discount),net:c2(gross-Number(s.bill_discount)),
   cash:c2(cash.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),due:c2(due),lineIds:lines.map(l=>l.id),rates:lines.map(l=>Number(l.unit_price))};
 },id);
 const postedIds=()=>p.evaluate(async()=>(await KoshApi.selectAll('sales','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&select=id')).map(x=>x.id));
 const newSale=async before=>{const n=(await postedIds()).filter(id=>!before.includes(id));assert.equal(n.length,1,'expected exactly one new posted sale');return n[0];};
 const dialog=()=>p.locator('#actionResultDialog');
 const close=async()=>{if(await dialog().isVisible())await dialog().getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{await expect(dialog()).toBeVisible({timeout:60000});await expect(dialog()).toHaveAttribute('data-kind','success');const t=(await dialog().innerText()).replace(/\s+/g,' ');await close();return t;};
 const confirmIfAsked=async()=>{const ok=p.locator('#appConfirmOkBtn');if(await ok.isVisible().catch(()=>false))await ok.click();};
 const startSale=async(qty,price)=>{
  await close();await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
  await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
  await p.locator('#eQty').fill(qty);await p.locator('#ePrice').fill(price);
  await p.locator('#eSaleCustomer').fill('QA Customer');await p.locator('#eSaleCustomerPhone').fill('01700000002');await p.locator('#eSaleCustomerPhone').press('Tab');
 };
 const openReportRow=async(lineId,date)=>{
  await close();await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');
  await p.locator('#rTabSale').click();await p.locator('#rSaleTxSearch').fill('');
  if(await p.locator('#rTxKind_sale_all').count())await p.locator('#rTxKind_sale_all').click();
 };
 const editLine=async(lineId,date,qty,price,expectShown)=>{
  await openReportRow(lineId,date);
  await p.locator(`button[onclick="editTx('${lineId}')"]:visible`).click();
  log('   edit form shows rate',await p.locator('#etxPrice').inputValue());
  if(expectShown)assert.equal(await p.locator('#etxPrice').inputValue(),expectShown);
  await p.locator('#etxQty').fill(qty);await p.locator('#etxPrice').fill(price);
  await p.getByRole('button',{name:'✅ Save Changes'}).click();await confirmIfAsked();return success();
 };
 const cancelSale=async(saleId,date)=>{
  const f=await saleFacts(saleId);
  for(const lineId of f.lineIds){await openReportRow(lineId,date);
   await p.locator(`button[onclick="deleteTx('${lineId}')"]:visible`).click();await p.locator('#appConfirmOkBtn').click();await success();}
 };
 const today=await p.evaluate(()=>todayStr());

 await close();
 // Resume: empty a cart and cancel sales left behind by an interrupted run.
 if(await p.evaluate(()=>entryBillItems.length)){await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
  await p.getByRole('button',{name:'🧹 Clear Bill'}).click();await confirmIfAsked();await close();}
 // Clear Bill leaves the saved draft behind (it comes back on the next visit),
 // so the test removes the draft itself.
 await p.evaluate(()=>{clearEntryBill();clearEntryDraft();});
 assert.equal(await p.evaluate(()=>entryBillItems.length+(readEntryDraft()?1:0)),0);
 for(const id of (process.env.CLEANUP_SALES||'').split(',').filter(Boolean))await cancelSale(id,today);
 const base=await snap();log('Baseline',JSON.stringify(base));
 assert.ok(base.qty>=5,'need 5 units of QA Test Widget');

 // ---- 1. Paid in full, 3 x 3.335 ----
 let before=await postedIds();
 await startSale('3','3.335');await p.locator('#saveBtn').click();log('1. box:',JSON.stringify(await success()));
 const s1=await newSale(before);let f=await saleFacts(s1);let s=await snap();log('1. sale',JSON.stringify(f),'books',JSON.stringify(s));
 assert.deepEqual([f.net,f.cash,f.due],[10.01,10.01,0]);assert.deepEqual(f.rates,[3.335]);
 assert.equal(s.cash,c2(base.cash+10.01));assert.equal(s.receivable,base.receivable);
 log('PASS 1: 3 x 3.335 kept as typed; database total 10.01 paid in full, no phantom due');

 // ---- 2. Cart with a 1% bill discount on 100.50 ----
 before=await postedIds();const cash1=s.cash;
 await startSale('1','100.50');
 await p.getByRole('button',{name:'➕ Add Item To Bill'}).click();
 await expect(dialog()).toBeVisible();await close();
 assert.equal(await p.evaluate(()=>entryBillItems.length),1,'the cart must hold exactly the one item');
 await p.locator('#entryBillDiscountType').selectOption('percent');
 await p.locator('#entryBillDiscountValue').fill('1');await p.locator('#entryBillDiscountValue').press('Tab');
 assert.deepEqual(await p.evaluate(()=>({type:entryBillDiscount.type,value:entryBillDiscount.value})),{type:'percent',value:1});
 await p.locator('#saveBtn').click();log('2. box:',JSON.stringify(await success()));
 const s2=await newSale(before);f=await saleFacts(s2);s=await snap();log('2. sale',JSON.stringify(f),'books',JSON.stringify(s));
 assert.deepEqual([f.gross,f.discount,f.net,f.cash,f.due],[100.5,1.01,99.49,99.49,0]);
 assert.equal(s.cash,c2(cash1+99.49));
 log('PASS 2: 1% of 100.50 = 1.01 discount, 99.49 received');

 // ---- 3. Edit the paid-in-full sale down to 2 x 4 = 8 ----
 before=await postedIds();const cash2=s.cash;
 log('3. box:',JSON.stringify(await editLine((await saleFacts(s1)).lineIds[0],today,'2','4','3.335')));
 const s3=await newSale(before);f=await saleFacts(s3);s=await snap();log('3. sale',JSON.stringify(f),'books',JSON.stringify(s));
 assert.equal((await saleFacts(s1)).status!=='posted',true,'the old sale must be reversed');
 assert.deepEqual([f.net,f.cash,f.due],[8,8,0]);
 assert.equal(s.cash,c2(cash2-2.01));assert.equal(s.receivable,base.receivable);
 log('PASS 3: paid-in-full edit stays paid in full; 2.01 refunded');

 // ---- 4. Part paid 5 of 2 x 10, edit to 1 x 3 ----
 before=await postedIds();
 await startSale('2','10');
 await p.locator('label.toggle-switch:has(#isCreditSale)').click();assert.equal(await p.locator('#isCreditSale').isChecked(),true);await p.locator('#ePaidAmt').fill('5');
 await p.locator('#saveBtn').click();log('4. box:',JSON.stringify(await success()));
 const s4=await newSale(before);f=await saleFacts(s4);s=await snap();log('4. sale',JSON.stringify(f),'books',JSON.stringify(s));
 assert.deepEqual([f.net,f.cash,f.due],[20,5,15]);assert.equal(s.receivable,c2(base.receivable+15));
 before=await postedIds();const cash4=s.cash;
 log('4. edit box:',JSON.stringify(await editLine(f.lineIds[0],today,'1','3')));
 const s5=await newSale(before);f=await saleFacts(s5);s=await snap();log('4. edited',JSON.stringify(f),'books',JSON.stringify(s));
 assert.deepEqual([f.net,f.cash,f.due],[3,3,0]);
 assert.equal(s.cash,c2(cash4-2));assert.equal(s.receivable,base.receivable);
 log('PASS 4: part payment capped at the new total; 2 refunded, due 0');

 // ---- Undo through the screen ----
 for(const id of [s5,s3,s2])await cancelSale(id,today);
 s=await snap();log('After undo',JSON.stringify(s));
 assert.deepEqual(s,base);log('PASS all undone; baseline restored');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
