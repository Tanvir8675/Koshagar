// Staging QA shop only. A line typed in the boxes but not added to the bill is
// never dropped in silence when the bill is saved. Worked by hand:
//  Bill holds 2 x 10; the boxes hold 1 x 15 (not added).
//  A. Save -> the app asks; Cancel -> nothing saved, the bill and the boxes stay.
//  B. Save -> "Add and save" -> ONE bill with both lines: 20 + 15 = 35 in cash,
//     cash 141 -> 176, stock 5 -> 2. Then undone through the screen.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/pending-line-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
const BASE={qty:5,value:50,cash:141,receivable:29,payable:70};
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 await p.reload();await p.waitForFunction(()=>typeof runEngineCommand==='function'&&window.ACTIVE_SHOP_ID&&typeof data!=='undefined'&&Array.isArray(data.transactions),null,{timeout:60000});await p.waitForTimeout(2500);
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID,c2=n=>Math.round(n*100)/100;
  const[s,c,d]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  const side=k=>c2(d.filter(x=>x.direction===k).reduce((a,x)=>a+Number(x.balance),0));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:side('receivable'),payable:side('payable')};
 });
 const dialog=p.locator('#actionResultDialog');
 const close=async()=>{for(let i=0;i<5&&await dialog.isVisible();i++){await dialog.getByRole('button',{name:'OK',exact:true}).click();await p.waitForTimeout(400);}};
 const sales=()=>p.evaluate(async()=>(await KoshApi.selectAll('sales','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&select=id')).map(x=>x.id));
 const confirmBox=p.locator('#appConfirmPanel');
 await close();await p.evaluate(()=>{clearEntryBill();clearEntryDraft();});
 assert.deepEqual(await snap(),BASE,'start from the QA baseline');log('Baseline',JSON.stringify(BASE));
 const before=await sales();

 await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
 await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
 await p.locator('#eQty').fill('2');await p.locator('#ePrice').fill('10');await p.getByRole('button',{name:'➕ Add Item To Bill'}).click();await close();
 await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
 await p.locator('#eQty').fill('1');await p.locator('#ePrice').fill('15');   // typed, NOT added

 // A. Cancel: nothing saved.
 await p.locator('#saveBtn').click();await expect(confirmBox).toBeVisible();
 const question=(await confirmBox.innerText()).replace(/\s+/g,' ');log('A. question:',question);
 assert.match(question,/Add the typed item to this bill\?/);assert.match(question,/QA Test Widget · 1 × 15/);
 await p.locator('#appConfirmCancelBtn').click();
 await expect(dialog).toBeVisible();log('A. message:',(await dialog.innerText()).replace(/\s+/g,' '));await close();
 assert.deepEqual(await snap(),BASE);assert.deepEqual(await sales(),before);
 assert.equal(await p.evaluate(()=>entryBillItems.length),1,'the bill still holds its item');
 assert.equal(await p.locator('#eQty').inputValue(),'1','the typed line is still there');
 log('PASS A: Cancel saved nothing; the bill and the typed line are kept');

 // B. Add and save: one bill with both lines.
 await p.locator('#saveBtn').click();await expect(confirmBox).toBeVisible();await p.locator('#appConfirmOkBtn').click();
 await expect(dialog).toBeVisible({timeout:45000});await expect(dialog).toHaveAttribute('data-kind','success');log('B. box:',(await dialog.innerText()).replace(/\s+/g,' '));await close();
 const s=await snap();log('B. books',JSON.stringify(s));assert.deepEqual(s,{...BASE,cash:176,qty:2,value:20});
 const made=(await sales()).filter(id=>!before.includes(id));assert.equal(made.length,1,'one bill');
 const lines=await p.evaluate(async id=>(await KoshApi.select('sale_lines','sale_id=eq.'+id+'&select=id,qty_base,line_total')),made[0]);
 log('B. lines',JSON.stringify(lines));assert.deepEqual(lines.map(l=>Number(l.line_total)).sort((a,b)=>a-b),[15,20]);
 log('PASS B: "Add and save" put the typed item in: one bill, 20 + 15 = 35, cash 176, stock 2');

 // Undo the bill line by line (each removal re-posts the rest under a new id).
 for(let i=0;i<2;i++){
  const id=(await sales()).filter(x=>!before.includes(x))[0];
  const line=await p.evaluate(async id=>(await KoshApi.select('sale_lines','sale_id=eq.'+id+'&select=id'))[0].id,id);
  await close();await p.locator('#nav-report').click();await p.locator('#rDate').fill(await p.evaluate(()=>todayStr()));await p.locator('#rDate').press('Tab');
  await p.locator('#rTabSale').click();await p.locator('#rSaleTxSearch').fill('');if(await p.locator('#rTxKind_sale_all').count())await p.locator('#rTxKind_sale_all').click();
  await p.locator(`button[onclick="deleteTx('${line}')"]:visible`).click();await p.locator('#appConfirmOkBtn').click();
  // Wait for THIS removal's own box: the dialog keeps the previous box's kind
  // while hidden, so the attribute alone is not proof the request finished.
  await expect(dialog).toBeVisible({timeout:45000});await expect(dialog).toHaveAttribute('data-kind','success');await close();
  await p.reload();await p.waitForFunction(()=>typeof data!=='undefined'&&Array.isArray(data.transactions),null,{timeout:60000});await p.waitForTimeout(2000);
 }
 assert.deepEqual(await snap(),BASE);log('PASS all: a typed line is never dropped in silence; books back at baseline');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
