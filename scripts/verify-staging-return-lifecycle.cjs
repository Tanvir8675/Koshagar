// Real UI writes, restricted to the existing synthetic QA shop in staging.
// One sale return followed by its normal cancellation; audit history remains.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));
 p.setDefaultTimeout(20000);
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID;
  const [stock,bills,cash]=await Promise.all(['v_stock_value','v_bill_balances','cash_ledger'].map(t=>KoshApi.selectAll(t,q)));
  return {qty:stock.reduce((s,x)=>s+Number(x.qty_in_lots),0),value:stock.reduce((s,x)=>s+Number(x.value),0),due:bills.filter(x=>x.direction==='receivable').reduce((s,x)=>s+Number(x.balance),0),cash:cash.reduce((s,x)=>s+(x.direction==='in'?1:-1)*Number(x.amount),0)};
 });
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const before=await snap();assert.equal(before.qty,5);assert.equal(before.due,29);
 await close();await p.locator('#nav-entry').click();await p.locator('#btnSaleReturn').click();
 await p.locator('#linkedTxSearch').fill('INV-SEL-2026-000001');await p.locator('#linkedTxResults > div').first().click();
 await p.locator('#eQty').fill('1');await p.locator('#eReturnReason').fill('QA frontend lifecycle 2026-10-31');
 await p.locator('#saveBtn').click();
 await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','success',{timeout:45000});
 const after=await snap();assert.deepEqual(after,{qty:6,value:60,due:9,cash:before.cash});
 const tx=await p.evaluate(()=>data.transactions.find(t=>t.type==='return'&&t.linkedTxId==='e8dc29c9-0f98-42de-bb0e-bfc9da8f7f2e'));
 assert.ok(tx?.id);console.log('Posted QA return line:',tx.id);
 await close();await p.locator('#nav-report').click();await p.locator('#rDate').fill('2026-10-31');await p.locator('#rDate').press('Tab');await p.locator('#rTabSale').click();
 const exact=p.locator('button.del-btn[onclick="deleteTx(\''+tx.id+'\')"]');
 await expect(exact).toBeVisible();await exact.click();await p.locator('#appConfirmOkBtn').click();
 await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:45000});
 await expect(p.locator('#actionResultDialog')).toContainText('Return cancelled and removed from balance',{timeout:45000});
 await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','success',{timeout:45000});
 assert.deepEqual(await snap(),before);await close();
 console.log('PASS actual staging UI sale return and cancellation: stock5/50 ->6/60 ->5/50, due29 ->9 ->29, cash unchanged. Reversed test history retained.');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
