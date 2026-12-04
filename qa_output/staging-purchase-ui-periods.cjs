const {chromium}=require('playwright');
(async()=>{
 let browser;for(const host of ['127.0.0.1','[::1]']){try{browser=await chromium.connectOverCDP(`http://${host}:9225`,{timeout:3000});break;}catch{}}
 if(!browser)throw Error('Browser unavailable');const page=browser.contexts()[0].pages().find(p=>p.url()==='http://127.0.0.1:4174/');
 await page.locator('#nav-report').click();await page.getByRole('button',{name:'📦 Purchase',exact:true}).click();
 const results=[];
 for(const type of ['daily','weekly','monthly','yearly']){
  await page.locator('#rType').selectOption(type);await page.locator('#rDate').fill('2026-10-28');await page.locator('#rDate').dispatchEvent('change');
  const expected=await page.evaluate(async type=>{
   if(window.__KOSHAGAR_SUPABASE_URL!=='https://pntsyrtjjpdfdswxbufb.supabase.co')throw Error('Not staging');
   const range=KoshTotals.periodRange(type,'2026-10-28');const summary=await KoshApi.rpc('purchase_report_summary',{p_shop:ACTIVE_SHOP_ID,p_from:range.from,p_to:range.to});
   return {cost:fmt(summary.net_purchase_cost),due:fmt(summary.supplier_due_as_of)};
  },type);
  await page.waitForFunction(e=>{const t=document.getElementById('rPurchaseStats').textContent;return t.includes(e.cost)&&t.includes(e.due)&&!t.includes('unavailable')},expected,{timeout:10000});
  await page.waitForFunction(()=>!document.getElementById('rPurchaseBreakdown').textContent.includes('unavailable'),{},{timeout:10000});
  results.push({type,headlineMatchesDatabase:true,breakdownAvailable:true});
 }
 console.log(JSON.stringify(results));process.exit(0);
})().catch(e=>{console.error(e.message);process.exit(1)});
