// Staging QA shop only. Report "All / Sales only / Returns only" (and the
// purchase equivalent) must change which rows are listed and nothing else:
// headline totals stay identical, search still combines with the filter.
// Fixtures: sale 3x10 + sale return 1; purchase 2x10 + purchase return 1.
// All four are undone through the screen at the end; books must equal baseline.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/return-filter-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 const QA='c6ae3df7-8d34-4291-a28f-5caadebf81be';
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co',QA]);
 if(!await p.locator('#rTxKind_sale_return').count()){
  await p.reload();await p.waitForFunction(()=>typeof setReportTxKind==='function'&&window.ACTIVE_SHOP_ID,null,{timeout:60000});
  assert.equal(await p.evaluate(()=>ACTIVE_SHOP_ID),QA);
 }
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID,c2=n=>Math.round(n*100)/100;
  const[s,c,d]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  const side=k=>c2(d.filter(x=>x.direction===k).reduce((a,x)=>a+Number(x.balance),0));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:side('receivable'),payable:side('payable')};
 });
 const close=async()=>{const d=p.locator('#actionResultDialog');if(await d.isVisible())await d.getByRole('button',{name:'OK',exact:true}).click();};
 const success=async()=>{await expect(p.locator('#actionResultDialog')).toBeVisible({timeout:45000});await expect(p.locator('#actionResultDialog')).toHaveAttribute('data-kind','success');await close();};
 const stats=async sel=>{await expect.poll(async()=>(await p.locator(sel).innerText()).trim().length,{timeout:30000}).toBeGreaterThan(20);await p.waitForTimeout(500);return p.locator(sel).innerText();};
 const del=id=>p.locator(`button[onclick="deleteTx('${id}')"]:visible`);
 const post=async(kind,qty)=>{
  const ids=await p.evaluate(()=>data.transactions.map(t=>t.id));
  await close();await p.locator('#nav-entry').click();await p.locator(kind==='sale'?'#btnSale':'#btnBuy').click();
  await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
  await p.locator('#eQty').fill(qty);await p.locator('#ePrice').fill('10');
  if(kind==='sale')await p.locator('#eSaleCustomer').fill('QA Filter');
  else{await p.locator('#eSupplier').fill('QA Supplier');await p.locator('#eSupplierPhone').fill('01700000001');}
  await p.locator('#saveBtn').click();await success();
  const t=await p.evaluate(({ids,kind})=>data.transactions.find(t=>t.type===kind&&!ids.includes(t.id)),{ids,kind});assert.ok(t?.id,kind+' not posted');return t;
 };
 const ret=async(kind,orig)=>{
  await close();await p.locator('#nav-entry').click();await p.locator(kind==='sale'?'#btnSaleReturn':'#btnPurchaseReturn').click();
  await p.locator('#linkedTxSearch').fill(orig.billId);await p.locator('#linkedTxResults > div').first().click();
  await p.locator('#eQty').fill('1');await p.locator('#eReturnReason').fill('QA filter check');await p.locator('#saveBtn').click();await success();
  const t=await p.evaluate(id=>data.transactions.find(t=>t.type==='return'&&String(t.linkedTxId)===String(id)),orig.id);assert.ok(t?.id,kind+' return not posted');return t;
 };

 await close();
 const R=process.env.RESUME_FIXTURES?JSON.parse(process.env.RESUME_FIXTURES):null;
 const base=R?R.base:await snap();log('Baseline',JSON.stringify(base));
 const find=id=>p.evaluate(id=>data.transactions.find(t=>t.id===id),id);
 const sale=R?await find(R.sale):await post('sale','3'),saleRet=R?await find(R.saleRet):await ret('sale',sale);
 const pur=R?await find(R.pur):await post('purchase','2'),purRet=R?await find(R.purRet):await ret('purchase',pur);
 log('Fixtures',JSON.stringify({sale:sale.id,saleRet:saleRet.id,pur:pur.id,purRet:purRet.id,bills:[sale.billId,pur.billId]}));
 const date=sale.localDate;

 // ---- Sales tab ----
 await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');await p.locator('#rTabSale').click();await p.locator('#rSaleTxSearch').fill('');await p.locator('#rTxKind_sale_all').click();
 const statsAll=await stats('#rStats');
 await expect(del(sale.id)).toHaveCount(1);await expect(del(saleRet.id)).toHaveCount(1);
 await p.locator('#rTxKind_sale_return').click();
 await expect(del(saleRet.id)).toHaveCount(1);await expect(del(sale.id)).toHaveCount(0);
 assert.equal(await stats('#rStats'),statsAll,'totals must not change with the filter');
 await p.locator('#rTxList').screenshot({path:'qa_output/return-filter-sales.png'});
 await p.locator('#rTxKind_sale_bill').click();
 await expect(del(sale.id)).toHaveCount(1);await expect(del(saleRet.id)).toHaveCount(0);
 // filter + search together: returns only, searching a bill that has no return text match -> empty message
 await p.locator('#rTxKind_sale_return').click();await p.locator('#rSaleTxSearch').fill('no-such-bill-xyz');
 await expect(p.locator('#rTxList')).toContainText('No matching returns');
 await p.locator('#rSaleTxSearch').fill(sale.billId);await expect(del(saleRet.id)).toHaveCount(1);await expect(del(sale.id)).toHaveCount(0);
 await p.locator('#rTxKind_sale_all').click();await expect(del(sale.id)).toHaveCount(1);await expect(del(saleRet.id)).toHaveCount(1);
 assert.equal(await stats('#rStats'),statsAll);
 log('PASS sales tab: All / Sales only / Returns only list the right rows; totals unchanged; search combines');

 // ---- Purchase tab ----
 await p.locator('#rTabPurchase').click();await p.locator('#rPurchTxSearch').fill('');await p.locator('#rTxKind_purchase_all').click();
 const pStatsAll=await stats('#rPurchaseStats');
 await expect(del(pur.id)).toHaveCount(1);await expect(del(purRet.id)).toHaveCount(1);
 await p.locator('#rTxKind_purchase_return').click();
 await expect(del(purRet.id)).toHaveCount(1);await expect(del(pur.id)).toHaveCount(0);
 assert.equal(await stats('#rPurchaseStats'),pStatsAll);
 await p.locator('#rPurchaseTxList').screenshot({path:'qa_output/return-filter-purchase.png'});
 await p.locator('#rTxKind_purchase_bill').click();
 await expect(del(pur.id)).toHaveCount(1);await expect(del(purRet.id)).toHaveCount(0);
 await p.locator('#rTxKind_purchase_all').click();
 log('PASS purchase tab: All / Purchases only / Returns only list the right rows; totals unchanged');

 // ---- Undo everything through the screen ----
 for(const [tab,search,t] of [['#rTabSale','#rSaleTxSearch',saleRet],['#rTabSale','#rSaleTxSearch',sale],['#rTabPurchase','#rPurchTxSearch',purRet],['#rTabPurchase','#rPurchTxSearch',pur]]){
  await close();await p.locator('#nav-report').click();await p.locator('#rDate').fill(date);await p.locator('#rDate').press('Tab');await p.locator(tab).click();await p.locator(search).fill('');
  await del(t.id).click();await p.locator('#appConfirmOkBtn').click();await success();
 }
 assert.deepEqual(await snap(),base);log('PASS all fixtures undone; baseline restored',JSON.stringify(base));
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
