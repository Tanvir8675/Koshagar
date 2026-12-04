// Real UI dependency rejection on existing synthetic QA invoices with payments.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);
 const snapshot=()=>p.evaluate(async()=>{
  const tables=['sales','sale_lines','purchases','purchase_lines','payments','payment_allocations','party_bills','party_bill_offsets','cash_ledger','stock_lots','stock_lot_consumption'];
  return JSON.stringify(await Promise.all(tables.map(t=>KoshApi.selectAll(t,'shop_id=eq.'+ACTIVE_SHOP_ID+'&order=id'))));
 });
 const before=await snapshot();
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 await close();
 for(const [tab,input,list,invoice] of [['rTabSale','rSaleTxSearch','rTxList','INV-SEL-2026-000001'],['rTabPurchase','rPurchTxSearch','rPurchaseTxList','INV-PUR-2026-000001']]){
  if(process.argv.includes('--purchase-only')&&tab==='rTabSale')continue;
  const open=async()=>{await p.locator('#nav-report').click();await p.locator('#rDate').fill('2026-10-28');await p.locator('#rDate').press('Tab');await p.locator('#'+tab).click();await p.locator('#'+input).fill(invoice);};
  await open();await p.locator('#'+list).getByTitle('Edit this entry',{exact:true}).click();
  await p.locator('#etxPrice').fill(tab==='rTabPurchase'?'11':'21');await p.locator('#editTxForm').getByRole('button',{name:'✅ Save Changes',exact:true}).click();
  await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:30000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','error');
  await expect(p.locator('#actionResultDialog')).toContainText(/payment/i);
  assert.equal(await snapshot(),before);console.log('PASS paid invoice edit rejected, all checked DB rows unchanged:',invoice);await close();
  await p.locator('#editTxForm').getByRole('button',{name:'Cancel',exact:true}).click();await open();
  await p.locator('#'+list).getByTitle('Delete this entry',{exact:true}).click();await p.locator('#appConfirmOkBtn').click();
  await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:30000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','error');
  await expect(p.locator('#actionResultDialog')).toContainText(tab==='rTabPurchase'?/already been sold/i:/payment/i);
  assert.equal(await snapshot(),before);console.log('PASS invoice cancel dependency rejected, all checked DB rows unchanged:',invoice);await close();
 }
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
