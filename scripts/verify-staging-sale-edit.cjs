// Actual UI sale/edit/cancel test; QA shop only. Reversed test history remains.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=browser.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);
 const snapshot=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID;
  const [stock,cash,bills]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  return {qty:stock.reduce((s,x)=>s+Number(x.qty_in_lots),0),value:stock.reduce((s,x)=>s+Number(x.value),0),cash:Math.round(cash.reduce((s,x)=>s+(x.direction==='in'?1:-1)*Number(x.amount),0)*100)/100,receivable:bills.filter(x=>x.direction==='receivable').reduce((s,x)=>s+Number(x.balance),0),payable:bills.filter(x=>x.direction==='payable').reduce((s,x)=>s+Number(x.balance),0)};
 });
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:45000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','success');await close();};
 const baseline=await snapshot();assert.deepEqual(baseline,{qty:5,value:50,cash:141,receivable:29,payable:70});
 const ids=await p.evaluate(()=>data.transactions.filter(t=>t.type==='sale').map(t=>t.id));
 await close();await p.locator('#nav-entry').click();await p.locator('#btnSale').click();await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
 await p.locator('#eQty').fill('1');await p.locator('#ePrice').fill('20');await p.locator('#eSaleCustomer').fill('QA Edit Lifecycle');
 const date=await p.locator('#eDate').inputValue();await p.locator('#saveBtn').click();await success();
 const sale=await p.evaluate(ids=>data.transactions.find(t=>t.type==='sale'&&!ids.includes(t.id)),ids);assert.ok(sale?.id);console.log('Created QA sale',JSON.stringify({id:sale.id,bill:sale.billId,date}));
 assert.deepEqual(await snapshot(),{...baseline,qty:4,value:40,cash:161});
 await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');await p.locator('#rTabSale').click();await p.locator('#rSaleTxSearch').fill(sale.billId);
 await p.locator('#rTxList').getByTitle('Edit this entry',{exact:true}).click();await p.locator('#etxQty').fill('99');await p.locator('#editTxForm').getByRole('button',{name:'✅ Save Changes',exact:true}).click();
 await expect(p.locator('#actionResultDialog')).toBeVisible();await expect(p.locator('#actionResultDialog')).not.toHaveAttribute('data-kind','success');
 assert.deepEqual(await snapshot(),{...baseline,qty:4,value:40,cash:161});console.log('PASS invalid oversell edit leaves DB balances unchanged');await close();
 await p.locator('#etxQty').fill('2');await p.locator('#etxPrice').fill('20');await p.locator('#editTxForm').getByRole('button',{name:'✅ Save Changes',exact:true}).click();await success();
 assert.deepEqual(await snapshot(),{...baseline,qty:3,value:30,cash:181});console.log('PASS valid cash-sale edit');
 const replacement=await p.evaluate(ids=>data.transactions.find(t=>t.type==='sale'&&!ids.includes(t.id)),ids);assert.ok(replacement?.id);
 await p.locator('#nav-report').click();await p.locator('#rSaleTxSearch').fill(replacement.billId);await p.locator('#rTxList').getByTitle('Delete this entry',{exact:true}).click();await p.locator('#appConfirmOkBtn').click();await success();
 assert.deepEqual(await snapshot(),baseline);console.log('PASS cancellation restores QA baseline',JSON.stringify(baseline));
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
