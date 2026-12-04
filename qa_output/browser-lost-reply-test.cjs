const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9223');
 const page=browser.contexts()[0].pages().find(p=>p.url().startsWith('http://127.0.0.1:4174/'));
 if(!page)throw Error('Staging tab missing');page.setDefaultTimeout(15000);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.KoshTotals?.billsLoaded()&&!window.__READ_ONLY);
 const scope=await page.evaluate(()=>({shop:window.ACTIVE_SHOP_ID,project:window.__KOSHAGAR_SUPABASE_URL}));
 if(scope.shop!=='c6ae3df7-8d34-4291-a28f-5caadebf81be'||scope.project!=='https://pntsyrtjjpdfdswxbufb.supabase.co')throw Error('Unexpected test target');
 const before=await page.evaluate(()=>KoshApi.select('payments','shop_id=eq.c6ae3df7-8d34-4291-a28f-5caadebf81be&direction=eq.in&status=eq.posted&select=id,amount'));
 if(before.length!==2||before.reduce((n,p)=>n+Number(p.amount),0)!==50)throw Error('Fixture changed; inspect payments before retrying test');
 await page.locator('#nav-credit').click();await page.getByRole('button',{name:'💰 Pay This Bill',exact:true}).click();await page.locator('#pmAmount').fill('10');
 let attempts=0;const keys=[];let routeError=false;
 const pattern='**/rest/v1/rpc/record_payment';
 await page.route(pattern,async route=>{try{
  attempts++;keys.push(route.request().postDataJSON().p_payload.idempotency_key);
  if(attempts===1){const result=await route.fetch();if(!result.ok())throw Error('Posting rejected');await result.dispose();await route.abort();}
  else await route.continue();
 }catch{routeError=true;await route.abort().catch(()=>{});}});
 try{
  await page.getByRole('button',{name:'✅ Save',exact:true}).click();
  await page.locator('#pmAmount').waitFor({state:'hidden',timeout:25000});
 }finally{await page.unroute(pattern);}
 const after=await page.evaluate(()=>KoshApi.select('payments','shop_id=eq.c6ae3df7-8d34-4291-a28f-5caadebf81be&direction=eq.in&status=eq.posted&select=id,amount'));
 const total=after.reduce((n,p)=>n+Number(p.amount),0);
 if(routeError||attempts!==2||keys[0]!==keys[1]||after.length!==3||total!==60)throw Error('Lost reply test failed; inspect test shop');
 console.log(JSON.stringify({passed:true,attempts,sameKey:true,postedCustomerPayments:after.length,totalPaid:total,expectedCustomerDue:20}));
 process.exit(0);
})().catch(e=>{console.error(String(e.message).split('\n')[0]);process.exit(1);});
