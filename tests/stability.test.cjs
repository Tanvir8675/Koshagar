const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const html = read('frontend/index.html');
const round2 = n => Math.round(n * 100) / 100;
function invoiceContext(rpc) {
  const nodes = new Map();
  const s = context({ ACTIVE_SHOP_ID: 'shop-a', activeInvoiceHtml: 'old', KoshApi: { rpc },
    toast: message => { s.lastToast = message; },
    document: { getElementById: id => {
      if(!nodes.has(id)) nodes.set(id, { style: {}, classList: { add() {}, remove() {} } });
      return nodes.get(id);
    } }
  });
  vm.runInContext(read('frontend/modules/invoice.js'), s);
  s.renderInvoiceHtml = inv => JSON.stringify(inv.settlement);
  return s;
}
test('invoice uses verified server settlement and fails closed when unavailable', async () => {
  const settlement = {total:100,paid_at_posting:0,later_payments:40,return_adjustment:20,due:40};
  let args;
  const s = invoiceContext(async (fn,payload) => { args = {fn,...payload}; return settlement; });
  await s.showInvoice({type:'sale',billId:'INV-1'});
  assert.equal(JSON.parse(s.activeInvoiceHtml).due,40);
  assert.equal(args.fn,'invoice_settlement'); assert.equal(args.p_number,'INV-1');
  s.KoshApi.rpc = async () => { throw new Error('offline'); };
  await s.showInvoice({type:'sale',billId:'INV-1'});
  assert.equal(s.activeInvoiceHtml,''); assert.match(s.lastToast,/Could not verify/);
});
test('late invoice response cannot cross shops or reopen a closed invoice', async () => {
  let resolve;
  const s = invoiceContext(() => new Promise(r => { resolve=r; }));
  let pending=s.showInvoice({type:'sale',billId:'INV-1'});
  s.ACTIVE_SHOP_ID='shop-b'; resolve({due:99}); await pending;
  assert.equal(s.activeInvoiceHtml,'');
  pending=s.showInvoice({type:'sale',billId:'INV-2'});
  s.closeInvoiceModal(); resolve({due:99}); await pending;
  assert.equal(s.activeInvoiceHtml,'');
});
function section(src, from, to) {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `Missing source boundary: ${from}`);
  return src.slice(a, b);
}
function context(extra = {}) {
  const s = { console, ...extra }; s.window = s;
  vm.createContext(s); return s;
}
test('financial report refuses local fallback and clears stale figures when database totals are absent',()=>{
 const nodes=new Map();const node=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'OLD BALANCE 999'});return nodes.get(id);};
 const s=context({document:{getElementById:node},getReportPeriodSelection:()=>({type:'daily',date:'2026-10-29'}),scheduleReportRender(){},getCentralCalculationBundle(){throw Error('Must not use local fallback');}});
 vm.runInContext(read('frontend/modules/reports.js'),s);
 s.renderSaleReport();assert.match(node('rStats').innerHTML,/No estimated balances/);assert.equal(node('rLedgerSummary').innerHTML,'');
 s.renderLedgerReport();assert.match(node('rLedgerStats').innerHTML,/No estimated balances/);assert.equal(node('rStats').innerHTML,'');
 s.renderPurchaseReport();assert.match(node('rPurchaseStats').innerHTML,/No estimated balances/);
 const good=new Proxy({}, {get:()=>0});
 s.KoshTotals={rowFor:()=>good,profitFor:()=>good,snapshotFor:()=>good,productSalesFor:()=>vm.runInContext('new Map()',s)};
 assert.equal(s.requireVerifiedReportTotals({type:'daily',date:'2026-10-29'},'rStats'),true);
 s.KoshTotals.profitFor=()=>({profit:Infinity});
 assert.equal(s.requireVerifiedReportTotals({type:'daily',date:'2026-10-29'},'rStats'),false);
});
test('dashboard blocks local financial fallback while awaiting verified database totals',()=>{
 const nodes=new Map();const node=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'OLD 999'});return nodes.get(id);};
 const s=context({document:{getElementById:node},todayStr:()=> '2026-10-29',pgReset(){},verifiedFinancialTotalsReady:()=>false,getCentralCalculationBundle(){throw Error('Local totals must not render');}});
 vm.runInContext(read('frontend/ui/dashboard.js'),s);
 s.renderDashboard();
 assert.match(node('dashStats').innerHTML,/No estimated balances/);
 assert.equal(node('dashCashSummary').innerHTML,'');assert.equal(node('categoryBreakdown').innerHTML,'');
});
test('purchase summary cache rejects late results after switching shops',async()=>{
 let resolve;let arrivals=0;
 const s=context({ACTIVE_SHOP_ID:'A',getPeriodStartDate:()=> '2026-10-29',getPeriodEndDate:()=> '2026-10-29',KoshApi:{rpc:()=>new Promise(r=>resolve=r)}});
 vm.runInContext(read('frontend/data/server-totals.js'),s);
 assert.equal(s.KoshTotals.purchaseFor('daily','2026-10-29',()=>arrivals++),null);
 s.KoshTotals.forget();s.ACTIVE_SHOP_ID='B';resolve({net_purchase_cost:999});await Promise.resolve();
 assert.equal(arrivals,0);
 assert.equal(s.KoshTotals.purchaseFor('daily','2026-10-29'),null);
});
test('weekly/monthly transaction lists obey the same selected-day cutoff as database totals',()=>{
 const ymd=d=>typeof d==='string'?d.slice(0,10):`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
 const s=context({normalizePeriodDate:x=>x,todayStr:()=> '2026-10-28',dateToYMDLocal:ymd,sameDay:(a,b)=>ymd(a)===b});
 vm.runInContext(section(html,'function buildPeriodMatcher(', 'function getReportPeriodSelection('),s);
 for(const period of ['daily','weekly','monthly','yearly']){
   const match=s.buildPeriodMatcher(period,'2026-10-27');
   assert.equal(match('2026-10-27T12:00:00'),true);
   assert.equal(match('2026-10-28T12:00:00'),false);
   assert.equal(s.getPeriodEndDate(period,'2026-10-27'),'2026-10-27');
 }
 for(const range of ['2026-10-25|2026-10-27','2026-10-27|2026-10-25']){
   const match=s.buildPeriodMatcher('custom',range);
   assert.equal(s.getPeriodStartDate('custom',range),'2026-10-25');
   assert.equal(s.getPeriodEndDate('custom',range),'2026-10-27');
   for(const day of ['25','26','27']) assert.equal(match(`2026-10-${day}T12:00:00`),true);
   for(const day of ['24','28']) assert.equal(match(`2026-10-${day}T12:00:00`),false);
 }
});
test('read-only dues use verified cached offsets, then live balances after reconnect', () => {
  const s=context({round2,__READ_ONLY:true,__CACHED_BILL_BALANCES:{customer:40,supplier:50},
    KoshTotals:{billsLoaded:()=>true,billBalance:id=>id==='customer'?60:70},
    memoCurrentDue:(_,amount)=>amount});
  vm.runInContext(section(html,'function getCreditDue(credit)', 'function getCreditTotalPaid('),s);
  vm.runInContext(section(html,'function getSupplierDue(sc)', 'function isOnOrBeforeYmd('),s);
  assert.equal(s.getCreditDue({id:'customer'}),40);
  assert.equal(s.getSupplierDue({id:'supplier'}),50);
  s.__CACHED_BILL_BALANCES.customer=0;assert.equal(s.getCreditDue({id:'customer'}),0);
  s.__READ_ONLY=false;
  assert.equal(s.getCreditDue({id:'customer'}),60);
  assert.equal(s.getSupplierDue({id:'supplier'}),70);
});
test('book loading waits for return-aware bill balances and fails read-only', async () => {
  let resolveBalances;
  const modes=[];
  const s=context({data:{shopName:'Test'},ACTIVE_SHOP_ID:'test',
    setSyncUI:()=>{},loadFromServer:async()=>true,normalizeDataState:()=>{},
    invalidateCoreCalcState:()=>{},reconcileDataConsistency:()=>{},
    setReadOnlyMode:v=>modes.push(v),cacheSnapshot:()=>{},readCacheSnapshot:async()=>null,
    document:{querySelector:()=>null},
    KoshTotals:{forget:()=>{},fetchBills:()=>new Promise(r=>resolveBalances=r),refreshFigures:async()=>{}},
    console:{warn:()=>{}}});
  vm.runInContext(section(html,'async function loadData()','function normalizeDataState()'),s);
  const pending=s.loadData();await new Promise(setImmediate);
  assert.deepEqual(modes,[],'not marked writable before balances arrive');
  resolveBalances(new Map());await pending;assert.deepEqual(modes,[false]);
  modes.length=0;s.KoshTotals.fetchBills=async()=>null;
  await s.loadData();assert.deepEqual(modes,[true]);
});
function totals(api) {
  const s = context({ ACTIVE_SHOP_ID: 'A', KoshApi: api, document: { querySelector: () => null } });
  vm.runInContext(read('frontend/data/server-totals.js'), s); return s;
}
test('historical snapshots retain dated amounts and separate supplier/loan debt', async () => {
  const snapshot = { receivable: 100, payable: 100, supplier_payable: 80, loan_payable: 20, cash_in_hand: 0, stock_value: 0, business_worth: 0 };
  const s = totals({ rpc: async () => [snapshot], selectAll: async () => [
    { bill_id: 'sale', direction: 'receivable', balance: 60 },
    { bill_id: 'loan', direction: 'payable', balance: 500 }
  ] });
  await s.KoshTotals.fetchSnapshot('2025-01-01'); await s.KoshTotals.fetchBills();
  assert.deepEqual(s.KoshTotals.snapshotOn('2025-01-01'), snapshot);
});
for (const sameShop of [false, true]) {
  test(`late totals response cannot repopulate a cleared cache (${sameShop ? 'reload' : 'shop switch'})`, async () => {
    const pending = [];
    const s = totals({ selectAll: () => new Promise(resolve => pending.push(resolve)), rpc: () => new Promise(resolve => pending.push(resolve)) });
    const oldBills = s.KoshTotals.fetchBills();
    const oldStock = s.KoshTotals.fetchStock();
    const oldCash = s.KoshTotals.fetchRange('2026-10-25', '2026-10-25');
    s.KoshTotals.forget(); if (!sameShop) s.ACTIVE_SHOP_ID = 'B';
    pending[0]([{ bill_id: 'old', balance: 77 }]);
    pending[1]([{ product_id: 'old', qty: 9 }]);
    pending[2]([{ cash_in_hand: 99 }]);
    await Promise.all([oldBills, oldStock, oldCash]);
    assert.equal(s.KoshTotals.billsLoaded(), false);
    assert.equal(s.KoshTotals.stockLoaded(), false);
    assert.equal(s.KoshTotals.row('2026-10-25'), null);
  });
}
test('cutoff scans once per revision, respects loan dates and quiet days', () => {
  let visits = 0;
  const s = context({ data: { transactions: Array.from({ length: 5000 }, () => ({ date: '2026-10-25' })) },
    KoshTotals: { billsLoaded: () => true }, dateToYMDLocal: d => { visits++; return d; } });
  vm.runInContext(section(html, 'let __latestBookDateCache', 'function getSupplierTotalPaid'), s);
  for(let i = 0; i < 1000; i++) assert.equal(s.serverBalancesApplyToCutoff('2026-10-26'), true);
  assert.equal(visits, 5000);
  assert.equal(s.serverBalancesApplyToCutoff('2026-10-24'), false);
  s.data.loanPayments = [{ localDate: '2026-10-27' }]; s.__dataRevision = 1;
  assert.equal(s.serverBalancesApplyToCutoff('2026-10-26'), false);
});
function groupContext() {
  const s = context({ data: { credits: [], supplierCredits: [] }, round2, normalizePhone: x => x || '',
    creditDueOf: x => x.due, creditPaidOf: x => x.paid || 0,
    creditSideOf: x => x.partySide, getCreditCustomerKey: x => x.customerPhone || x.customerName });
  vm.runInContext(section(html, 'function groupCustomerCredits(', 'function getSavedOpeningCashForDate'), s);
  vm.runInContext(section(html, 'function getSupplierIdentityKey(', '// The credit figures came from SQLite'), s);
  return s;
}
test('same person has independent customer and supplier balances; loans stay nonzero', () => {
  const s = groupContext();
  const base = { customerName: 'Person', supplierName: 'Person', customerPhone: '123', supplierPhone: '123' };
  const sale = { ...base, id: 's', total: 100, due: 100, partySide: 'customer', direction: 'receivable', sourceTable: 'sales' };
  const purchase = { ...base, id: 'p', total: 80, due: 80, partySide: 'supplier', direction: 'payable', sourceTable: 'purchases' };
  const loan = { ...base, id: 'l', total: 500, due: 400, paid: 100, isLoan: true, direction: 'payable' };
  s.data.credits = [sale]; s.data.supplierCredits = [purchase, loan];
  assert.equal(s.groupCustomerCredits([sale])[0].due, 100);
  assert.equal(s.groupSupplierCredits([purchase])[0].due, 80);
  assert.equal(s.groupSupplierCredits([loan])[0].due, 400);
});
test('return-only credit remains visible', () => {
  const note = { id: 'r', date: '2026-10-25', sourceTable: 'returns', direction: 'payable', partySide: 'customer', due: 100 };
  const s = context({ round2, todayStr: () => '2026-10-25',
    buildCreditMetrics: () => ({ allCredits: [], allSupplierCredits: [note], owedToCustomers: 100 }),
    creditSideOf: b => b.partySide, creditDueOf: b => b.due, getCreditCustomerKey: () => 'c', getSupplierIdentityKey: () => 's' });
  vm.runInContext(section(read('frontend/modules/credit-page.js'), 'function buildCreditPageMetrics(', 'function onCreditToggle()'), s);
  assert.equal(s.buildCreditPageMetrics('customer', 'due', '').filteredList[0], note);
});

test('filtered supplier card exposes settled bill histories without changing account totals', () => {
  const s=groupContext();
  const base={supplierName:'Fixture',supplierPhone:'123',partySide:'supplier',direction:'payable',sourceTable:'purchases'};
  const old={...base,id:'old',total:11991.32,due:0,paid:11991.32};
  const current={...base,id:'current',total:5887.8,due:4387.8,paid:1500};
  s.data.supplierCredits=[old,current];
  const group=s.groupSupplierCredits([current])[0];
  assert.equal(group.paid,13491.32);
  assert.equal(group.bills.length,1);
  assert.equal(group.historyBills.length,2);
  vm.runInContext(section(read('frontend/modules/credit-page.js'),'const expandedSupplierHistory','function renderCreditPage()'),s);
  s.renderCreditPage=()=>{};
  assert.equal(s.supplierHistoryScope(group).shown.length,1);
  assert.equal(s.supplierHistoryScope(group).canExpand,true);
  s.toggleSupplierHistory(group.key);
  assert.equal(s.supplierHistoryScope(group).shown.length,2);
  assert.equal(group.paid,13491.32);
  s.toggleSupplierHistory(group.key);
  assert.equal(s.supplierHistoryScope(group).shown.length,1);
});
function paymentContext(data) {
  const elements = new Map();
  const el = id => {
    if(!elements.has(id)) elements.set(id, { value: '', style: {}, classList: { add(){}, remove(){} }, focus(){} });
    return elements.get(id);
  };
  const s = context({ data, round2, moneyLte:(a,b)=>Math.round(a*100)<=Math.round(b*100), fmt: String, document: { getElementById: el },
    getSupplierDue: x => x.due, getSupplierTotalPaid: x => x.paid || 0, getProd: () => ({ name: 'Item' }),
    setAppDateValue(){}, setTimeout(){}, readAppDateValue: () => '2026-10-25',
    toast: m => { throw new Error(m); }, describeChanges: () => '', dateToYMDLocal: x => x,
    runEngineCommand: async cmd => cmd.server(),
    // The drawer covers these payments: no funding is asked for or posted.
    funding: [], readPurchaseFundingInput: async (date, amount, purpose) => { s.funding.push([amount, purpose]); return { ok: true, amount: 0, source: '' }; },
    postPurchaseFunding: async () => null });
  vm.runInContext(read('frontend/modules/payments.js'), s);
  return { s, el };
}
test('supplier bill dialog and preview use the selected bill', () => {
  const { s, el } = paymentContext({ supplierCredits: [
    { id: 'a', total: 100, due: 100, supplierName: 'Supplier' },
    { id: 'b', total: 200, due: 200, supplierName: 'Supplier' }
  ] });
  s.openSupplierPayModal('a'); assert.equal(el('supPmDue').textContent, '100');
  el('supPmAmount').value = '25'; s.updateSupplierPayPreviewModal();
  assert.equal(el('supPmRemaining').textContent, '75');
  el('supPmAmount').value='101';s.updateSupplierPayPreviewModal();
  assert.equal(el('supPmRemaining').textContent,'Amount exceeds outstanding balance');
});
test('editing an allocated payment preserves its whole amount and targets the document', async () => {
  const { s, el } = paymentContext({ payments: [
    { id: 'pay:0', paymentId: 'pay', amount: 200, creditId: 'c1', partyId: 'party', date: '2026-10-25' },
    { id: 'pay:1', paymentId: 'pay', amount: 300, creditId: 'c2', partyId: 'party', date: '2026-10-25' }
  ], credits: [{ id: 'c1' }, { id: 'c2' }] });
  let sent; s.KoshWrite = { editPayment: async p => { sent = p; } };
  s.editPaymentEntry('pay:0', 'customer'); assert.equal(el('editPmAmount').value, 500);
  await s.saveEditPayment(); assert.equal(sent.id, 'pay'); assert.equal(sent.amount, 500);
});
test('loan allocation uses document metadata including allocations outside the loan list', () => {
  const { s, el } = paymentContext({ supplierCredits: [{ id: 'loan' }],
    loanPayments: [{ id: 'allocation', paymentId: 'pay', paymentTotal: 700, amount: 400, scId: 'loan' }],
    supplierPayments: [{ id: 'pay:1', paymentId: 'pay', paymentTotal: 700, amount: 300 }] });
  s.editPaymentEntry('allocation', 'supplier'); assert.equal(el('editPmAmount').value, 700);
});
test('reconciliation preserves purchase invoice and partial/full return credits separately', () => {
  for(const returned of [40, 100]) {
    const s = context({ round2, clamp: (n,a,b) => Math.max(a,Math.min(b,n)), safeIsoDate: x => x,
      normalizeDataState(){}, absorbAnchorDateInvestmentsIntoOpening(){}, normalizePhone: x => x || '',
      makeCustomerCreditKey: (name,phone) => phone || name, dateToYMDLocal: x => x, todayStr: () => '2026-10-25',
      data: { openingCashByDate: {}, transactions: [
        { id: 'p', type: 'purchase', billId: 'P1', productId: 'item', date: '2026-10-25', qty: 10, price: 10, total: 100, cashPaid: 0 },
        { id: 'r', type: 'return', returnType: 'purchase-return', linkedTxId: 'p', returnGroupId: 'rd', productId: 'item', date: '2026-10-25', qty: returned/10, price: 10, total: returned, cashPaid: 0 }
      ], credits: [{ id: 'rc', sourceTable: 'returns', total: returned, paid: 0 }],
      supplierCredits: [{ id: 'pc', billId: 'P1', total: 100, paid: 0 }], payments: [], supplierPayments: [] } });
    vm.runInContext(section(html, 'function __reconcileDataConsistencyImpl()', 'const stalePages ='), s);
    s.__reconcileDataConsistencyImpl();
    assert.equal(s.data.supplierCredits[0].total, 100);
    assert.equal(s.data.credits[0].total, returned);
  }
});

test('row deletion sends only the selected line to the database, never reverses its parent', async () => {
  let sent;
  const s = context({ ACTIVE_SHOP_ID: 'shop', KoshApi: {
    select: async (table, query) => {
      throw new Error('Row deletion must not resolve and reverse the parent in the browser');
    },
    rpc: async (name, payload) => { assert.equal(name, 'remove_document_line'); sent = payload; }
  } });
  vm.runInContext(read('frontend/data/write-shop.js'), s);
  await s.KoshWrite.deleteTransaction({ type: 'return', id: 'line-b', returnGroupId: 'document-a' });
  assert.equal(sent.p_payload.line_id, 'line-b');
  assert.equal(sent.p_payload.type, 'return');
  assert.ok(sent.p_payload.idempotency_key);
});

test('loader preserves whole payment metadata without double-counting loan allocations', async () => {
  const tables = {
    party_bills: [{ id: 'loan-bill', source_table: 'loans', source_id: 'loan', direction: 'payable', status: 'open', amount: 500 }],
    payments: [{ id: 'payment', amount: 700, direction: 'out', status: 'posted', party_id: 'party', note: 'Whole note' }],
    payment_allocations: [{ id: 'a', payment_id: 'payment', bill_id: 'loan-bill', amount: 400 },
      { id: 'b', payment_id: 'payment', bill_id: 'purchase-bill', amount: 300 }]
  };
  const s = context({ KoshApi: { selectAll: async table => tables[table] || [] } });
  vm.runInContext(read('frontend/data/load-shop.js'), s);
  const target = {}; await s.KoshLoad.loadInto(target, 'shop');
  assert.equal(target.loanPayments.length, 1); assert.equal(target.supplierPayments.length, 1);
  assert.equal(target.loanPayments[0].paymentTotal, 700);
  assert.equal(target.supplierPayments[0].paymentTotal, 700);
  assert.equal(target.supplierPayments[0].note, 'Whole note');
  assert.equal(target.loanPayments[0].amount + target.supplierPayments[0].amount, 700);
});

test('fractional returns keep three quantity decimals and cumulative monetary totals', () => {
  const sale = { id: 'sale', type: 'sale', productId: 'p', qty: 0.125, total: 12.50 };
  const s = context({ data: { transactions: [sale] }, round2, getBillDiscountFactor: () => 1,
    getProd: () => ({ unit: 'KG' }) });
  const from = html.includes('function roundQuantity(') ? 'function roundQuantity(' : 'function getReturnedQtyForLinkedTx(';
  vm.runInContext(section(html, from, 'function isLinkedReturnTx'), s);
  vm.runInContext(section(html, 'function getLinkedReturnEligibleTotal(', 'function syncLinkedReturnPrice('), s);
  assert.equal(s.getLinkedReturnExactTotal(sale, 'sale-return', 0.025), 2.50);
  s.data.transactions.push({ id: 'return', type: 'return', returnType: 'sale-return', linkedTxId: 'sale', productId: 'p', qty: 0.025, total: 2.50 });
  assert.equal(s.getNetTxView(sale).qty, 0.100);
  assert.equal(s.getLinkedReturnExactTotal(sale, 'sale-return', 0.100), 10);
  assert.equal(s.validateLinkedReturnQty({ linkedTxId: 'sale', returnType: 'sale-return', productId: 'p', qty: 0.101 }).ok, false);
});

test('header discount cents are allocated once across invoice lines', () => {
  const rows = [1,2,3].map(n => ({ id: `s${n}`, docLineNo: n, billId: 'invoice', type: 'sale', qty: 1, total: 1, docBillDiscount: 0.01 }));
  const s = context({ data: { transactions: [rows[2], rows[0], rows[1]] }, round2 });
  vm.runInContext(section(html, 'function getLinkedReturnEligibleTotal(', 'function getLinkedReturnExactTotal('), s);
  assert.deepEqual(rows.map(row => s.getLinkedReturnEligibleTotal(row)), [1, 0.99, 1]);
  assert.equal(round2(rows.reduce((sum,row) => sum + s.getLinkedReturnEligibleTotal(row), 0)), 2.99);
});

test('dashboard categories and bill groups consume original rows and subtract returns once', () => {
  const sale={id:'s',productId:'p',billId:'INV',qty:5,total:100,cost:10,docBillDiscount:0};
  const returned={productId:'p',qty:1,total:20,cost:10,returnType:'sale-return'};
  const s=context({round2,data:{products:[{id:'p'}],credits:[]},
    getProd:()=>({category:'QA'}),getStock:()=>4,buildPeriodMatcher:()=>()=>true,
    saleCostTotal:t=>t.qty*t.cost,returnCostTotal:t=>t.qty*t.cost,
    groupTxnsByBill:rows=>rows,getCreditDue:()=>0});
  const financial=read('frontend/calc/financial.js');
  vm.runInContext(section(financial,'function buildDashboardAggregates(', 'function buildSaleReportAggregates('),s);
  vm.runInContext(section(financial,'function buildCentralOperationalMetrics(', 'KoshCalc.getCentralCalculationBundle ='),s);
  const snap={salesRaw:[sale],salesNet:[{...sale,qty:4,total:80}],purchasesRaw:[],purchasesNet:[],saleReturnsRaw:[returned],purchaseReturnsRaw:[]};
  let agg=s.buildCentralOperationalMetrics('daily','2026-10-28',{snap},{}).dashboardAggregates;
  assert.equal(agg.byCategoryEntries[0][1].revenue,80);
  assert.equal(agg.byCategoryEntries[0][1].cost,40);
  assert.equal(agg.groupedTodaySales[0].total,100);
  sale.docBillDiscount=10;returned.total=18;
  agg=s.buildCentralOperationalMetrics('daily','2026-10-28',{snap},{}).dashboardAggregates;
  assert.equal(agg.byCategoryEntries[0][1].revenue,72);
  assert.equal(agg.byCategoryEntries[0][1].qty,4);
});

test('return editing sends exact quantities and leaves the refund to the database', async () => {
  let sent;
  const s = context({ ACTIVE_SHOP_ID: 'shop', KoshApi: {
    select: async (table, query) => {
      if(table === 'return_lines' && query.includes('select=return_id')) return [{ return_id: 'doc' }];
      if(table === 'return_lines') return [{ id: 'line', original_purchase_line_id: 'source', qty_base: 300, unit_price: 0.3333, line_total: 100 }];
      if(table === 'returns') return [{ id: 'doc', status: 'posted', kind: 'purchase_return', party_id: 'party', original_purchase_id: 'purchase', business_date: '2026-10-25' }];
      throw new Error(`The browser must not read ${table} to work out money`);
    },
    rpc: async (name, payload) => { assert.equal(name, 'edit_document'); sent = payload; }
  } });
  vm.runInContext(read('frontend/data/write-shop.js'), s);
  await s.KoshWrite.editTransaction({ type: 'return', id: 'line' }, { qtyBase: 150, unitPrice: 0.333333, lineTotal: 50 });
  // 81: post_return splits the corrected return into due and cash itself.
  assert.equal(sent.p_payload.refund_cash, 0);
  assert.equal(sent.p_payload.lines[0].qty_base, 150);
});

test('bills send the user choices, not totals the browser worked out', async () => {
  const calls = [];
  const s = context({ ACTIVE_SHOP_ID: 'shop', KoshApi: {
    select: async (table) => { if(table === 'units') return [{ id: 'u1', name: 'PCS' }]; throw new Error(`Unexpected table ${table}`); },
    selectAll: async (table) => { if(table === 'units') return [{ id: 'u1', name: 'PCS' }]; throw new Error(`Unexpected table ${table}`); },
    rpc: async (name, payload) => { calls.push({ name, payload: payload.p_payload }); }
  } });
  vm.runInContext(read('frontend/data/write-shop.js'), s);
  const lines = [{ productId: 'p', unit: 'PCS', qtyEntered: 3, unitPrice: 3.335 }];
  await s.KoshWrite.postSale({ date: '2026-12-04', lines, cashPaid: 10, payInFull: true, discountPercent: 1, billDiscount: 0.1 });
  let p = calls.at(-1).payload;
  assert.equal(p.pay_in_full, true); assert.equal(p.cash_paid, 0);
  assert.equal(p.bill_discount_percent, 1); assert.equal(p.bill_discount, 0);
  await s.KoshWrite.postSale({ date: '2026-12-04', lines, cashPaid: 4.5, billDiscount: 2 });
  p = calls.at(-1).payload;
  assert.equal(p.pay_in_full, undefined); assert.equal(p.cash_paid, 4.5); assert.equal(p.bill_discount, 2);
  await s.KoshWrite.postPurchase({ date: '2026-12-04', lines, payInFull: true, extraCost: 5 });
  p = calls.at(-1).payload;
  assert.equal(p.pay_in_full, true); assert.equal(p.extra_cost, 5);
});

test('editing a bill asks the database to keep the payment instead of computing it', async () => {
  let sent;
  const s = context({ ACTIVE_SHOP_ID: 'shop', KoshApi: {
    select: async (table, query) => {
      if(table === 'returns') return [];
      if(table === 'sales') return [{ id: 'doc', status: 'posted', party_id: 'party', bill_discount: 1, business_date: '2026-12-04', note: '' }];
      if(table === 'sale_lines') return [{ id: 'line', sale_id: 'doc', product_id: 'p', unit_name: 'PCS', qty_entered: 2, qty_base: 2, unit_price: 10, line_discount: 0, line_total: 20 }];
      if(table === 'units') return [{ id: 'u1', name: 'PCS' }];
      throw new Error(`The browser must not read ${table} to work out money`);
    },
    selectAll: async (table) => { if(table === 'units') return [{ id: 'u1', name: 'PCS' }]; throw new Error(`Unexpected table ${table}`); },
    rpc: async (name, payload) => { assert.equal(name, 'edit_document'); sent = payload; }
  } });
  vm.runInContext(read('frontend/data/write-shop.js'), s);
  await s.KoshWrite.editTransaction({ type: 'sale', id: 'line' }, { lineId: 'line', productId: 'p', unit: 'PCS', qtyEntered: 3, qtyBase: 3, unitPrice: 10 });
  assert.equal(sent.p_payload.keep_payment, true);
  assert.equal(sent.p_payload.cash_paid, undefined);
  assert.equal(sent.p_payload.lines[0].qty_base_hint, undefined);
});

test('payment RPC adapters preserve customer, supplier and loan account scope', async () => {
  const calls = [];
  const s = context({ ACTIVE_SHOP_ID: 'shop', KoshApi: { rpc: async (name, payload) => { calls.push({name, payload}); } } });
  vm.runInContext(read('frontend/data/write-shop.js'), s);
  for (const side of ['customer', 'supplier', 'loan']) {
    await s.KoshWrite.recordPayment({ date: '2026-10-25', party: 'party', direction: 'out', side, amount: 50 });
    assert.equal(calls.at(-1).payload.p_payload.party_side, side);
    await s.KoshWrite.editPayment({ id: 'payment', date: '2026-10-25', party: 'party', direction: 'out', side, amount: 40 });
    assert.equal(calls.at(-1).payload.p_payload.party_side, side);
  }
});

test('payment loading and editing retain a single account and preserve historical mixed payments', async () => {
  const tables = {
    party_bills: [
      { id: 'purchase', source_table: 'purchases', direction: 'payable', status: 'open', amount: 50 },
      { id: 'return', source_table: 'returns', source_id: 'sale-return', direction: 'payable', status: 'open', amount: 100 }
    ],
    returns: [{ id: 'sale-return', kind: 'sale_return', status: 'posted' }],
    payments: [
      { id: 'single', amount: 50, direction: 'out', status: 'posted', party_id: 'party' },
      { id: 'mixed', amount: 50, direction: 'out', status: 'posted', party_id: 'party' }
    ],
    payment_allocations: [
      { id: 'a', payment_id: 'single', bill_id: 'purchase', amount: 50 },
      { id: 'b', payment_id: 'mixed', bill_id: 'purchase', amount: 20 },
      { id: 'c', payment_id: 'mixed', bill_id: 'return', amount: 30 }
    ]
  };
  const s = context({ KoshApi: { selectAll: async table => tables[table] || [] } });
  vm.runInContext(read('frontend/data/load-shop.js'), s);
  const target = {}; await s.KoshLoad.loadInto(target, 'shop');
  assert.equal(target.supplierPayments.find(p => p.paymentId === 'single').paymentSide, 'supplier');
  assert.equal(target.supplierPayments.find(p => p.paymentId === 'mixed').paymentSide, null);
  const editor = paymentContext(target);
  let sent; editor.s.KoshWrite = { editPayment: async p => { sent = p; } };
  editor.s.editPaymentEntry('single', 'supplier');
  await editor.s.saveEditPayment();
  assert.equal(sent.side, 'supplier');
});


test('last-synced offline reports remain readable but an absent snapshot stays blocked',()=>{
 const nodes=new Map();const node=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'',value:''});return nodes.get(id);};
 const agg={txCount:1,uniqueSupplierCount:1,grossPurchaseTotal:100,purchaseDiscountTotal:0,returnCount:0,purchRetTxnsAll:[],sorted:[['p',{qty:10,spend:100}]],byCategoryEntries:[['Parts',{qty:10,spend:100}]],bySupplierEntries:[['Supplier',{count:1,spend:100}]],groupedPurchTxns:[],groupedPurchaseReturnTxns:[]};
 const s=context({__READ_ONLY:true,__CACHED_SNAPSHOT_AVAILABLE:true,document:{getElementById:node},getReportPeriodSelection:()=>({type:'daily',date:'2026-10-29'}),getCentralCalculationBundle:()=>({snap:{netPurchaseValue:100,netPurchaseQty:10,purchaseCashOut:30,supplierDuePaidCashOut:30,supplierDueAll:70,purchaseExtraCostCashOut:0},metrics:{},report:{purchaseReportAgg:agg}}),pgSyncQuery(){},renderPaged(id,rows,render){node(id).innerHTML=rows.map(render).join('');},fmt:n=>String(n),round2,todayStr:()=> '2026-10-29',buildCreditMetrics:()=>({allSupplierCredits:[],totalSupplierDue:0}),getProd:()=>({name:'Widget',unit:'PCS'}),txGroupRow(){},txReturnGroupRow(){}});
 vm.runInContext(read('frontend/modules/reports.js'),s);
 assert.equal(s.verifiedFinancialTotalsReady({type:'daily',date:'2026-10-29'}),true);
 s.renderPurchaseReport();
 assert.match(node('rPurchaseStats').innerHTML,/100/);assert.match(node('rPurchaseStats').innerHTML,/70/);
 assert.match(node('rPurchaseBreakdown').innerHTML,/Widget/);assert.match(node('rSupplierBreakdown').innerHTML,/Supplier/);
 s.__CACHED_SNAPSHOT_AVAILABLE=false;
 assert.equal(s.verifiedFinancialTotalsReady({type:'daily',date:'2026-10-29'}),false);
 s.__READ_ONLY=false;s.__CACHED_SNAPSHOT_AVAILABLE=true;
 assert.equal(s.verifiedFinancialTotalsReady({type:'daily',date:'2026-10-29'}),false);
});

test('cached mode disables entry fields, preserves search and restores prior disabled state',()=>{
 const field=id=>({id,type:'text',disabled:false,dataset:{}});
 const entry=field('entryPrice'),search=field('stockSearch'),filter=field('rDate'),locked=field('locked');locked.disabled=true;
 const s=context({__READ_ONLY:true,document:{querySelectorAll:()=>[entry,search,filter,locked]}});
 vm.runInContext(section(html,'function syncCachedInputAccess()', 'function setReadOnlyMode('),s);
 s.syncCachedInputAccess();assert.equal(entry.disabled,true);assert.equal(search.disabled,false);assert.equal(filter.disabled,false);
 s.__READ_ONLY=false;s.syncCachedInputAccess();assert.equal(entry.disabled,false);assert.equal(locked.disabled,true);
});
test('undoing a loan says "Loan entry undone" and reverses it as a loan; an investment says its own', async () => {
  const calls = [];
  const s = context({
    data: { transactions: [
      { id: 'loan-1', type: 'capital-in', capitalSource: 'loan', total: 59, date: '2026-12-04' },
      { id: 'cap-1', type: 'capital-in', capitalSource: '', total: 50, date: '2026-12-04' }
    ] },
    toast() {}, fmt: n => String(n), todayStr: () => '2026-12-04', dateToYMDLocal: d => String(d).slice(0, 10),
    // The PIN and confirm dialogs are screen steps; here they answer yes so the
    // command that follows them can be inspected.
    requireAdminPinReason: async () => true, appConfirm: async () => true,
    KoshWrite: {
      reverse: async args => { calls.push(['reverse', args]); return { ok: true }; },
      deleteCapital: async (id, why) => { calls.push(['deleteCapital', id, why]); return { ok: true }; }
    },
    runEngineCommand: async opts => { calls.push(['command', opts.successToast]); await opts.server(); }
  });
  vm.runInContext(section(html, 'async function undoInvestmentTx(', 'function toggleSelectedMonthLock('), s);
  await s.undoInvestmentTx('loan-1');
  await s.undoInvestmentTx('cap-1');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['command', '↩️ Loan entry undone'],
    ['reverse', { type: 'loan', id: 'loan-1', reason: 'Undone in the app' }],
    ['command', '↩️ Investment entry undone'],
    ['deleteCapital', 'cap-1', 'Undone in the app']
  ]);
});
