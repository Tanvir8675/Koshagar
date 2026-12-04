// Staging QA shop only, after migration 86. An entry dated after today is
// refused by the database and nothing is saved; today is still accepted.
//  A. Cash sale 1 x 10 dated tomorrow -> "Wrong date" box; books unchanged.
//  B. Expense 5 dated tomorrow        -> refused; books unchanged.
//  C. Expense 5 dated today           -> saved (cash 136); then deleted (141).
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/future-date-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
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
 const box=async()=>{await expect(dialog).toBeVisible({timeout:45000});const texts=[];let kind='';
  for(let i=0;i<5&&await dialog.isVisible();i++){kind=await dialog.getAttribute('data-kind');texts.push((await dialog.innerText()).replace(/\s+/g,' '));await dialog.getByRole('button',{name:'OK',exact:true}).click();await p.waitForTimeout(1500);}
  return {kind,text:texts.join(' || ')};};
 const today=await p.evaluate(()=>todayStr());
 const tomorrow=await p.evaluate(t=>{const d=new Date(t+'T12:00:00');d.setDate(d.getDate()+1);return d.toISOString().slice(0,10);},today);
 await close();assert.deepEqual(await snap(),BASE,'start from the QA baseline');log('Baseline',JSON.stringify(BASE),'today',today,'tomorrow',tomorrow);

 // A. Sale dated tomorrow.
 await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
 await p.locator('#eDate').fill(tomorrow);await p.locator('#eDate').press('Tab');
 await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
 await p.locator('#eQty').fill('1');await p.locator('#ePrice').fill('10');await p.locator('#saveBtn').click();
 let r=await box();log('A. box:',r.text);assert.notEqual(r.kind,'success');assert.match(r.text,/Wrong date|after today/);
 assert.deepEqual(await snap(),BASE);log('PASS A: a sale dated tomorrow is refused; nothing saved');
 await p.locator('#eDate').fill(today);await p.locator('#eDate').press('Tab');

 // B. Expense dated tomorrow.
 await close();await p.locator('#nav-dashboard').click();await p.waitForTimeout(500);
 await p.locator('#expenseAmount').fill('5');await p.locator('#expenseNote').fill('QA future date');
 await p.locator('#expenseDate').fill(tomorrow);await p.locator('#expenseDate').press('Tab');await p.locator('#expenseSaveBtn').click();
 r=await box();log('B. box:',r.text);assert.notEqual(r.kind,'success');assert.deepEqual(await snap(),BASE);
 log('PASS B: an expense dated tomorrow is refused; nothing saved');

 // C. Expense dated today is still accepted, then deleted.
 const before=await p.evaluate(()=>(data.extraExpenses||[]).map(e=>String(e.id)));
 await close();await p.locator('#nav-dashboard').click();await p.waitForTimeout(500);
 await p.locator('#expenseAmount').fill('5');await p.locator('#expenseNote').fill('QA today');
 await p.locator('#expenseDate').fill(today);await p.locator('#expenseDate').press('Tab');await p.locator('#expenseSaveBtn').click();
 r=await box();log('C. box:',r.text);assert.equal(r.kind,'success');assert.deepEqual(await snap(),{...BASE,cash:136});
 const id=(await p.evaluate(()=>(data.extraExpenses||[]).map(e=>String(e.id)))).find(x=>!before.includes(x));
 await p.evaluate(id=>{deleteExtraExpense(id);},id);try{await p.locator('#appConfirmOkBtn').waitFor({state:'visible',timeout:3000});await p.locator('#appConfirmOkBtn').click();}catch{}
 r=await box();assert.equal(r.kind,'success');assert.deepEqual(await snap(),BASE);
 log('PASS C: today is accepted (cash 136), deleted again (141)');
 log('PASS all: future dates refused, today accepted, books at baseline');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
