// Actual QA UI purchase edit/cancel; no consumed stock or allocated payment.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);
 const snapshot=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID;
  const [stock,cash,bills]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  const cents=n=>Math.round(n*100)/100;
  return {qty:stock.reduce((s,x)=>s+Number(x.qty_in_lots),0),value:cents(stock.reduce((s,x)=>s+Number(x.value),0)),cash:cents(cash.reduce((s,x)=>s+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:cents(bills.filter(x=>x.direction==='receivable').reduce((s,x)=>s+Number(x.balance),0)),payable:cents(bills.filter(x=>x.direction==='payable').reduce((s,x)=>s+Number(x.balance),0))};
 });
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:45000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','success');await close();};
 const baseline=await snapshot();assert.deepEqual(baseline,{qty:5,value:50,cash:141,receivable:29,payable:70});
 const ids=await p.evaluate(()=>data.transactions.filter(t=>t.type==='purchase').map(t=>t.id));
 await close();await p.locator('#nav-entry').click();await p.locator('#btnBuy').click();await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
 await p.locator('#eQty').fill('2');await p.locator('#ePrice').fill('10.01');await p.locator('#eSupplier').fill('QA Supplier');await p.locator('#eSupplierPhone').fill('01700000001');
 const date=await p.locator('#eDate').inputValue();await p.locator('#saveBtn').click();await success();
 const purchase=await p.evaluate(ids=>data.transactions.find(t=>t.type==='purchase'&&!ids.includes(t.id)),ids);assert.ok(purchase?.id);console.log('Created QA purchase',JSON.stringify({id:purchase.id,bill:purchase.billId,date}));
 assert.deepEqual(await snapshot(),{...baseline,qty:7,value:70.02,cash:120.98});
 await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');await p.locator('#rTabPurchase').click();await p.locator('#rPurchTxSearch').fill(purchase.billId);
 await p.locator('#rPurchaseTxList').getByTitle('Edit this entry',{exact:true}).click();await p.locator('#etxQty').fill('3');await p.locator('#etxPrice').fill('10.02');await p.locator('#editTxForm').getByRole('button',{name:'✅ Save Changes',exact:true}).click();await success();
 assert.deepEqual(await snapshot(),{...baseline,qty:8,value:80.06,cash:110.94});console.log('PASS purchase edit exact cents',JSON.stringify(await snapshot()));
 const replacement=await p.evaluate(ids=>data.transactions.find(t=>t.type==='purchase'&&!ids.includes(t.id)),ids);assert.ok(replacement?.id);console.log('Replacement',replacement.id,replacement.billId);
 await p.locator('#nav-report').click();await p.locator('#rPurchTxSearch').fill(replacement.billId);await p.locator('#rPurchaseTxList').getByTitle('Delete this entry',{exact:true}).click();await p.locator('#appConfirmOkBtn').click();await success();
 assert.deepEqual(await snapshot(),baseline);console.log('PASS purchase cancel restores baseline',JSON.stringify(baseline));process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
