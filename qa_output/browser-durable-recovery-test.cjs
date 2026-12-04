// UI simulation only: every payment POST is intercepted; none reaches Supabase.
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.connectOverCDP('http://[::1]:9223');
 const page=browser.contexts()[0].pages().find(p=>p.url()==='http://127.0.0.1:4174/');
 if(!page)throw Error('Staging tab missing');page.setDefaultTimeout(15000);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.KoshTotals?.billsLoaded()&&!window.__READ_ONLY);
 const scope=await page.evaluate(()=>({shop:ACTIVE_SHOP_ID,project:window.__KOSHAGAR_SUPABASE_URL,pending:!!KoshApi.pendingWrite(ACTIVE_SHOP_ID)}));
 if(scope.shop!=='c6ae3df7-8d34-4291-a28f-5caadebf81be'||scope.project!=='https://pntsyrtjjpdfdswxbufb.supabase.co'||scope.pending)throw Error('Wrong scope or prior unresolved request');
 const payments=()=>page.evaluate(()=>KoshApi.select('payments','shop_id=eq.c6ae3df7-8d34-4291-a28f-5caadebf81be&direction=eq.in&status=eq.posted&select=id,amount'));
 const before=await payments();const sum=rows=>rows.reduce((n,p)=>n+Number(p.amount),0);
 if(sum(before)!==71)throw Error('Expected paid baseline 71; do not rerun blindly');
 if(await page.locator('#actionResultDialog[open]').count())await page.getByRole('button',{name:'OK',exact:true}).click();
 await page.locator('#nav-credit').click();await page.getByRole('button',{name:'💰 Pay This Bill',exact:true}).click();await page.locator('#pmAmount').fill('1');
 let attempts=0,routeError=false;const bodies=[];const pattern='**/rest/v1/rpc/record_payment';
 await page.route(pattern,async route=>{try{
   attempts++;bodies.push(route.request().postData());
   await route.abort();
 }catch{routeError=true;await route.abort().catch(()=>{});}});
 try {
   await page.getByRole('button',{name:'✅ Save',exact:true}).click();
   await page.locator('#actionResultDialog[data-kind="unknown"][open]').waitFor({state:'visible',timeout:30000});
 }finally{await page.unroute(pattern);}
 if(routeError||attempts!==2||bodies[0]!==bodies[1])throw Error('Interrupted-write test setup failed');
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('#actionResultRecover').waitFor({state:'visible'});
 let recoveryRequests=0,sameBody=false;
 await page.route(pattern,route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,payment_id:'simulated-recovery-only'})}));
 const observer=request=>{if(request.url().endsWith('/rpc/record_payment')){recoveryRequests++;sameBody=request.postData()===bodies[0];}};
 page.on('request',observer);
 await page.locator('#actionResultRecover').click();
 await page.locator('#actionResultDialog[data-kind="success"][open]').waitFor({state:'visible',timeout:30000});
 page.off('request',observer);
 await page.unroute(pattern);
 await page.getByRole('button',{name:'OK',exact:true}).click();
 await page.waitForFunction(()=>window.KoshTotals?.billsLoaded()&&!window.__READ_ONLY&&!KoshApi.pendingWrite(ACTIVE_SHOP_ID));
 const after=await payments();
 if(recoveryRequests!==1||!sameBody||after.length!==before.length||sum(after)!==71)throw Error('Simulation changed real data or lost original request');
 console.log(JSON.stringify({passed:true,simulationOnly:true,initialAttempts:attempts,recoveryRequests,sameBody,databaseUnchanged:true,totalPaid:71}));
 process.exit(0);
})().catch(()=>{console.error('Durable recovery test did not complete; inspect staging before retry.');process.exit(1);});
