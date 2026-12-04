// Staging QA shop only, after migration 83. A purchase the drawer cannot cover,
// funded by a loan through the screen, still saves - with the lender as a party.
// Worked by hand: cash 141, buy 20 x 10 = 200 paid in full, shortage 59 from
// a loan. Cash 141 + 59 - 200 = 0; the lender is owed 59.
// The purchase is then cancelled through the screen (cash back to 200). The loan
// undo needs the admin PIN, so the user does that step by hand; run this script
// with CHECK_BASELINE=1 afterwards to confirm the books equal the baseline.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/loan-party-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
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
 const loans=()=>p.evaluate(async()=>KoshApi.selectAll('loans','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&select=id,party_id,principal,lender_name'));
 const dialog=p.locator('#actionResultDialog');
 const close=async()=>{if(await dialog.isVisible())await dialog.getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{await expect(dialog).toBeVisible({timeout:60000});await expect(dialog).toHaveAttribute('data-kind','success');const t=(await dialog.innerText()).replace(/\s+/g,' ');await close();return t;};
 await close();

 if(process.env.CHECK_BASELINE){
  const s=await snap();log('Books',JSON.stringify(s),'open loans',JSON.stringify(await loans()));
  assert.deepEqual(s,BASE);assert.equal((await loans()).length,0);log('PASS: loan undone; baseline restored');process.exit(0);
 }

 assert.deepEqual(await snap(),BASE,'start from the QA baseline');assert.equal((await loans()).length,0);
 const ids=await p.evaluate(()=>data.transactions.map(t=>t.id));
 await p.locator('#nav-entry').click();await p.locator('#btnBuy').click();
 await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
 await p.locator('#eQty').fill('20');await p.locator('#ePrice').fill('10');
 await p.locator('#eSupplier').fill('QA Supplier');await p.locator('#eSupplierPhone').fill('01700000001');await p.locator('#eSupplierPhone').press('Tab');
 await p.locator('#saveBtn').click();
 const modal=p.locator('#purchaseFundingModal');await expect(modal).toBeVisible();
 log('Funding dialog:',(await modal.innerText()).replace(/\s+/g,' ').slice(0,200));
 await p.locator('#pfSource').selectOption('loan');
 await p.locator('#pfLoanName').fill('QA Lender');await p.locator('#pfLoanPhone').fill('01700000003');
 await p.locator('#pfLoanDueDate').fill('2026-12-31');await p.locator('#pfAmount').fill('59');
 await modal.getByRole('button',{name:'✅ Continue Save'}).click();
 log('Save box:',await success());
 const ls=await loans();log('Loans',JSON.stringify(ls));
 assert.equal(ls.length,1);assert.ok(ls[0].party_id,'the loan must carry the lender party');assert.equal(Number(ls[0].principal),59);
 let s=await snap();log('After purchase + loan',JSON.stringify(s));
 assert.deepEqual(s,{qty:25,value:250,cash:0,receivable:29,payable:129});
 log('PASS: loan saved through the screen with its lender party; cash 0, lender owed 59');

 // Cancel the purchase through the screen.
 const pur=await p.evaluate(ids=>data.transactions.find(t=>t.type==='purchase'&&!ids.includes(t.id)),ids);
 await p.locator('#nav-report').click();await p.locator('#rDate').fill(pur.localDate);await p.locator('#rDate').press('Tab');
 await p.locator('#rTabPurchase').click();await p.locator('#rPurchTxSearch').fill('');
 if(await p.locator('#rTxKind_purchase_all').count())await p.locator('#rTxKind_purchase_all').click();
 await p.locator(`button[onclick="deleteTx('${pur.id}')"]:visible`).click();await p.locator('#appConfirmOkBtn').click();log('Cancel box:',await success());
 s=await snap();log('After cancelling the purchase',JSON.stringify(s));
 assert.deepEqual(s,{...BASE,cash:200,payable:129});
 log('PASS: purchase cancelled; only the loan remains (cash 200, lender owed 59). Now undo the loan by hand.');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
