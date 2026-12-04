// Browser Web Locks + durable recovery simulation. All payment POSTs intercepted.
const {chromium}=require('playwright');const assert=require('assert/strict');
(async()=>{
 let browser;for(const host of ['127.0.0.1','[::1]'])try{browser=await chromium.connectOverCDP(`http://${host}:9225`,{timeout:3000});break;}catch{}
 if(!browser)throw Error('Staging browser unavailable');const context=browser.contexts()[0];const a=context.pages().find(p=>p.url()==='http://127.0.0.1:4174/');if(!a)throw Error('Staging tab missing');
 const shop='c6ae3df7-8d34-4291-a28f-5caadebf81be';
 const scope=await a.evaluate(()=>({shop:ACTIVE_SHOP_ID,project:window.__KOSHAGAR_SUPABASE_URL,pending:!!KoshApi.pendingWrite(ACTIVE_SHOP_ID)}));
 assert.equal(scope.project,'https://pntsyrtjjpdfdswxbufb.supabase.co');assert.equal(scope.shop,shop);assert.equal(scope.pending,false);
 const paymentRows=()=>a.evaluate(shop=>KoshApi.selectAll('payments','shop_id=eq.'+shop+'&select=id,amount,status&order=id'),shop);
 const before=await paymentRows();
 const b=context.pages().find(p=>p.url()==='http://127.0.0.1:4174/?qa=shared-tabs');if(!b)throw Error('Second signed-in staging tab missing');
 assert.equal(await b.evaluate(()=>ACTIVE_SHOP_ID),shop);
 await a.evaluate(()=>localStorage.setItem('qa.same-storage-probe','shared'));
 assert.equal(await b.evaluate(()=>localStorage.getItem('qa.same-storage-probe')),'shared');
 await a.evaluate(()=>localStorage.removeItem('qa.same-storage-probe'));
 const pattern='**/rest/v1/rpc/record_payment';let release;const held=new Promise(r=>release=r);let calls=0,bodies=[],mode='fail';
 const intercept=async route=>{
  calls++;bodies.push(route.request().postData());
  if(mode==='recover')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,payment_id:'intercepted-simulation-only'})});
  if(calls===1)await held;
  await route.abort();
 };
 await a.route(pattern,intercept);await b.route(pattern,intercept);
 const submit=(page,key)=>page.evaluate(async({shop,key})=>{try{await KoshApi.rpc('record_payment',{p_shop:shop,p_payload:{idempotency_key:key,amount:1,direction:'in',business_date:'2026-10-29'}});return 'unexpected-success';}catch(e){return e.code||e.message;}},{shop,key});
 try{
  const first=submit(a,'sim-two-tabs-first');
  for(let i=0;i<50&&calls<1;i++)await new Promise(r=>setTimeout(r,50));assert.equal(calls,1);
  const second=submit(b,'sim-two-tabs-second');
  await new Promise(r=>setTimeout(r,300));assert.equal(calls,1,'second tab waits for first request lock');
  release();const outcomes=await Promise.all([first,second]);assert.deepEqual(outcomes,['WRITE_OUTCOME_UNKNOWN','WRITE_OUTCOME_UNKNOWN']);
  assert.equal(calls,2,'only first tab sends, including its identical retry');assert.equal(bodies[0],bodies[1]);
  await b.reload({waitUntil:'domcontentloaded'});await b.waitForFunction(()=>!!window.KoshApi?.pendingWrite(window.ACTIVE_SHOP_ID));
  mode='recover';await b.evaluate(shop=>KoshApi.recoverPending(shop),shop);
  assert.equal(calls,3);assert.equal(bodies[2],bodies[0]);assert.equal(await a.evaluate(shop=>KoshApi.pendingWrite(shop),shop),null);
  assert.deepEqual(await paymentRows(),before);
  console.log(JSON.stringify({simulationOnly:true,twoTabsSerialized:true,unknownBlocksSecondTab:true,reloadRetainsRequest:true,recoverySameBody:true,paymentRowsUnchanged:true}));
 }finally{release();await a.unroute(pattern);await b.unroute(pattern);}
 await a.reload({waitUntil:'domcontentloaded'});await b.reload({waitUntil:'domcontentloaded'});
 process.exit(0);
})().catch(e=>{console.error(e.message);process.exit(1)});
