// Staging QA shop only. The return note on the original line (report row AND
// printed invoice) must show returned qty + amount and remaining qty + value,
// and must agree with the database view v_return_line_summary.
// Worked by hand: sale 3x10 = 30, discount 1, fully paid 29. Return 1 unit:
// amount round(29x1/3) = 9.67, remaining 2 units worth 29-9.67 = 19.33.
// Cash: +29, then -9.67 refund = +19.33. Undo return + cancel sale -> baseline.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/return-note-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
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
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:45000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','success');await close();};
 const button=(fn,id)=>p.locator(`button[onclick="${fn}('${id}')"]:visible`);
 let date;
 const open=async billId=>{await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');await p.locator('#rTabSale').click();await p.locator('#rSaleTxSearch').fill(billId);};

 await close();
 const R=process.env.RESUME_SALE?{sale:process.env.RESUME_SALE,ret:process.env.RESUME_RETURN}:null;
 const base=R?JSON.parse(process.env.RESUME_BASELINE):await snap();log('Baseline',JSON.stringify(base));assert.ok(base.qty>=3);
 let sale,ret;
 if(R){sale=await p.evaluate(id=>data.transactions.find(t=>t.id===id),R.sale);ret=await p.evaluate(id=>data.transactions.find(t=>t.id===id),R.ret);date=sale.localDate;}
 else{
 const ids=await p.evaluate(()=>data.transactions.filter(t=>t.type==='sale').map(t=>t.id));
 await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
 await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
 await p.locator('#eQty').fill('3');await p.locator('#ePrice').fill('10');
 await p.getByRole('button',{name:'➕ Add Item To Bill',exact:true}).click();await close();
 await p.locator('#eSaleCustomer').fill('QA Return Note');
 await p.locator('#entryBillDiscountType').selectOption('amount');await p.locator('#entryBillDiscountValue').fill('1');await p.locator('#entryBillDiscountValue').press('Tab');
 date=await p.locator('#eDate').inputValue();await p.locator('#saveBtn').click();await success();
 sale=await p.evaluate(ids=>data.transactions.find(t=>t.type==='sale'&&!ids.includes(t.id)),ids);assert.ok(sale?.id);
 assert.deepEqual({...(await snap()),value:0},{...base,qty:base.qty-3,cash:cents(base.cash+29),value:0});
 log('Sale posted',sale.billId,sale.id);

 await close();await p.locator('#nav-entry').click();await p.locator('#btnSaleReturn').click();
 await p.locator('#linkedTxSearch').fill(sale.billId);await p.locator('#linkedTxResults > div').first().click();
 await p.locator('#eQty').fill('1');await p.locator('#eReturnReason').fill('QA return note check');await p.locator('#saveBtn').click();await success();
 ret=await p.evaluate(id=>data.transactions.find(t=>t.type==='return'&&String(t.linkedTxId)===String(id)),sale.id);assert.ok(ret?.id);
 const afterReturn=await snap();log('Returned',ret.id,JSON.stringify(afterReturn));
 assert.deepEqual({...afterReturn,value:0},{...base,qty:base.qty-2,cash:cents(base.cash+19.33),value:0});

 }
 // Database side
 const [row]=await p.evaluate(async id=>KoshApi.select('v_return_line_summary','line_id=eq.'+id+'&select=*'),sale.id);
 log('DB summary',JSON.stringify(row));
 assert.deepEqual([Number(row.returned_qty),Number(row.returned_amount),Number(row.remaining_qty),Number(row.remaining_amount)],[1,9.67,2,19.33]);

 // Screen side: report row note
 await open(sale.billId);
 const rowText=(await p.locator('#rTxList').innerText()).replace(/\s+/g,' ');
 log('Report row text',JSON.stringify(rowText.slice(0,600)));
 for(const want of [/Returned: 1 PCS/i,/Return amount: ৳\s?9\.67/,/Remaining: 2 PCS/i,/Remaining goods value: ৳\s?19\.33/]) assert.match(rowText,want);
 {const note=p.locator('#rTxList div',{hasText:/^Returned: 1 PCS/}).last();await note.scrollIntoViewIfNeeded();
  await note.locator('xpath=ancestor::*[contains(@class,"tx-item") or contains(@class,"card")][1]').screenshot({path:'qa_output/return-note-report.png'}).catch(()=>note.screenshot({path:'qa_output/return-note-report.png'}));}

 // Screen side: printed invoice
 // Bill rows are grouped; the Invoice button sits on the bill header.
 await p.locator('#rTxList button[title="Print invoice"]:visible').last().click();await expect(p.locator('#invoicePreview')).toBeVisible();
 const inv=(await p.locator('#invoicePreview').innerText()).replace(/\s+/g,' ');
 log('Invoice text',JSON.stringify(inv.slice(0,900)));
 for(const want of [/Returned: 1 PCS/i,/Return amount: ৳\s?9\.67/,/Remaining: 2 PCS/i,/Remaining goods value: ৳\s?19\.33/]) assert.match(inv,want);
 {const t=p.locator('#invoicePreview table',{hasText:'Return amount'}).last();await t.scrollIntoViewIfNeeded();await t.screenshot({path:'qa_output/return-note-invoice.png'});}
 await p.evaluate(()=>closeInvoiceModal());
 log('PASS return note matches the database on the report row and the invoice');

 // Clean up through the screen: undo the return, then cancel the sale.
 await open(sale.billId);await button('deleteTx',ret.id).click();await p.locator('#appConfirmOkBtn').click();await success();
 assert.deepEqual({...(await snap()),value:0},{...base,qty:base.qty-3,cash:cents(base.cash+29),value:0});
 await open(sale.billId);await button('deleteTx',sale.id).click();await p.locator('#appConfirmOkBtn').click();await success();
 assert.deepEqual(await snap(),base);log('PASS return undone and sale cancelled; baseline restored');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
