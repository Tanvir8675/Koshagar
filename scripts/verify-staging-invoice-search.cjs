// Read-only authenticated UI checks. Leaves browser open, never posts business data.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const b=await chromium.connectOverCDP('http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(p=>p.url().startsWith('http://127.0.0.1:4174'));
 p.setDefaultTimeout(15000);let blocked=0;
 const route=async r=>{if(r.request().method()==='POST'&&/\/rpc\/(post_|record_payment|reverse_|edit_document|set_opening_cash)/.test(r.request().url())){blocked++;await r.abort();}else await r.continue();};
 await p.route('**/rest/v1/**',route);
 try{
  await p.reload();await p.waitForFunction(()=>window.__appBooted&&window.ACTIVE_SHOP_ID);
  const state=await p.evaluate(()=>({project:__KOSHAGAR_SUPABASE_URL,shop:ACTIVE_SHOP_ID}));
  assert.equal(state.project,'https://pntsyrtjjpdfdswxbufb.supabase.co');assert.equal(state.shop,'c6ae3df7-8d34-4291-a28f-5caadebf81be');
  const snapshot=()=>p.evaluate(async()=>JSON.stringify(await KoshApi.selectAll('payments','shop_id=eq.'+ACTIVE_SHOP_ID+'&select=id,amount,status&order=id')));
  const before=await snapshot();
  const dialog=p.locator('#actionResultDialog');if(await dialog.isVisible())await dialog.getByRole('button',{name:'OK',exact:true}).click();
  await p.locator('#nav-credit').click();
  for(const [mode,printed,stored] of [['Customer','INV-SEL-2026-000001','INV-2026-000001'],['Supplier','INV-PUR-2026-000001','PUR-2026-000001']]){
   await p.locator('#creditMode'+mode).click();
   for(const q of [printed,stored]){await p.locator('#creditSearch').fill(q);await expect(p.locator('#page-credit')).toContainText('Bill '+printed);}
   await p.locator('#creditSearch').fill('INV-PUR-2099-999999');await expect(p.locator('#page-credit')).not.toContainText('Bill '+printed);
  }
  await p.locator('#creditSearch').fill('');
  await p.locator('#nav-report').click();await p.locator('#rDate').fill('2026-10-28');await p.locator('#rDate').press('Tab');
  for(const [tab,input,list,printed,stored] of [['rTabSale','rSaleTxSearch','rTxList','INV-SEL-2026-000001','INV-2026-000001'],['rTabPurchase','rPurchTxSearch','rPurchaseTxList','INV-PUR-2026-000001','PUR-2026-000001']]){
   await p.locator('#'+tab).click();
   for(const q of [printed,stored]){await p.locator('#'+input).fill(q);await expect(p.locator('#'+list)).toContainText(printed);}
   // Reproduce full report re-render, which previously overwrote search results.
   await p.locator('#'+input).fill(printed);await p.locator('#rType').selectOption('monthly');
   await expect(p.locator('#'+list)).toContainText(printed);await p.waitForTimeout(1500);await expect(p.locator('#'+list)).toContainText(printed);
   await p.locator('#rType').selectOption('daily');await expect(p.locator('#'+list)).toContainText(printed);
   await p.locator('#'+input).fill('INV-PUR-2099-999999');await expect(p.locator('#'+list)).toContainText('No matching transactions');
   await p.locator('#'+input).fill('');
  }
  await p.locator('#nav-entry').click();
  for(const [button,query] of [['btnSaleReturn','INV-SEL-2026-000001'],['btnPurchaseReturn','INV-PUR-2026-000001']]){
   await p.locator('#'+button).click();await p.locator('#linkedTxSearch').fill(query);
   await expect(p.locator('#linkedTxResults')).toContainText('QA Test Widget');
   await p.locator('#linkedTxSearch').fill('INV-PUR-2099-999999');await expect(p.locator('#linkedTxResults')).toContainText('No matching transactions');
  }
  await p.locator('#linkedTxSearch').fill('');await p.locator('#nav-credit').click();
  assert.equal(await snapshot(),before);assert.equal(blocked,0);
  console.log('PASS: actual staging UI credit/report/return-picker search; printed/stored IDs; nonexistent IDs; full report redraw; payment rows unchanged; zero financial POST attempts.');
 }finally{await p.unroute('**/rest/v1/**',route);}
 process.exit(0);
})().catch(e=>{console.error(e.message);process.exit(1);});
