// Authenticated QA UI: create credit bill, partial return, blocked edit/cancel,
// undo return, cancel bill. Normal reversed test history remains in staging.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const logFile=path.resolve(__dirname,'../qa_output/active-return-guards.log');
const originalLog=console.log;
console.log=(...args)=>{fs.appendFileSync(logFile,new Date().toISOString()+' '+args.join(' ')+'\n');originalLog(...args);};
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID;
  const [stock,cash,bills]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  const cents=n=>Math.round(n*100)/100;
  return {qty:stock.reduce((s,x)=>s+Number(x.qty_in_lots),0),value:cents(stock.reduce((s,x)=>s+Number(x.value),0)),cash:cents(cash.reduce((s,x)=>s+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:cents(bills.filter(x=>x.direction==='receivable').reduce((s,x)=>s+Number(x.balance),0)),payable:cents(bills.filter(x=>x.direction==='payable').reduce((s,x)=>s+Number(x.balance),0))};
 });
 const records=()=>p.evaluate(async()=>JSON.stringify(await Promise.all(['sales','sale_lines','purchases','purchase_lines','returns','return_lines','party_bills','party_bill_offsets','payments','payment_allocations','cash_ledger','stock_lots','stock_lot_consumption'].map(t=>KoshApi.selectAll(t,'shop_id=eq.'+ACTIVE_SHOP_ID+'&order=id')))));
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:45000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','success');await close();};
 const button=(fn,id)=>p.locator('button[onclick="'+fn+'(\''+id+'\')"]:visible');
 const baseline=await snap();assert.deepEqual(baseline,{qty:5,value:50,cash:141,receivable:29,payable:70});
 for(const kind of ['sale','purchase']){
  if(process.argv.includes('--purchase-only')&&kind==='sale')continue;
  const sale=kind==='sale',price=sale?20:10;
  const ids=await p.evaluate(kind=>data.transactions.filter(t=>t.type===kind).map(t=>t.id),kind);
  await close();await p.locator('#nav-entry').click();await p.locator(sale?'#btnSale':'#btnBuy').click();
  await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
  await p.locator('#eQty').fill('2');await p.locator('#ePrice').fill(String(price));
  if(sale){
   await p.locator('#eSaleCustomer').fill('QA Customer');await p.locator('#eSaleCustomerPhone').fill('01700000002');
   await p.locator('#eQty').click();
   if(!await p.locator('#isCreditSale').isChecked())await p.locator('#isCreditSale').locator('..').click();await p.locator('#ePaidAmt').fill('0');
  }else{
   await p.locator('#eSupplier').fill('QA Supplier');await p.locator('#eSupplierPhone').fill('01700000001');
   await p.locator('#eQty').click();
   if(!await p.locator('#isPartialPay').isChecked())await p.locator('#isPartialPay').locator('..').click();await p.locator('#eSupplierPaid').fill('0');
  }
  const date=await p.locator('#eDate').inputValue();await p.locator('#saveBtn').click();await success();
  const original=await p.evaluate(({kind,ids})=>data.transactions.find(t=>t.type===kind&&!ids.includes(t.id)),{kind,ids});assert.ok(original?.id);
  console.log('Created',kind,original.id,original.billId);
  const posted=await snap();assert.equal(posted.cash,baseline.cash);assert.equal(posted.qty,sale?3:7);
  await p.locator('#nav-entry').click();await p.locator(sale?'#btnSaleReturn':'#btnPurchaseReturn').click();
  await p.locator('#linkedTxSearch').fill(original.billId);await p.locator('#linkedTxResults > div').first().click();await p.locator('#eQty').fill('1');await p.locator('#eReturnReason').fill('QA active return guards');await p.locator('#saveBtn').click();await success();
  const returned=await p.evaluate(id=>data.transactions.find(t=>t.type==='return'&&t.linkedTxId===id),original.id);assert.ok(returned?.id);console.log('Returned',returned.id);
  const withReturn=await snap();assert.equal(withReturn.cash,baseline.cash);assert.equal(withReturn.qty,sale?4:6);assert.equal(withReturn.value,sale?40:60);
  const guardBaseline=await records();
  const open=async()=>{await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');await p.locator(sale?'#rTabSale':'#rTabPurchase').click();await p.locator(sale?'#rSaleTxSearch':'#rPurchTxSearch').fill(original.billId);};
  await open();await button('editTx',original.id).click();await p.locator('#etxPrice').fill(String(price+1));await p.locator('#editTxForm').getByRole('button',{name:'✅ Save Changes',exact:true}).click();
  await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:30000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','error');await expect(p.locator('#actionResultDialog')).toContainText(/return/i);assert.equal(await records(),guardBaseline);await close();
  await p.locator('#editTxForm').getByRole('button',{name:'Cancel',exact:true}).click();await open();await button('deleteTx',original.id).click();await p.locator('#appConfirmOkBtn').click();
  await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:30000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','error');await expect(p.locator('#actionResultDialog')).toContainText(/return/i);assert.equal(await records(),guardBaseline);await close();console.log('PASS',kind,'active-return edit/cancel rejected,13 DB tables unchanged');
  await open();await button('deleteTx',returned.id).click();await p.locator('#appConfirmOkBtn').click();await success();assert.deepEqual(await snap(),posted);
  await open();await button('deleteTx',original.id).click();await p.locator('#appConfirmOkBtn').click();await success();assert.deepEqual(await snap(),baseline);console.log('PASS',kind,'return then bill reversal restores QA baseline');
 }
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
