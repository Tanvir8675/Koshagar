// Staging QA shop only, after migration 81. A return settles the party's due
// first and only the rest moves as cash - decided by the database, and the
// success box must show the database's figures. Worked by hand:
//  QA Supplier is owed 70. Buy 10x10 paid in full, return 8 (80):
//   70 settles the due, 10 cash comes back. Payable 0.
//  QA Customer owes 29. Sell 4x10 paid in full, return 4 (40):
//   29 settles the due, 11 cash refunded. Receivable 0.
// Everything is undone through the screen; the books must equal the baseline.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/return-split-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
const cents=n=>Math.round(n*100)/100;
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 const QA='c6ae3df7-8d34-4291-a28f-5caadebf81be';
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co',QA]);
 // Load the current frontend (the success box now reads the database result).
 await p.reload();await p.waitForFunction(()=>typeof runEngineCommand==='function'&&window.ACTIVE_SHOP_ID&&window.KoshApi,null,{timeout:60000});
 await p.waitForTimeout(2500);assert.equal(await p.evaluate(()=>ACTIVE_SHOP_ID),QA);
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID,c2=n=>Math.round(n*100)/100;
  const[s,c,d]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  const side=k=>c2(d.filter(x=>x.direction===k).reduce((a,x)=>a+Number(x.balance),0));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:side('receivable'),payable:side('payable')};
 });
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{const d=p.locator('#actionResultDialog');await expect(d).toBeVisible({timeout:45000});await expect(d).toHaveAttribute('data-kind','success');const t=(await d.innerText()).replace(/\s+/g,' ');await close();return t;};
 const post=async(kind,qty)=>{
  const ids=await p.evaluate(()=>data.transactions.map(t=>t.id));
  await close();await p.locator('#nav-entry').click();await p.locator(kind==='sale'?'#btnSale':'#btnBuy').click();
  await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
  await p.locator('#eQty').fill(qty);await p.locator('#ePrice').fill('10');
  if(kind==='sale'){await p.locator('#eSaleCustomer').fill('QA Customer');await p.locator('#eSaleCustomerPhone').fill('01700000002');await p.locator('#eSaleCustomerPhone').press('Tab');}
  else{await p.locator('#eSupplier').fill('QA Supplier');await p.locator('#eSupplierPhone').fill('01700000001');await p.locator('#eSupplierPhone').press('Tab');}
  await p.locator('#saveBtn').click();await success();
  const t=await p.evaluate(({ids,kind})=>data.transactions.find(t=>t.type===kind&&!ids.includes(t.id)),{ids,kind});assert.ok(t?.id,kind+' not posted');return t;
 };
 const ret=async(kind,orig,qty)=>{
  await close();await p.locator('#nav-entry').click();await p.locator(kind==='sale'?'#btnSaleReturn':'#btnPurchaseReturn').click();
  await p.locator('#linkedTxSearch').fill(orig.billId);await p.locator('#linkedTxResults > div').first().click();
  await p.locator('#eQty').fill(qty);await p.locator('#eReturnReason').fill('QA return split');await p.locator('#saveBtn').click();
  const box=await success();
  const t=await p.evaluate(id=>data.transactions.find(t=>t.type==='return'&&String(t.linkedTxId)===String(id)),orig.id);assert.ok(t?.id,kind+' return not posted');
  return {t,box};
 };
 const partyOf=(table,lineId)=>p.evaluate(async({table,lineId})=>{
  const [lt,fk]=table==='sales'?['sale_lines','sale_id']:['purchase_lines','purchase_id'];
  const [l]=await KoshApi.select(lt,'id=eq.'+lineId+'&select='+fk);const [d]=await KoshApi.select(table,'id=eq.'+l[fk]+'&select=party_id');return d.party_id;
 },{table,lineId});

 await close();
 const base=await snap();log('Baseline',JSON.stringify(base));
 assert.equal(base.payable,70);assert.equal(base.receivable,29);

 // ---- Supplier side ----
 const pur=await post('purchase','10');
 assert.ok(await partyOf('purchases',pur.id),'purchase must carry the QA Supplier party');
 assert.deepEqual(await snap(),{...base,qty:base.qty+10,value:cents(base.value+100),cash:cents(base.cash-100)});
 const pr=await ret('purchase',pur,'8');log('Purchase return box:',JSON.stringify(pr.box));
 let s=await snap();log('After purchase return',JSON.stringify(s));
 assert.deepEqual(s,{...base,qty:base.qty+2,value:cents(base.value+20),cash:cents(base.cash-100+10),payable:0});
 assert.match(pr.box,/Due adjusted ৳\s?70\b/);assert.match(pr.box,/Cash received back: ৳\s?10\b/);
 log('PASS supplier: 70 settled, 10 cash back; box shows the database figures');

 // ---- Customer side ----
 const sale=await post('sale','4');
 assert.ok(await partyOf('sales',sale.id),'sale must carry the QA Customer party');
 const sr=await ret('sale',sale,'4');log('Sale return box:',JSON.stringify(sr.box));
 s=await snap();log('After sale return',JSON.stringify(s));
 assert.deepEqual({...s,value:0},{...base,qty:base.qty+2,cash:cents(base.cash-90+40-11),payable:0,receivable:0,value:0});
 assert.match(sr.box,/Due adjusted ৳\s?29\b/);assert.match(sr.box,/Cash refunded: ৳\s?11\b/);
 log('PASS customer: 29 settled, 11 cash refunded; box shows the database figures');

 // ---- Undo through the screen: returns first, then their bills ----
 const date=sale.localDate;
 for(const [tab,search,t] of [['#rTabSale','#rSaleTxSearch',sr.t],['#rTabSale','#rSaleTxSearch',sale],['#rTabPurchase','#rPurchTxSearch',pr.t],['#rTabPurchase','#rPurchTxSearch',pur]]){
  await close();await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');await p.locator(tab).click();await p.locator(search).fill('');
  for(const k of ['sale','purchase'])if(await p.locator(`#rTxKind_${k}_all:visible`).count())await p.locator(`#rTxKind_${k}_all`).click();
  await p.locator(`button[onclick="deleteTx('${t.id}')"]:visible`).click();await p.locator('#appConfirmOkBtn').click();await success();
 }
 assert.deepEqual(await snap(),base);log('PASS all undone; baseline restored',JSON.stringify(base));
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
