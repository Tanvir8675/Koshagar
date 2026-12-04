// Staging QA shop only. One-line removal on part-paid bills, through the real UI,
// checked against the database. Worked by hand before running:
//
// Purchase 1x10 + 2x10 = 30, invoice freight 6, paid 10 (cash out 10+6=16, owed 20).
//   Remove the 1x10 line: goods 20, freight STAYS 6, paid 10 stays (10 < 20),
//   so owed 10, cash unchanged, and stock value 20+6 = 26 for 2 units.
// Sale 1x20 + 2x20 = 60, discount 6, received 50 (owed 4).
//   Remove the 1x20 line: share round(6x20/60) = 2, discount 4, total 36.
//   Received 50 > 36, so it is capped at 36 (no overpayment): cash back 14, owed 0.
// Removing each bill's last line must return the books to the starting snapshot.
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
  const side=k=>c2(d.filter(x=>x.direction===k).reduce((a,x)=>a+Number(x.balance),0));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:side('receivable'),payable:side('payable')};
 });
 // The screen shows the invoice number as billId; the document is reached through a line.
 const doc=(kind,lineId)=>p.evaluate(async({kind,lineId})=>{
  const [lt,dt,fk]=kind==='sale'?['sale_lines','sales','sale_id']:['purchase_lines','purchases','purchase_id'];
  const [ln]=await KoshApi.select(lt,'id=eq.'+lineId+'&select='+fk);
  const [d]=await KoshApi.select(dt,'id=eq.'+ln[fk]+'&select=*');
  const l=await KoshApi.selectAll(lt,fk+'=eq.'+ln[fk]+'&select=qty_base,unit_price,line_total&order=line_no');
  return {status:d.status,invoice:d.invoice_no,discount:Number(d.bill_discount||0),freight:Number(d.extra_cost||0),lines:l.map(x=>[Number(x.qty_base),Number(x.unit_price),Number(x.line_total)])};
 },{kind,lineId});
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:45000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','success');await close();};
 const linesOf=(kind,ids)=>p.evaluate(({kind,ids})=>data.transactions.filter(t=>t.type===kind&&!ids.includes(t.id)),{kind,ids});
 const del=async(kind,date,billId,lineId)=>{
  await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');
  if(kind==='sale'){await p.locator('#rTabSale').click();await p.locator('#rSaleTxSearch').fill(billId);}
  else{await p.locator('#rTabPurchase').click();await p.locator('#rPurchTxSearch').fill(billId);}
  await p.locator(`button[onclick="deleteTx('${lineId}')"]:visible`).click();await p.locator('#appConfirmOkBtn').click();await success();
 };
 const enter=async(kind,items)=>{
  await close();await p.locator('#nav-entry').click();await p.locator(kind==='sale'?'#btnSale':'#btnBuy').click();
  for(const [qty,price] of items){
   await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
   await p.locator('#eQty').fill(qty);await p.locator('#ePrice').fill(price);
   await p.getByRole('button',{name:'➕ Add Item To Bill',exact:true}).click();await close();
  }
 };

 const base=await snap();log('Partial baseline',JSON.stringify(base));assert.ok(base.qty>=3);

 // ---- Purchase: part paid, invoice freight ----
 let ids=await p.evaluate(()=>data.transactions.filter(t=>t.type==='purchase').map(t=>t.id));
 await enter('purchase',[['1','10'],['2','10']]);
 await p.locator('#eSupplier').fill('QA Supplier');await p.locator('#eSupplierPhone').fill('01700000001');await p.locator('#eSupplierPhone').press('Tab');
 await p.locator('#entryBillExtraCostValue').fill('6');await p.locator('#entryBillExtraCostValue').press('Tab');
 if(!await p.locator('#isPartialPay').isChecked())await p.locator('#isPartialPay').locator('..').click();
 await p.locator('#eSupplierPaid').fill('10');
 let date=await p.locator('#eDate').inputValue();await p.locator('#saveBtn').click();await success();
 let lines=await linesOf('purchase',ids);assert.equal(lines.length,2);
 let s=await snap();log('Purchase posted',lines[0].billId,JSON.stringify(s),JSON.stringify(await doc('purchase',lines[0].id)));
 assert.deepEqual(s,{...base,qty:base.qty+3,value:cents(base.value+36),cash:cents(base.cash-16),payable:cents(base.payable+20)});
 let one=lines.find(x=>Number(x.qty)===1);
 await del('purchase',date,one.billId,one.id);
 let left=await linesOf('purchase',ids);assert.equal(left.length,1,'only the sibling purchase line should remain');
 let kept=await doc('purchase',left[0].id);
 assert.equal(kept.status,'posted');assert.equal(kept.freight,6);assert.deepEqual(kept.lines,[[2,10,20]]);
 assert.equal((await doc('purchase',one.id)).status,'reversed');
 s=await snap();log('PASS purchase line removed: freight kept 6, owed 20 -> 10',kept.invoice,JSON.stringify(s));
 assert.deepEqual(s,{...base,qty:base.qty+2,value:cents(base.value+26),cash:cents(base.cash-16),payable:cents(base.payable+10)});
 await del('purchase',date,left[0].billId,left[0].id);
 assert.deepEqual(await snap(),base);log('PASS purchase last line cancels; baseline restored');

 // ---- Sale: part paid, bill discount; received above the new total is capped ----
 ids=await p.evaluate(()=>data.transactions.filter(t=>t.type==='sale').map(t=>t.id));
 await enter('sale',[['1','20'],['2','20']]);
 await p.locator('#eSaleCustomer').fill('QA Customer');await p.locator('#eSaleCustomerPhone').fill('01700000002');await p.locator('#eSaleCustomerPhone').press('Tab');
 await p.locator('#entryBillDiscountType').selectOption('amount');await p.locator('#entryBillDiscountValue').fill('6');await p.locator('#entryBillDiscountValue').press('Tab');
 if(!await p.locator('#isCreditSale').isChecked())await p.locator('#isCreditSale').locator('..').click();
 await p.locator('#ePaidAmt').fill('50');
 date=await p.locator('#eDate').inputValue();await p.locator('#saveBtn').click();await success();
 lines=await linesOf('sale',ids);assert.equal(lines.length,2);
 s=await snap();log('Sale posted',lines[0].billId,JSON.stringify(s),JSON.stringify(await doc('sale',lines[0].id)));
 assert.deepEqual({...s,value:0},{...base,qty:base.qty-3,cash:cents(base.cash+50),receivable:cents(base.receivable+4),value:0});
 one=lines.find(x=>Number(x.qty)===1);
 await del('sale',date,one.billId,one.id);
 left=await linesOf('sale',ids);assert.equal(left.length,1,'only the sibling sale line should remain');
 kept=await doc('sale',left[0].id);
 assert.equal(kept.status,'posted');assert.equal(kept.discount,4);assert.deepEqual(kept.lines,[[2,20,40]]);
 s=await snap();log('PASS sale line removed: discount 6 -> 4, received capped 50 -> 36, owed 0',kept.invoice,JSON.stringify(s));
 assert.deepEqual({...s,value:0},{...base,qty:base.qty-2,cash:cents(base.cash+36),receivable:base.receivable,value:0});
 await del('sale',date,left[0].billId,left[0].id);
 assert.deepEqual(await snap(),base);log('PASS sale last line cancels; baseline restored');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
