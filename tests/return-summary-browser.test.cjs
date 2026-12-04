// Actual app renderers in Chromium; synthetic records, all external traffic blocked.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('../qa_output/node_modules/playwright');
const base=process.env.KOSH_TEST_URL||'http://localhost:4319';
test('return comments and printed invoice share database summary including fractional units', {timeout:60000},async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.KOSH_TEST_BROWSER||undefined});
 try{
  const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.goto(base);await page.waitForFunction(()=>window.__appBooted===true);
  for(const width of [1280,390]){
   await page.setViewportSize({width,height:850});
   for(const kind of ['sale','purchase']){
    await page.evaluate(kind=>{
     const original={id:'fixture-line',type:kind,date:'2026-10-31T12:00:00',productId:'fixture-product',qty:1,total:100,price:100,
      billId:kind==='sale'?'INV-2026-999999':'PUR-2026-999999',docBillDiscount:0,docLineNo:1,
      returnSummary:{line_id:'fixture-line',kind,returned_qty:'0.125',returned_amount:'12.50',remaining_qty:'0.875',remaining_amount:'87.50'}};
     const ret={id:'fixture-return',type:'return',returnType:kind==='sale'?'sale-return':'purchase-return',linkedTxId:original.id,qty:0.125,total:12.5,productId:original.productId};
     data.products=[{id:original.productId,name:'Synthetic fractional item',unit:'KG'}];data.transactions=[original,ret];data.credits=[];data.supplierCredits=[];
     invalidateCoreCalcState();
     document.getElementById('return-summary-fixture')?.remove();
     const host=document.createElement('section');host.id='return-summary-fixture';host.style.cssText='position:relative;z-index:2147483647;background:white;';
     const invoice=buildInvoicePayloadFromTx(original);
     host.innerHTML='<div id="test-row">'+txRow(getNetTxView(original))+'</div><div id="test-invoice">'+renderInvoiceHtml(invoice)+'</div>';
     document.body.prepend(host);
    },kind);
    for(const selector of ['#test-row','#test-invoice']){
     const text=await page.locator(selector).innerText();
     assert.match(text,/Returned: 0.125 KG/);assert.match(text,/Remaining: 0.875 KG/);
     assert.match(text,/Return amount:.*12.5/);assert.match(text,/Remaining goods value:.*87.5/);
     assert.match(text,/not bill due/);
    }
    await page.evaluate(()=>{const t=data.transactions[0];t.returnSummary=null;document.getElementById('test-row').innerHTML=txRow(getNetTxView(t));});
    assert.match(await page.locator('#test-row').innerText(),/Return amounts unavailable/);
   }
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
