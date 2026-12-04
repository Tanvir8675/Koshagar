const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const html=fs.readFileSync('frontend/index.html','utf8');
const s={data:{transactions:[]},normalizePhone:x=>String(x).replace(/[^\d]/g,''),getProd:()=>null,
 getSupplierDue:()=>0,getCreditDue:()=>0,getSupplierTotalPaid:()=>0,getCreditTotalPaid:()=>0,dateToYMDLocal:()=>''};
vm.createContext(s);vm.runInContext(html.slice(html.indexOf('function billNumberMatchesQuery('),html.indexOf('function normalizePhone(')),s);
vm.runInContext(fs.readFileSync('frontend/modules/credit-page.js','utf8'),s);
const financial=fs.readFileSync('frontend/calc/financial.js','utf8');
Object.assign(s,{allocateBillDiscounts:()=>new Map(),round2:n=>Math.round(n*100)/100,
 saleCostTotal:()=>0,returnCostTotal:()=>0,groupTxnsByBill:rows=>rows,groupReturnTxns:rows=>rows});
vm.runInContext(financial.slice(financial.indexOf('function buildSaleReportAggregates('),financial.indexOf('// ===== Register remaining pure calc helpers')),s);

test('full report refresh keeps printed invoice matches and linked returns without changing totals',()=>{
 for(const kind of ['sale','purchase']){
  const row={id:kind,type:kind,billId:kind==='sale'?'INV-2026-000379':'PUR-2026-000379',productId:'widget',qty:5,total:100};
  const ret={id:'return',type:'return',returnType:kind+'-return',linkedTxId:kind,billId:'RT-001',productId:'widget',qty:1,total:20};
  s.data.transactions=[row,ret];
  const build=q=>kind==='sale'?s.buildSaleReportAggregates({txns:[row],retTxnsAll:[ret],saleTxQ:q}):s.buildPurchaseReportAggregates({txns:[row],purchRetTxnsAll:[ret],purchTxQ:q});
  const key=kind==='sale'?'groupedSaleTxns':'groupedPurchTxns';
  const returnKey=kind==='sale'?'groupedSaleReturnTxns':'groupedPurchaseReturnTxns';
  const result=build(kind==='sale'?'INV-SEL-2026-000379':'INV-PUR-2026-000379');
  assert.equal(result[key].length,1);assert.equal(result[returnKey].length,1);
  const missing=build('INV-PUR-2099-999999');
  assert.equal(missing[key].length,0);assert.equal(missing[returnKey].length,0);
  assert.equal(JSON.stringify(result.sorted),JSON.stringify(missing.sorted));
 }
});
test('stored, printed and legacy invoice numbers match without mixing sale and purchase',()=>{
 const purchase={id:'p',type:'purchase',billId:'PUR-2026-000379',legacyBillId:'OLD-912'};
 const sale={id:'s',type:'sale',billId:'INV-2026-000379'};
 for(const q of ['PUR-2026-000379','INV-PUR-2026-000379',' inv-pur–2026–000379 ','000379','old-912'])assert.equal(s.billNumberMatchesQuery(purchase,q),true,q);
 assert.equal(s.billNumberMatchesQuery(sale,'INV-SEL-2026-000379'),true);
 assert.equal(s.billNumberMatchesQuery(purchase,'INV-SEL-2026-000379'),false);
 assert.equal(s.billNumberMatchesQuery(sale,'INV-PUR-2026-000379'),false);
 assert.equal(s.billNumberMatchesQuery(purchase,''),false);
 s.data.transactions=[purchase,sale];
 assert.equal(s.billNumberMatchesQuery({type:'return',billId:'PRT-2026-000001',linkedTxId:'p'},'INV-PUR-2026-000379'),true);
});
test('credit search finds printed and legacy invoice numbers without treating invoice digits as phone',()=>{
 s.data.transactions=[{id:'p',type:'purchase',billId:'PUR-2026-000379',legacyBillId:'OLD-912'}];
 const row={billId:'PUR-2026-000379',txId:'p',supplierPhone:'0172026000380',supplierName:'Supplier'};
 assert.equal(s.creditRecordMatchesQuery(row,'INV-PUR-2026-000379','supplier'),true);
 assert.equal(s.creditRecordMatchesQuery(row,'OLD-912','supplier'),true);
 assert.equal(s.creditRecordMatchesQuery(row,'INV-PUR-2026-000380','supplier'),false);
 assert.equal(s.creditRecordMatchesQuery(row,'0172026000380','supplier'),true);
});
