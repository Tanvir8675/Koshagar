// Staging QA shop only. Several items of one bill returned at once, and the
// one-line notes on the original bill. Worked by hand:
//  Credit sale to QA Customer, two lines: 2 x 10 and 1 x 15 = 35 (owes 29 + 35 = 64).
//  Return 1 of each in ONE save: 10 + 15 = 25, one return document, two lines.
//  The database settles the due first: owes 64 - 25 = 39; no cash moves.
//  Notes: line 1 "Returned 1 PCS (৳10) · Left 1 PCS (৳10)",
//         line 2 "Returned 1 PCS (৳15) · Left 0 PCS (৳0)",
//         bill  "Returned on this bill ৳25 · Bill now ৳10 (was ৳35)".
//  Returning 3 of line 1 (only 2 sold) is refused. Everything is undone.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/bill-return-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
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
 const dialog=p.locator('#actionResultDialog');
 const close=async()=>{for(let i=0;i<5&&await dialog.isVisible();i++){await dialog.getByRole('button',{name:'OK',exact:true}).click();await p.waitForTimeout(400);}};
 const box=async()=>{await expect(dialog).toBeVisible({timeout:45000});const k=await dialog.getAttribute('data-kind');const t=(await dialog.innerText()).replace(/\s+/g,' ');await close();return {kind:k,text:t};};
 await close();
 assert.deepEqual(await snap(),BASE,'start from the QA baseline');log('Baseline',JSON.stringify(BASE));

 // ---- A two-line credit bill ----
 await p.evaluate(()=>{clearEntryBill();clearEntryDraft();});
 await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
 for(const [q,pr] of [['2','10'],['1','15']]){
  await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
  await p.locator('#eQty').fill(q);await p.locator('#ePrice').fill(pr);await p.getByRole('button',{name:'➕ Add Item To Bill'}).click();await close();
 }
 await p.locator('#eSaleCustomer').fill('QA Customer');await p.locator('#eSaleCustomerPhone').fill('01700000002');await p.locator('#eSaleCustomerPhone').press('Tab');await p.waitForTimeout(300);
 await p.locator('label.toggle-switch:has(#isCreditSale)').click();await p.locator('#ePaidAmt').fill('0');
 await p.locator('#saveBtn').click();let r=await box();log('Sale:',r.text);assert.equal(r.kind,'success');
 let s=await snap();log('After sale',JSON.stringify(s));assert.deepEqual(s,{...BASE,qty:2,value:20,receivable:64});
 // Everything this test posts is created after this moment (database clock).
 const since=await p.evaluate(async()=>{const ls=await KoshApi.selectAll('sales','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&select=created_at&order=created_at.desc&limit=1');return ls[0].created_at;});
 const bill=await p.evaluate(()=>{const ls=data.transactions.filter(t=>t.type==='sale'&&t.customerPhone==='01700000002');const last=ls.sort((a,b)=>new Date(b.date)-new Date(a.date))[0];
  return {billId:last.billId,lines:data.transactions.filter(t=>t.type==='sale'&&t.billId===last.billId).map(t=>({id:t.id,qty:t.qty,total:t.total}))};});
 log('Bill',JSON.stringify(bill));assert.equal(bill.lines.length,2);

 // ---- The return form lists both lines ----
 const openReturn=async()=>{await close();await p.locator('#nav-entry').click();await p.locator('#btnSaleReturn').click();
  await p.locator('#linkedTxSearch').fill(bill.billId);await p.locator('#linkedTxResults > div').first().click();await expect(p.locator('#returnBillLines')).toBeVisible();};
 await openReturn();
 const listed=await p.locator('#returnBillLines input[data-line]').count();assert.equal(listed,2,'both items of the bill are listed');
 log('PASS: picking the bill lists both of its items');
 // Invalid: 3 of the 2-unit line.
 const l1=bill.lines.find(l=>Number(l.total)===20),l2=bill.lines.find(l=>Number(l.total)===15);
 await p.evaluate(()=>document.querySelectorAll('#returnBillLines input[data-line]').forEach(i=>{i.value='';}));
 await p.locator(`#returnBillLines input[data-line="${l1.id}"]`).fill('3');await p.locator('#saveBtn').click();r=await box();
 log('Too many:',r.text);assert.notEqual(r.kind,'success');assert.deepEqual(await snap(),{...BASE,qty:2,value:20,receivable:64});
 log('PASS: returning 3 of a line that sold 2 is refused; nothing saved');
 // One of each, in one save.
 const returns0=await p.evaluate(async()=>(await KoshApi.selectAll('returns','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&select=id')).map(x=>x.id));
 await openReturn();await p.evaluate(()=>document.querySelectorAll('#returnBillLines input[data-line]').forEach(i=>{i.value='';}));
 await p.locator(`#returnBillLines input[data-line="${l1.id}"]`).fill('1');await p.locator(`#returnBillLines input[data-line="${l2.id}"]`).fill('1');
 log('Preview:',await p.locator('#returnBillTotal').innerText());
 await p.locator('#eReturnReason').fill('QA bill return');await p.locator('#saveBtn').click();r=await box();log('Return:',r.text);assert.equal(r.kind,'success');
 s=await snap();log('After return',JSON.stringify(s));
 assert.deepEqual(s,{...BASE,qty:4,value:40,receivable:39},'25 settles the due; no cash; 2 units back');
 const ret=await p.evaluate(async before=>{const all=await KoshApi.selectAll('returns','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&select=id');const id=all.map(x=>x.id).find(x=>!before.includes(x));
  return {id,lines:await KoshApi.select('return_lines','return_id=eq.'+id+'&select=id,qty_base,line_total')};},returns0);
 log('Return document',JSON.stringify(ret));assert.equal(ret.lines.length,2,'ONE return document with TWO lines');
 assert.deepEqual(ret.lines.map(l=>Number(l.line_total)).sort((a,b)=>a-b),[10,15]);
 log('PASS: one save made one return with two lines (10 + 15); due 64 -> 39, cash unchanged');

 // ---- The notes on the original bill ----
 await p.reload();await ready();
 const notes=await p.evaluate(id=>{const ls=data.transactions.filter(t=>t.type==='sale'&&t.billId===id);
  return {lines:ls.map(t=>returnSummaryLabel(t,0,0,'PCS')),footer:billReturnFooter(ls)};},bill.billId);
 log('Notes',JSON.stringify(notes));
 assert.ok(notes.lines.some(t=>/Returned 1 PCS \(৳10\) · Left 1 PCS \(৳10\)/.test(t)));
 assert.ok(notes.lines.some(t=>/Returned 1 PCS \(৳15\) · Left 0 PCS \(৳0\)/.test(t)));
 assert.equal(notes.footer,'↩️ Returned on this bill ৳25 · Bill now ৳10 (was ৳35)');
 // On the screen: the invoice and the credit page card.
 await p.evaluate(id=>{openInvoiceFromTx(id);},bill.lines[0].id);await p.waitForTimeout(2500);
 const inv=(await p.locator('#printInvoiceRoot').innerText()).replace(/\s+/g,' ');
 assert.match(inv,/Returned on this bill ৳25 · Bill now ৳10 \(was ৳35\)/);await p.evaluate(()=>{try{closeInvoiceModal()}catch{}});
 await close();await p.locator('#nav-credit').click();await p.locator('#creditModeCustomer').click();await p.waitForTimeout(800);
 assert.match((await p.locator('#page-credit').innerText()).replace(/\s+/g,' '),/Returned on this bill ৳25 · Bill now ৳10 \(was ৳35\)/);
 log('PASS: the invoice and the credit card show the one-line notes; the original lines are unchanged');
 await p.screenshot({path:'qa_output/bill-return-credit-card.png'});

 // ---- Undo: the return, then the sale ----
 const del=async(tab,kind,search,id)=>{await close();await p.locator('#nav-report').click();await p.locator('#rDate').fill(await p.evaluate(()=>todayStr()));await p.locator('#rDate').press('Tab');
  await p.locator(tab).click();await p.locator(search).fill('');if(await p.locator(`#rTxKind_${kind}_all`).count())await p.locator(`#rTxKind_${kind}_all`).click();
  await p.locator(`button[onclick="deleteTx('${id}')"]:visible`).click();await p.locator('#appConfirmOkBtn').click();r=await box();assert.equal(r.kind,'success',r.text);};
 // Removing a line re-posts the rest of its document under a new id, so the
 // remaining lines are looked up again after every removal.
 const openLines=(table,lt,fk)=>p.evaluate(async([table,lt,fk,since])=>{const docs=await KoshApi.selectAll(table,'shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&created_at=gte.'+encodeURIComponent(since)+'&select=id');
  const out=[];for(const d of docs)for(const l of await KoshApi.select(lt,fk+'=eq.'+d.id+'&select=id'))out.push(l.id);return out;},[table,lt,fk,since]);
 for(let ls;(ls=await openLines('returns','return_lines','return_id')).length;)await del('#rTabSale','sale','#rSaleTxSearch',ls[0]);
 for(let ls;(ls=await openLines('sales','sale_lines','sale_id')).length;)await del('#rTabSale','sale','#rSaleTxSearch',ls[0]);
 s=await snap();log('End',JSON.stringify(s));assert.deepEqual(s,BASE);
 log('PASS all: several items returned in one save; clear notes; books back at baseline');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
