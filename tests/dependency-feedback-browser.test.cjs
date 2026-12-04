// Real browser DOM + app/API handlers; synthetic RPC responses only. No login or DB write.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('../qa_output/node_modules/playwright');
const base=process.env.KOSH_TEST_URL||'http://localhost:4319';
test('dependency errors persist, explain undo, and dismiss safely on desktop/mobile', {timeout:60000},async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.KOSH_TEST_BROWSER||undefined});
 try{
  const context=await browser.newContext({serviceWorkers:'block'});
  const page=await context.newPage();const errors=[];let code='HAS_PAYMENTS',posts=0;
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===base)return route.continue();
   if(url.hostname==='test.invalid'&&url.pathname==='/rest/v1/rpc/reverse_document'&&req.method()==='POST'){
    posts++;return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({message:code+': Undo the linked entry first.'})});
   }
   return route.abort();
  });
  await page.goto(base);await page.waitForFunction(()=>window.__appBooted===true);
  await page.evaluate(()=>{
   // Isolate command feedback from auth; the network route cannot reach Supabase.
   window.__KOSHAGAR_SUPABASE_URL='https://test.invalid';
   window.KoshAgarConfig.supabaseUrl='https://test.invalid';
   window.ACTIVE_SHOP_ID='synthetic-feedback-shop';
   requireWriteAccess=()=>true;isReadOnlyMode=()=>false;
  });
  for(const width of [1280,390]){
   await page.setViewportSize({width,height:800});
   for(const nextCode of ['HAS_PAYMENTS','HAS_RETURNS','HAS_ACTIVE_RETURN','HAS_RETURN_SETTLEMENT','ADJUSTMENT_STOCK_CONSUMED','RETURN_STOCK_SOLD','PURCHASE_PARTLY_SOLD']){
    code=nextCode;const before=posts;
    const result=await page.evaluate(()=>runEngineCommand({server:()=>KoshApi.rpc('reverse_document',{p_shop:ACTIVE_SHOP_ID,p_type:'sale',p_id:'synthetic-bill'}),successToast:'Cancelled successfully'}));
    assert.equal(result,false);assert.equal(posts,before+1);
    const dialog=page.locator('#actionResultDialog');
    assert.equal(await dialog.isVisible(),true);assert.equal(await dialog.getAttribute('data-kind'),'error');
    assert.match(await page.locator('#actionResultMessage').textContent(),/Action blocked[\s\S]*undo/i);
    assert.equal(await page.locator('#actionResultRecover').isVisible(),false);
    const bounds=await dialog.boundingBox();assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width);
    if(width===390&&code==='HAS_PAYMENTS'){
     await page.waitForTimeout(5500);assert.equal(await dialog.isVisible(),true,'does not auto-dismiss');
    }
    await dialog.getByRole('button',{name:'OK',exact:true}).click();
    assert.equal(await dialog.isVisible(),false);
    assert.equal(await page.evaluate(()=>KoshApi.pendingWrite(ACTIVE_SHOP_ID)),null);
   }
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
