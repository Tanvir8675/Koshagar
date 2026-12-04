// Actual authenticated staging UI, simulated database outage. No business writes.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const b=await chromium.connectOverCDP('http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));
 p.setDefaultTimeout(20000);let outage=false,writes=0;
 const route=async r=>{
  if(r.request().method()==='POST'&&/\/rest\/v1\/rpc\/(post_|record_payment|reverse_|edit_document|set_opening_cash)/.test(r.request().url())){writes++;return r.abort();}
  if(outage)return r.abort('internetdisconnected');
  return r.continue();
 };
 const closeDialog=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const snapshot=()=>p.evaluate(async()=>JSON.stringify(await KoshApi.selectAll('payments','shop_id=eq.'+ACTIVE_SHOP_ID+'&select=id,amount,status&order=id')));
 await p.route('https://pntsyrtjjpdfdswxbufb.supabase.co/**',route);
 try{
  assert.equal(await p.evaluate(()=>window.ACTIVE_SHOP_ID),'c6ae3df7-8d34-4291-a28f-5caadebf81be');
  const before=await snapshot();
  await closeDialog();await p.locator('#nav-stock').click();await p.locator('#stockSearch').fill('QA Test Widget');
  await expect(p.locator('#stockList')).toContainText('QA Test Widget');
  const stockBefore=await p.locator('#stockListRows').innerText();
  outage=true;await p.reload();await expect(p.locator('#offlineBanner')).toBeVisible({timeout:45000});
  await expect(p.locator('#offlineBanner')).toContainText('showing your books as of');
  await expect(p.locator('#offlineBanner')).not.toContainText('an earlier session');
  await closeDialog();
  await p.locator('#nav-stock').click();await expect(p.locator('#stockSearch')).toBeEnabled();
  await p.locator('#stockSearch').fill('QA Test Widget');
  await expect.poll(()=>p.locator('#stockListRows').innerText()).toBe(stockBefore);
  await p.locator('#nav-entry').click();await expect(p.locator('#eQty')).toBeDisabled();await expect(p.locator('#ePrice')).toBeDisabled();
  await p.locator('#nav-credit').click();await expect(p.locator('#creditSearch')).toBeEnabled();
  await p.locator('#creditModeSupplier').click();await p.locator('#creditSearch').fill('INV-PUR-2026-000001');
  await expect(p.locator('#page-credit')).toContainText('QA Supplier');
  await expect(p.locator('#page-credit')).toContainText('70');
  await p.locator('#nav-report').click();await expect(p.locator('#rDate')).toBeEnabled();
  await p.locator('#rDate').fill('2026-10-28');await p.locator('#rDate').press('Tab');
  await p.locator('#rTabPurchase').click();await p.locator('#rPurchTxSearch').fill('INV-PUR-2026-000001');
  await expect(p.locator('#rPurchaseTxList')).toContainText('INV-PUR-2026-000001');
  outage=false;await p.locator('#offlineBanner').getByRole('button',{name:'Try again'}).click();
  await expect(p.locator('#offlineBanner')).toHaveCount(0,{timeout:45000});
  await closeDialog();
  await p.locator('#nav-entry').click();await expect(p.locator('#eQty')).toBeEnabled();await expect(p.locator('#ePrice')).toBeEnabled();
  assert.equal(await snapshot(),before);assert.equal(writes,0);
  console.log('PASS: database outage reload retains stock, credit and report search; dated read-only banner; entry fields disabled; reconnect restores inputs; payments unchanged; zero financial POST attempts.');
 }finally{
  outage=false;await p.unroute('https://pntsyrtjjpdfdswxbufb.supabase.co/**',route);
  if(await p.locator('#offlineBanner').isVisible())await p.locator('#offlineBanner').getByRole('button',{name:'Try again'}).click();
 }
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
