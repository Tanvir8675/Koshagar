// Staging QA shop only. Row Delete removes ONE line (migration 80): the sibling
// stays, the line's share of the bill discount comes off, the last line cancels.
// Worked by hand: lines 1x10 + 2x10 = 30, discount 3, fully paid -> cash +27.
// Remove the 10 line: share round(3*10/30)=1, discount 2, total 18 -> cash +18.
// Remove the last line: bill cancelled, books back to the starting snapshot.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/line-removal-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
const cents=n=>Math.round(n*100)/100;
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID,c2=n=>Math.round(n*100)/100;
  const[s,c,d]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),due:c2(d.reduce((a,x)=>a+Number(x.balance),0))};
 });
 // billId on screen is the invoice number; the document is found through a line.
 const bill=lineId=>p.evaluate(async lineId=>{
  const [ln]=await KoshApi.select('sale_lines','id=eq.'+lineId+'&select=sale_id');const id=ln.sale_id;
  const [s]=await KoshApi.select('sales','id=eq.'+id+'&select=status,bill_discount,invoice_no');
  const l=await KoshApi.selectAll('sale_lines','sale_id=eq.'+id+'&select=qty_base,unit_price,line_total&order=line_no');
  return {...s,lines:l.map(x=>[Number(x.qty_base),Number(x.unit_price),Number(x.line_total)])};
 },lineId);
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:45000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','success');await close();};
 const del=async(billId,lineId)=>{
  await p.locator('#nav-report').click();await p.locator('#rTabSale').click();await p.locator('#rSaleTxSearch').fill(billId);
  await p.locator(`#rTxList button[onclick="deleteTx('${lineId}')"]`).click();
  await expect(p.locator('#appConfirmOkBtn')).toBeVisible();
  log('Confirm text:',JSON.stringify(await p.locator('#appConfirmOkBtn').locator('xpath=ancestor::*[contains(@class,"modal") or @role="dialog"][1]').innerText().catch(()=>'')));
  await p.locator('#appConfirmOkBtn').click();await success();
 };

 await close();
 const resume=process.env.RESUME_INVOICE;
 const base=resume?JSON.parse(process.env.RESUME_BASELINE):await snap();log('Baseline',JSON.stringify(base));assert.ok(base.qty>=3,'QA shop needs at least 3 units of stock');
 const ids=await p.evaluate(inv=>data.transactions.filter(t=>t.type==='sale'&&t.billId!==inv).map(t=>t.id),resume||null);
 let date=resume?await p.evaluate(inv=>data.transactions.find(t=>t.billId===inv).localDate,resume):null;
 if(!resume){
 await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
 for(const [qty,price] of [['1','10'],['2','10']]){
  await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
  await p.locator('#eQty').fill(qty);await p.locator('#ePrice').fill(price);
  await p.getByRole('button',{name:'➕ Add Item To Bill',exact:true}).click();await close();
 }
 await p.locator('#eSaleCustomer').fill('QA Line Removal');await p.locator('#entryBillDiscountType').selectOption('amount');
 await p.locator('#entryBillDiscountValue').fill('3');await p.locator('#entryBillDiscountValue').press('Tab');
 date=await p.locator('#eDate').inputValue();await p.locator('#saveBtn').click();await success();
 }
 const lines=await p.evaluate(ids=>data.transactions.filter(t=>t.type==='sale'&&!ids.includes(t.id)),ids);
 assert.equal(lines.length,2);assert.equal(lines[0].billId,lines[1].billId);
 const posted=await snap();log('Posted',lines[0].billId,JSON.stringify(posted));
 assert.deepEqual({...posted,value:undefined},{...base,qty:base.qty-3,cash:cents(base.cash+27),value:undefined});
 const before=await bill(lines[0].id);assert.equal(Number(before.bill_discount),3);

 await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');
 const one=lines.find(x=>Number(x.qty)===1),two=lines.find(x=>Number(x.qty)===2);
 await del(one.billId,one.id);
 const after=await p.evaluate(ids=>data.transactions.filter(t=>t.type==='sale'&&!ids.includes(t.id)),ids);
 assert.equal(after.length,1,'only the sibling line should remain');
 const kept=await bill(after[0].id);
 assert.equal(kept.status,'posted');assert.equal(Number(kept.bill_discount),2);assert.deepEqual(kept.lines,[[2,10,20]]);
 const old=await bill(one.id);assert.equal(old.status,'reversed');
 const mid=await snap();log('PASS one line removed: sibling kept, discount 3 -> 2',old.invoice_no,'->',kept.invoice_no,JSON.stringify(mid));
 assert.deepEqual({...mid,value:undefined},{...base,qty:base.qty-2,cash:cents(base.cash+18),value:undefined});

 await del(after[0].billId,after[0].id);
 assert.equal((await bill(after[0].id)).status,'reversed');
 const end=await snap();assert.deepEqual(end,base);log('PASS last line cancels the bill; books back to baseline',JSON.stringify(end));
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
