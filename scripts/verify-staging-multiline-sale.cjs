const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/multiline-sale.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID,cents=n=>Math.round(n*100)/100;
  const[s,c,d]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:cents(s.reduce((a,x)=>a+Number(x.value),0)),cash:cents(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),due:cents(d.reduce((a,x)=>a+Number(x.balance),0))};
 });
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:45000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','success');await close();};
 const baseline=await snap();assert.deepEqual(baseline,{qty:5,value:50,cash:141,due:99});
 const ids=await p.evaluate(()=>data.transactions.filter(t=>t.type==='sale').map(t=>t.id));
 await close();await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
 for(const [qty,price] of [['1','20.01'],['2','20.02']]){
  await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();await p.locator('#eQty').fill(qty);await p.locator('#ePrice').fill(price);
  await p.getByRole('button',{name:'➕ Add Item To Bill',exact:true}).click();await close();
 }
 await p.locator('#eSaleCustomer').fill('QA Multiline');await p.locator('#entryBillDiscountType').selectOption('amount');await p.locator('#entryBillDiscountValue').fill('0.01');await p.locator('#entryBillDiscountValue').press('Tab');
 const date=await p.locator('#eDate').inputValue();await p.locator('#saveBtn').click();await success();
 const lines=await p.evaluate(ids=>data.transactions.filter(t=>t.type==='sale'&&!ids.includes(t.id)),ids);assert.equal(lines.length,2);assert.equal(lines[0].billId,lines[1].billId);log('Created',JSON.stringify(lines.map(t=>({id:t.id,bill:t.billId,qty:t.qty,total:t.total}))));
 assert.deepEqual(await snap(),{qty:2,value:20,cash:201.04,due:99});
 await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');await p.locator('#rTabSale').click();await p.locator('#rSaleTxSearch').fill(lines[0].billId);
 const edited=lines.find(x=>Number(x.qty)===1);await p.locator('button[onclick="editTx(\''+edited.id+'\')"]:visible').click();await p.locator('#etxPrice').fill('21.01');await p.locator('#editTxForm').getByRole('button',{name:'✅ Save Changes',exact:true}).click();await success();
 const replacement=await p.evaluate(ids=>data.transactions.filter(t=>t.type==='sale'&&!ids.includes(t.id)),ids);assert.equal(replacement.length,2);
 const sibling=replacement.find(t=>Number(t.qty)===2);assert.equal(Number(sibling.total),40.04);assert.deepEqual(await snap(),{qty:2,value:20,cash:202.04,due:99});log('PASS edited one line, preserved sibling and discount cents',JSON.stringify(replacement.map(t=>({id:t.id,bill:t.billId,total:t.total}))));
 // Since migration 80 a delete removes only the line it is pressed on; the bill
 // is cancelled when its last line goes. Each removal re-posts the rest under a
 // new number, so the remaining line is found again before it is removed.
 for(let left=2;left>0;left--){
  const cur=await p.evaluate(ids=>data.transactions.filter(t=>t.type==='sale'&&!ids.includes(t.id)),ids);
  await p.locator('#nav-report').click();await p.locator('#rSaleTxSearch').fill(cur[0].billId);
  await p.locator(`button[onclick="deleteTx('${cur[0].id}')"]:visible`).click();await p.locator('#appConfirmOkBtn').click();await success();
 }
 assert.deepEqual(await snap(),baseline);log('PASS multiline cancellation restores baseline',JSON.stringify(baseline));process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
