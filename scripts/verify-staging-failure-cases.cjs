// Staging QA shop only. Failure cases through the real UI against the real
// staging database. Every sale is 1 x 10 paid in cash, so each posting moves
// cash by exactly +10; counts of posted sales prove "once, never twice".
//  A. Save double-clicked            -> exactly one sale.
//  B. Saved, but the reply is lost   -> "not confirmed" box, new entry blocked,
//     Recover returns the SAME sale (idempotency key) -> still one sale.
//  C. Lost before reaching database  -> "not confirmed" box; Recover sends the
//     original request -> exactly one sale.
// All test sales are cancelled through the screen; books must equal baseline.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/failure-cases-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 let p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 const QA='c6ae3df7-8d34-4291-a28f-5caadebf81be';
 const ready=async()=>{await p.waitForFunction(()=>typeof runEngineCommand==='function'&&window.ACTIVE_SHOP_ID&&window.KoshApi&&typeof data!=='undefined'&&Array.isArray(data.transactions),null,{timeout:60000});await p.waitForTimeout(2500);
  assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co',QA]);};
 await ready();
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID,c2=n=>Math.round(n*100)/100;
  const[s,c,d,sales]=await Promise.all([KoshApi.selectAll('v_stock_value',q),KoshApi.selectAll('cash_ledger',q),KoshApi.selectAll('v_bill_balances',q),KoshApi.selectAll('sales',q+'&status=eq.posted&select=id')]);
  const side=k=>c2(d.filter(x=>x.direction===k).reduce((a,x)=>a+Number(x.balance),0));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:side('receivable'),payable:side('payable'),postedSales:sales.length};
 });
 const dialog=()=>p.locator('#actionResultDialog');
 const close=async()=>{if(await dialog().isVisible())await dialog().getByRole('button',{name:'OK',exact:true}).click();};
 const result=async kind=>{await expect(dialog()).toBeVisible({timeout:60000});await expect(dialog()).toHaveAttribute('data-kind',kind);return (await dialog().innerText()).replace(/\s+/g,' ');};
 const fillSale=async name=>{
  await close();await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
  await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
  await p.locator('#eQty').fill('1');await p.locator('#ePrice').fill('10');await p.locator('#eSaleCustomer').fill(name);
 };
 const newSaleIds=async before=>(await p.evaluate(async()=>KoshApi.selectAll('sales','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&select=id'))).map(x=>x.id).filter(id=>!before.includes(id));
 const postedIds=()=>p.evaluate(async()=>(await KoshApi.selectAll('sales','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&select=id')).map(x=>x.id));
 const cancelSale=async saleId=>{
  const line=await p.evaluate(async id=>(await KoshApi.select('sale_lines','sale_id=eq.'+id+'&select=id'))[0].id,saleId);
  const date=await p.evaluate(async id=>(await KoshApi.select('sales','id=eq.'+id+'&select=business_date'))[0].business_date,saleId);
  await close();await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');await p.locator('#rTabSale').click();await p.locator('#rSaleTxSearch').fill('');
  if(await p.locator('#rTxKind_sale_all').count())await p.locator('#rTxKind_sale_all').click();
  await p.locator(`button[onclick="deleteTx('${line}')"]:visible`).click();await p.locator('#appConfirmOkBtn').click();await result('success');await close();
 };
 const recoverAfterReload=async tag=>{
  await p.reload();await ready();
  const box=await result('unknown');log(tag+'. after reload:',JSON.stringify(box));assert.match(box,/Recover saved request/);
  const reload=p.waitForEvent('load',{timeout:60000}).catch(()=>null);
  await dialog().locator('#actionResultRecover').click();
  log(tag+'. recover:',JSON.stringify(await result('success')));
  await dialog().getByRole('button',{name:'OK',exact:true}).click();await reload;await ready();
  assert.equal(await p.evaluate(()=>KoshApi.pendingWrite(ACTIVE_SHOP_ID)),null,'recovery must clear the pending save');
 };
 assert.equal(await p.evaluate(()=>KoshApi.pendingWrite(ACTIVE_SHOP_ID)),null,'no pending save may exist before the test');

 await close();
 const base=await snap();log('Baseline',JSON.stringify(base));

 // ---- A. Double-click Save ----
 let before=await postedIds();
 await fillSale('QA Double Click');
 await p.locator('#saveBtn').dblclick();
 await result('success');await close();await p.waitForTimeout(3000);
 let made=await newSaleIds(before);let s=await snap();log('A. double-click ->',made.length,'sale(s)',JSON.stringify(s));
 assert.equal(made.length,1,'a double-click must post exactly one sale');assert.equal(s.cash,base.cash+10);
 await cancelSale(made[0]);assert.deepEqual(await snap(),base);log('PASS A: double-click saved once; cancelled back to baseline');

 // ---- B. Database commits, the reply never reaches the screen ----
 before=await postedIds();
 let serverCalls=0;
 await p.route('**/rest/v1/rpc/post_sale',async route=>{serverCalls++;await route.fetch();await route.abort('failed');});
 await fillSale('QA Lost Reply');await p.locator('#saveBtn').click();
 let box=await result('unknown');log('B. box:',JSON.stringify(box));
 made=await newSaleIds(before);log('B. database calls',serverCalls,'posted sales',made.length);
 assert.equal(made.length,1,'the database saved it once even though the reply was lost');
 assert.ok(serverCalls>=1);
 // Closing the box leaves entry disabled: nothing new can be typed in.
 await close();await p.locator('#nav-entry').click();
 assert.equal(await p.locator('#cdInput_eProduct').isDisabled(),true,'entry must stay blocked while a save is unconfirmed');
 assert.equal((await newSaleIds(before)).length,1,'no new sale while a save is unconfirmed');
 log('B. entry fields disabled while unconfirmed');
 // Reconnect and reload, as a shopkeeper would: the app must ask to Recover.
 await p.unroute('**/rest/v1/rpc/post_sale');
 await recoverAfterReload('B');
 made=await newSaleIds(before);s=await snap();log('B. after recover',made.length,'sale(s)',JSON.stringify(s));
 assert.equal(made.length,1,'recovery must not post a second sale');assert.equal(s.cash,base.cash+10);
 assert.equal(await p.evaluate(()=>KoshApi.pendingWrite(ACTIVE_SHOP_ID)),null);
 await cancelSale(made[0]);assert.deepEqual(await snap(),base);log('PASS B: saved once despite lost reply; recover added nothing; cancelled back to baseline');

 // ---- C. Connection drops before the database receives the save ----
 before=await postedIds();serverCalls=0;
 await p.route('**/rest/v1/rpc/post_sale',async route=>{serverCalls++;await route.abort('failed');});
 await fillSale('QA Never Arrived');await p.locator('#saveBtn').click();
 box=await result('unknown');log('C. box:',JSON.stringify(box));
 assert.equal((await newSaleIds(before)).length,0,'nothing reached the database');
 await close();await p.unroute('**/rest/v1/rpc/post_sale');
 await recoverAfterReload('C');
 made=await newSaleIds(before);s=await snap();log('C. after recover',made.length,'sale(s)',JSON.stringify(s));
 assert.equal(made.length,1,'recovery must post the original sale exactly once');assert.equal(s.cash,base.cash+10);
 await cancelSale(made[0]);assert.deepEqual(await snap(),base);log('PASS C: original saved exactly once on recover; cancelled back to baseline');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
