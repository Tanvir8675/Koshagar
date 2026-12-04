// Staging QA shop only. User rule, 2026-12-04: money can never leave the drawer
// beyond what it holds; when it would, the app asks where the rest comes from
// (investment or loan), as a purchase does - in every case.
// Hand-worked, from the baseline (cash 141, supplier owed 70):
//  A. Expense 200      -> dialog, shortage 59; Cancel -> nothing saved.
//  B. Withdrawal 150   -> dialog, shortage 9;  Cancel -> nothing saved.
//  C. Expense 100 (cash 41), then pay the supplier 70 -> dialog, shortage 29;
//     Cancel -> nothing saved; the expense is deleted again (cash 141).
//  D. Expense 200 funded by investment 59 -> cash 141 + 59 - 200 = 0.
//     Delete the expense (cash 200); the investment undo needs the admin PIN,
//     which the USER types; the script waits for it (cash 141).
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/cash-funding-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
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
 const close=async()=>{for(let i=0;i<5&&await dialog.isVisible();i++){await dialog.getByRole('button',{name:'OK',exact:true}).click();await p.waitForTimeout(500);}};
 const success=async()=>{await expect(dialog).toBeVisible({timeout:45000});await expect(dialog).toHaveAttribute('data-kind','success');const t=(await dialog.innerText()).replace(/\s+/g,' ');await close();return t;};
 const modal=p.locator('#purchaseFundingModal');
 // The funding dialog must appear and name the shortage; returns its text.
 const fundingShown=async(shortage,what)=>{await expect(modal).toBeVisible();const t=(await modal.innerText()).replace(/\s+/g,' ');
  assert.match(t,new RegExp(`Money needed for this ${what}`),'dialog title');assert.equal(await p.locator('#pfShortage').innerText(),'৳'+shortage);return t;};
 const cancelFunding=async()=>{await modal.getByRole('button',{name:/Cancel/}).click();await expect(modal).toBeHidden();};
 const dash=async()=>{await close();await p.locator('#nav-dashboard').click();await p.waitForTimeout(600);};
 const expIds=()=>p.evaluate(()=>(data.extraExpenses||[]).map(e=>String(e.id)));
 const addExpense=async amt=>{await dash();await p.locator('#expenseAmount').fill(String(amt));await p.locator('#expenseNote').fill('QA funding test');await p.locator('#expenseSaveBtn').click();};
 const deleteExpense=async id=>{await dash();await p.evaluate(id=>{deleteExtraExpense(id);},id);try{await p.locator('#appConfirmOkBtn').waitFor({state:'visible',timeout:3000});await p.locator('#appConfirmOkBtn').click();}catch{}log('   delete:',await success());};

 await close();
 assert.deepEqual(await snap(),BASE,'start from the QA baseline');log('Baseline',JSON.stringify(BASE));

 // A. Expense bigger than the drawer, cancelled.
 await addExpense(200);log('A. dialog:',(await fundingShown(59,'expense')).slice(0,160));await cancelFunding();
 await p.waitForTimeout(1500);assert.deepEqual(await snap(),BASE);log('PASS A: expense 200 asked for 59 from outside; Cancel saved nothing');

 // B. Withdrawal bigger than the drawer, cancelled.
 await dash();await p.locator('#withdrawalAmount').fill('150');await p.locator('#withdrawalReason').fill('QA funding test');await p.locator('#withdrawalSaveBtn').click();
 await fundingShown(9,'withdrawal');await cancelFunding();await p.waitForTimeout(1500);assert.deepEqual(await snap(),BASE);
 log('PASS B: withdrawal 150 asked for 9 from outside; Cancel saved nothing');

 // C. Supplier payment bigger than the drawer, cancelled.
 let before=await expIds();await addExpense(100);log('C. expense 100:',await success());
 const e100=(await expIds()).find(id=>!before.includes(id));assert.equal((await snap()).cash,41);
 await close();await p.locator('#nav-credit').click();await p.locator('#creditModeSupplier').click();await p.waitForTimeout(600);
 const sid=await p.evaluate(()=>(data.supplierCredits||[]).find(c=>!c.isLoan&&c.supplierPhone==='01700000001'&&getSupplierDue(c)>0.001)?.id);
 await p.locator(`button[onclick="openSupplierPayModal('${sid}')"]`).first().click();await p.locator('#supPmAmount').fill('70');
 await p.locator('#supPayModal button[onclick="saveSupplierPayment()"]').click();
 await fundingShown(29,'supplier payment');await cancelFunding();await p.waitForTimeout(1500);
 assert.deepEqual(await snap(),{...BASE,cash:41});await p.evaluate(()=>closeSupplierPayModal());
 log('PASS C: paying the supplier 70 from 41 asked for 29 from outside; Cancel saved nothing');
 await deleteExpense(e100);assert.deepEqual(await snap(),BASE);

 // D. Expense funded by an investment, then everything undone.
 before=await expIds();await addExpense(200);await fundingShown(59,'expense');
 await p.locator('#pfSource').selectOption('investment');await p.locator('#pfAmount').fill('59');
 await modal.getByRole('button',{name:'✅ Continue Save'}).click();log('D. save:',await success());
 let s=await snap();log('D. after',JSON.stringify(s));assert.deepEqual(s,{...BASE,cash:0});
 const inv=await p.evaluate(()=>data.transactions.filter(t=>t.type==='capital-in'&&t.capitalSource!=='loan').map(t=>({id:t.id,total:t.total,reason:t.reason})).pop());
 log('D. investment on record:',JSON.stringify(inv));assert.equal(Number(inv.total),59);
 log('PASS D: expense 200 = drawer 141 + investment 59; cash 0, never negative');
 await deleteExpense((await expIds()).find(id=>!before.includes(id)));assert.deepEqual(await snap(),{...BASE,cash:200});
 // Undo the investment: the admin PIN is typed by the user.
 await dash();await p.locator(`button[onclick="undoInvestmentTx('${inv.id}')"]`).first().click();
 await expect(p.locator('#monthOverridePanel')).toBeVisible();log('D. PIN dialog shown - waiting for the user to enter the PIN');
 await expect(p.locator('#monthOverridePanel')).toBeHidden({timeout:600000});
 await p.locator('#appConfirmOkBtn').click();log('D. undo:',await success());
 s=await snap();log('End',JSON.stringify(s));assert.deepEqual(s,BASE);
 log('PASS all: every cash-out asks for funding when the drawer is short; books back at baseline');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
