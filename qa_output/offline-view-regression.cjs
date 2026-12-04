const {chromium}=require('playwright');
(async()=>{
 let browser;for(const host of ['127.0.0.1','[::1]']){try{browser=await chromium.connectOverCDP(`http://${host}:9225`,{timeout:3000});break;}catch{}}
 if(!browser)throw Error('Staging browser unavailable');
 const context=browser.contexts()[0],page=context.pages().find(p=>p.url()==='http://127.0.0.1:4174/');
 if(!page)throw Error('Staging tab missing');
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.KoshTotals?.billsLoaded()&&!window.__READ_ONLY,{},{timeout:15000});
 const scope=await page.evaluate(()=>({project:window.__KOSHAGAR_SUPABASE_URL,shop:window.ACTIVE_SHOP_ID}));
 if(scope.project!=='https://pntsyrtjjpdfdswxbufb.supabase.co')throw Error('Not staging');
 const baseline=await page.evaluate(()=>JSON.stringify(data.products));
 let writes=0;const observer=req=>{if(req.url().includes('supabase.co/rest/v1/')&&req.method()!=='GET'&&!/rpc\/(cash_summary|profit_summary|business_snapshot|product_sales_summary|purchase_report_summary|purchase_report_breakdown)/.test(req.url()))writes++;};
 page.on('request',observer);
 await context.setOffline(true);
 try{
  await page.evaluate(()=>loadData());
  await page.evaluate(()=>renderDashboard());
  const state=await page.evaluate(()=>({readonly:window.__READ_ONLY,cached:window.__CACHED_SNAPSHOT_AVAILABLE,banner:!!document.getElementById('offlineBanner'),dashboard:document.getElementById('dashStats').innerText,products:data.products.length,enabledEntryFields:[...document.querySelectorAll('#page-entry input')].filter(e=>!e.disabled).length}));
  if(!state.readonly||!state.cached||!state.banner||/unavailable/.test(state.dashboard)||state.enabledEntryFields)throw Error(JSON.stringify(state));
  await page.evaluate(()=>renderPurchaseReport());
  const report=await page.locator('#rPurchaseStats').innerText();if(/unavailable/.test(report))throw Error(report);
  await page.locator('#nav-stock').click();
  await page.locator('#stockSearch').fill('QA');
  if(await page.locator('#stockSearch').isDisabled())throw Error('Stock search disabled');
  if(await page.evaluate(()=>JSON.stringify(data.products))!==baseline)throw Error('Cached products changed');
  await page.locator('#nav-report').click();
  await page.locator('#rType').selectOption('daily');
  await page.locator('#rDate').fill('2026-10-28');
  await page.locator('#rDate').dispatchEvent('change');
  const reports=await page.evaluate(()=>{renderSaleReport();renderLedgerReport();renderPurchaseReport();return ['rStats','rLedgerStats','rPurchaseStats'].map(id=>document.getElementById(id).textContent);});
  if(reports.some(t=>!t.trim()||/unavailable|NaN|undefined/.test(t)))throw Error('Cached report unreadable: '+JSON.stringify(reports));
  console.log(JSON.stringify({offlineReadOnly:true,dashboardReadable:true,allThreeReportsReadable:true,entryDisabled:true,stockSearchWorks:true,reportDateFilterWorks:true,productsPreserved:true,productCount:state.products}));
 }finally{await context.setOffline(false);await page.evaluate(()=>loadData());}
 await page.waitForFunction(()=>!window.__READ_ONLY&&!document.getElementById('offlineBanner'));
 const restored=await page.evaluate(()=>({disabled:!!document.querySelector('#page-entry input[data-cache-disabled]'),filtersDisabled:document.getElementById('rDate').disabled}));
 if(restored.disabled||restored.filtersDisabled)throw Error('Controls did not recover');
 page.off('request',observer);
 console.log(JSON.stringify({reconnected:true,bannerRemoved:true,controlsRestored:true,unexpectedWriteRequests:writes}));
 if(writes)throw Error('Unexpected request requires review');
 process.exit(0);
})().catch(e=>{console.error(e.message);process.exit(1)});
