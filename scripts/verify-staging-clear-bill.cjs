// Staging QA shop only. "Clear Bill" must clear the saved draft too: the
// cleared item must not come back after leaving the entry page, a reload, or
// on the next save. Nothing is posted; the books must not move.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 const ready=async()=>{await p.waitForFunction(()=>typeof runEngineCommand==='function'&&window.ACTIVE_SHOP_ID&&window.KoshApi&&typeof data!=='undefined'&&Array.isArray(data.transactions),null,{timeout:60000});await p.waitForTimeout(2500);
  assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);};
 await p.reload();await ready();
 const dialog=p.locator('#actionResultDialog');
 const close=async()=>{if(await dialog.isVisible())await dialog.getByRole('button',{name:'OK',exact:true}).click();};
 const cart=()=>p.evaluate(()=>({items:entryBillItems.length,draftItems:(readEntryDraft()?.items||[]).length}));
 const sales=()=>p.evaluate(async()=>(await KoshApi.selectAll('sales','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&select=id')).length);
 const before=await sales();
 await close();await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
 await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
 await p.locator('#eQty').fill('1');await p.locator('#ePrice').fill('10');
 await p.getByRole('button',{name:'➕ Add Item To Bill'}).click();await expect(dialog).toBeVisible();await close();
 assert.deepEqual(await cart(),{items:1,draftItems:1});console.log('added: cart 1, draft 1');
 await p.getByRole('button',{name:'🧹 Clear Bill'}).click();await close();
 assert.deepEqual(await cart(),{items:0,draftItems:0});console.log('cleared: cart 0, draft 0');
 await p.locator('#nav-report').click();await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
 assert.deepEqual(await cart(),{items:0,draftItems:0});console.log('after leaving and coming back: cart 0');
 await p.reload();await ready();await close();await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
 assert.deepEqual(await cart(),{items:0,draftItems:0});console.log('after reload: cart 0');
 assert.equal(await sales(),before,'nothing may be posted');
 console.log('PASS: Clear Bill clears the saved draft; nothing came back, nothing posted');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
