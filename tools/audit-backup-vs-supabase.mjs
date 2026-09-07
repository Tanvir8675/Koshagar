// Compare the recovered old-app backup with the imported Supabase shop.
//
// Usage:
//   node tools/audit-backup-vs-supabase.mjs --file "C:\...\backup.json" --shop-id <uuid>
//   node tools/audit-backup-vs-supabase.mjs --file "C:\...\backup.json" --shop-id <uuid> --username tasmim007 --password ...

import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const argOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

function loadDotEnv(path) {
  try {
    const text = readFileSync(path, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!m || process.env[m[1]]) continue;
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {
    // Optional.
  }
}

loadDotEnv('.env.local');

const FILE = argOf('--file');
const SHOP = argOf('--shop-id');
const USERNAME = argOf('--username');
const PASSWORD = argOf('--password');
const URL_BASE = process.env.SUPABASE_URL?.replace(/\/$/, '');
const CONFIG = (() => {
  try { return readFileSync('frontend/config.js', 'utf8'); } catch { return ''; }
})();
const PUBLISHABLE = process.env.SUPABASE_PUBLISHABLE_KEY
  || (/['"](sb_publishable_[^'"]+)['"]/.exec(CONFIG) || [])[1]
  || '';
const SERVICE = process.env.SUPABASE_SERVICE_KEY;

if (!FILE) throw new Error('--file is required');
if (!SHOP) throw new Error('--shop-id is required');
if (!URL_BASE) throw new Error('SUPABASE_URL is required');
if (!SERVICE && !(USERNAME && PASSWORD && PUBLISHABLE)) {
  throw new Error('Use SUPABASE_SERVICE_KEY, or pass --username/--password with the publishable key in frontend/config.js');
}

const raw = JSON.parse(readFileSync(FILE, 'utf8'));
const old = raw.data || raw;

const n = (v) => Number(v || 0);
const r2 = (v) => Math.round(n(v) * 100) / 100;
const r3 = (v) => Math.round(n(v) * 1000) / 1000;
const PHONE = /^01[3-9][0-9]{8}$/;
const partyKey = (name, phone) => PHONE.test(String(phone || '').trim())
  ? `p:${String(phone).trim()}`
  : `n:${String(name || '').trim().toLowerCase()}`;
const money = (v) => r2(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const byAbsDiff = (a, b) => Math.abs(b.diff) - Math.abs(a.diff);

let authKey = SERVICE || PUBLISHABLE;
let bearer = SERVICE || PUBLISHABLE;

async function loginWithPassword() {
  if (!(USERNAME && PASSWORD)) return;
  const resolve = await fetch(`${URL_BASE}/rest/v1/rpc/resolve_login_identifier`, {
    method: 'POST',
    headers: {
      apikey: PUBLISHABLE,
      Authorization: `Bearer ${PUBLISHABLE}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ p_identifier: USERNAME })
  });
  const email = resolve.ok ? await resolve.json() : null;
  const token = await fetch(`${URL_BASE}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: PUBLISHABLE,
      Authorization: `Bearer ${PUBLISHABLE}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email: email || `unknown-${Date.now()}@invalid.local`, password: PASSWORD })
  });
  const text = await token.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!token.ok) throw new Error(`Login failed - ${data?.message || data?.error_description || text}`);
  authKey = PUBLISHABLE;
  bearer = data.access_token;
}

await loginWithPassword();

async function api(path, from = 0, to = 999) {
  const res = await fetch(`${URL_BASE}/rest/v1${path}`, {
    headers: {
      apikey: authKey,
      Authorization: `Bearer ${bearer}`,
      Range: `${from}-${to}`,
      Prefer: 'count=exact'
    }
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(`${res.status} ${path} - ${data?.message || text || res.statusText}`);
  return {
    rows: Array.isArray(data) ? data : [],
    range: res.headers.get('content-range') || ''
  };
}

async function selectAll(path) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { rows, range } = await api(path, from, from + 999);
    out.push(...rows);
    const total = Number((range.match(/\/(\d+)$/) || [])[1]);
    if (rows.length < 1000 || (Number.isFinite(total) && out.length >= total)) break;
  }
  return out;
}

const q = (table, query = 'select=*') => selectAll(`/${table}?shop_id=eq.${SHOP}&${query}`);

const groupDocs = () => {
  const docs = new Map();
  for (const t of old.transactions || []) {
    const key = t.billId ? `bill:${t.billId}:${t.type}` : `single:${t.id}`;
    if (!docs.has(key)) docs.set(key, []);
    docs.get(key).push(t);
  }
  return docs;
};

function oldStock() {
  const stock = new Map();
  for (const t of old.transactions || []) {
    if (t.seedOpening) continue;
    const pid = String(t.productId || '');
    if (!pid || pid === '__CAPITAL__') continue;
    const qty = n(t.qty);
    let delta = 0;
    if (t.type === 'purchase' || t.type === 'adjustment') delta = qty;
    else if (t.type === 'sale') delta = -qty;
    else if (t.type === 'return') delta = t.returnType === 'purchase-return' ? -qty : qty;
    if (delta) stock.set(pid, r3((stock.get(pid) || 0) + delta));
  }
  return stock;
}

function oldCredits() {
  const byCreditPayment = new Map();
  for (const p of old.payments || []) {
    const k = String(p.creditId);
    byCreditPayment.set(k, r2((byCreditPayment.get(k) || 0) + n(p.amount)));
  }
  const bySupplierPayment = new Map();
  for (const p of old.supplierPayments || []) {
    const k = String(p.scId);
    bySupplierPayment.set(k, r2((bySupplierPayment.get(k) || 0) + n(p.amount)));
  }

  const customerRows = (old.credits || []).map((c) => {
    const later = byCreditPayment.get(String(c.id)) || 0;
    return {
      key: partyKey(c.customerName, c.customerPhone),
      name: c.customerName || '',
      phone: c.customerPhone || '',
      total: r2(c.total),
      paid: r2(n(c.paid) + later),
      due: r2(n(c.total) - n(c.paid) - later),
      id: String(c.id),
      bill: String(c.billId || c.txId || c.id)
    };
  });

  const supplierRows = (old.supplierCredits || []).map((c) => {
    const later = bySupplierPayment.get(String(c.id)) || 0;
    return {
      key: partyKey(c.supplierName, c.supplierPhone),
      name: c.supplierName || '',
      phone: c.supplierPhone || '',
      total: r2(c.total),
      paid: r2(n(c.paid) + later),
      due: r2(n(c.total) - n(c.paid) - later),
      id: String(c.id),
      bill: String(c.billId || c.txId || c.id)
    };
  });

  return { customerRows, supplierRows };
}

function sum(rows, field) {
  return r2(rows.reduce((s, row) => s + n(row[field]), 0));
}

function mapSum(rows, keyOf, field) {
  const out = new Map();
  for (const row of rows) out.set(keyOf(row), r2((out.get(keyOf(row)) || 0) + n(row[field])));
  return out;
}

function docCountByType() {
  const out = {};
  for (const [, lines] of groupDocs()) {
    const type = lines[0]?.type || '?';
    out[type] = (out[type] || 0) + 1;
  }
  return out;
}

const [
  products, parties,
  sales, saleLines, purchases, purchaseLines,
  returns, returnLines, adjustments,
  bills, payments, allocations, cashLedger, loans,
  cashSafeInventory,
  stockView, dueTotals, partyDue, billBalances
] = await Promise.all([
  q('products'),
  q('parties'),
  q('sales'),
  q('sale_lines'),
  q('purchases'),
  q('purchase_lines'),
  q('returns'),
  q('return_lines'),
  q('adjustments'),
  q('party_bills'),
  q('payments'),
  q('payment_allocations'),
  q('cash_ledger'),
  q('loans'),
  q('inventory_movements'),
  q('v_product_stock', 'select=product_id,qty,stock_value'),
  q('v_due_totals'),
  q('v_party_due'),
  q('v_bill_balances')
]);

const oldDocs = groupDocs();
const oldDocTypes = docCountByType();
const oldStockMap = oldStock();
const { customerRows, supplierRows } = oldCredits();
const oldCustomerDue = sum(customerRows, 'due');
const oldSupplierDue = sum(supplierRows, 'due');
const oldLoanDue = r2((old.transactions || [])
  .filter((t) => t.type === 'capital-in' && String(t.capitalSource || '') === 'loan')
  .reduce((s, t) => s + n(t.total || t.cashPaid), 0)
  - (old.loanPayments || []).reduce((s, p) => s + n(p.amount), 0));

const newDue = dueTotals[0] || {};
const newStockProducts = stockView.filter((s) => Math.abs(n(s.qty)) > 0.001);
const oldStockProducts = [...oldStockMap.entries()].filter(([, qty]) => Math.abs(qty) > 0.001);
const oldNegStock = oldStockProducts.filter(([, qty]) => qty < -0.001);
const newNegStock = newStockProducts.filter((s) => n(s.qty) < -0.001);

const productLegacy = new Map(products.map((p) => [String(p.id), String(p.legacy_id || '')]));
const oldProductName = new Map((old.products || []).map((p) => [String(p.id), p.name || String(p.id)]));
const productNameByLegacy = new Map(products.map((p) => [String(p.legacy_id || ''), p.name || String(p.legacy_id || '')]));
const stockByLegacy = new Map();
for (const s of stockView) {
  const legacy = productLegacy.get(String(s.product_id));
  if (legacy) stockByLegacy.set(legacy, r3(s.qty));
}
const stockDiffs = [];
for (const [pid, oldQty] of oldStockMap) {
  const newQty = stockByLegacy.get(pid) || 0;
  const diff = r3(newQty - oldQty);
  if (Math.abs(diff) > 0.001) stockDiffs.push({
    product: pid,
    name: productNameByLegacy.get(pid) || oldProductName.get(pid) || '',
    oldQty,
    newQty,
    diff
  });
}
for (const [pid, newQty] of stockByLegacy) {
  if (oldStockMap.has(pid)) continue;
  const diff = r3(newQty);
  if (Math.abs(diff) > 0.001) stockDiffs.push({
    product: pid,
    name: productNameByLegacy.get(pid) || oldProductName.get(pid) || '',
    oldQty: 0,
    newQty,
    diff
  });
}

const oldPartyCustomer = mapSum(customerRows, (r) => r.key, 'due');
const oldPartySupplier = mapSum(supplierRows, (r) => r.key, 'due');
const partyKeyById = new Map(parties.map((p) => [
  String(p.id),
  partyKey(p.name, p.phone)
]));
const partyNameByKey = new Map(parties.map((p) => [
  partyKey(p.name, p.phone),
  `${p.name || ''}${p.phone ? ` (${p.phone})` : ''}`
]));
for (const r of [...customerRows, ...supplierRows]) if (!partyNameByKey.has(r.key)) {
  partyNameByKey.set(r.key, `${r.name}${r.phone ? ` (${r.phone})` : ''}`);
}
const newPartyRec = new Map();
const newPartyPay = new Map();
const newPartyAdv = new Map();
for (const d of partyDue) {
  const key = partyKeyById.get(String(d.party_id));
  if (!key) continue;
  newPartyRec.set(key, r2(d.receivable));
  newPartyPay.set(key, r2(d.payable));
  newPartyAdv.set(key, r2(d.advance));
}
const customerDiffs = [];
const customerKeys = new Set([...oldPartyCustomer.keys(), ...newPartyRec.keys()]);
for (const key of customerKeys) {
  const oldDue = oldPartyCustomer.get(key) || 0;
  const newDue = newPartyRec.get(key) || 0;
  const advance = newPartyAdv.get(key) || 0;
  const diff = r2(newDue - oldDue);
  if (Math.abs(diff) > 0.01 || advance > 0.01) {
    customerDiffs.push({ party: partyNameByKey.get(key) || key, oldDue, newReceivable: newDue, advance, netAfterAdvance: r2(newDue - advance), diff });
  }
}
const supplierDiffs = [];
const supplierKeys = new Set([...oldPartySupplier.keys(), ...newPartyPay.keys()]);
for (const key of supplierKeys) {
  const oldDue = oldPartySupplier.get(key) || 0;
  const newDue = newPartyPay.get(key) || 0;
  const diff = r2(newDue - oldDue);
  if (Math.abs(diff) > 0.01) {
    supplierDiffs.push({ party: partyNameByKey.get(key) || key, oldDue, newPayable: newDue, diff });
  }
}

const billOpen = billBalances.filter((b) => n(b.balance) > 0.001);
const cashIn = r2(cashLedger.filter((c) => c.direction === 'in').reduce((s, c) => s + n(c.amount), 0));
const cashOut = r2(cashLedger.filter((c) => c.direction === 'out').reduce((s, c) => s + n(c.amount), 0));

const newDocTypes = {
  sale: sales.filter((s) => s.status === 'posted').length,
  purchase: purchases.filter((p) => p.status === 'posted').length,
  return: returns.filter((r) => r.status === 'posted').length,
  adjustment: adjustments.filter((a) => a.status === 'posted').length,
  payment: payments.filter((p) => p.status === 'posted').length,
  loan: loans.filter((l) => l.status === 'posted').length
};

const oldCash = (() => {
  const txs = old.transactions || [];
  const saleCashIn = r2(txs.filter((t) => t.type === 'sale').reduce((s, t) => s + n(t.cashPaid), 0));
  const purchaseGoodsOut = r2(txs.filter((t) => t.type === 'purchase').reduce((s, t) => s + n(t.cashPaid), 0));
  const purchaseExtraOut = r2(txs.filter((t) => t.type === 'purchase').reduce((s, t) => s + n(t.lineExtraCost ?? t.invoiceExtraCost), 0));
  const saleReturnOut = r2(txs.filter((t) => t.type === 'return' && t.returnType !== 'purchase-return').reduce((s, t) => s + n(t.cashPaid), 0));
  const purchaseReturnIn = r2(txs.filter((t) => t.type === 'return' && t.returnType === 'purchase-return').reduce((s, t) => s + n(t.cashPaid), 0));
  const capitalIn = r2(txs.filter((t) => t.type === 'capital-in' && !t.seedOpening).reduce((s, t) => s + n(t.total || t.cashPaid), 0));
  const capitalOut = r2(txs.filter((t) => t.type === 'capital-out').reduce((s, t) => s + n(t.total || t.cashPaid), 0));
  const customerPaymentIn = r2((old.payments || []).reduce((s, p) => s + n(p.amount), 0));
  const supplierPaymentOut = r2((old.supplierPayments || []).reduce((s, p) => s + n(p.amount), 0));
  const loanPaymentOut = r2((old.loanPayments || []).reduce((s, p) => s + n(p.amount), 0));
  const expenseOut = r2((old.extraExpenses || []).reduce((s, e) => s + n(e.amount), 0));
  const withdrawalOut = r2((old.cashWithdrawals || []).reduce((s, w) => s + n(w.amount), 0));
  const opening = r2(Object.values(old.openingCashByDate || {}).reduce((s, v) => s + n(v), 0));
  const cashIn = r2(saleCashIn + purchaseReturnIn + capitalIn + customerPaymentIn);
  const cashOut = r2(purchaseGoodsOut + purchaseExtraOut + saleReturnOut + supplierPaymentOut + loanPaymentOut + expenseOut + withdrawalOut + capitalOut);
  return { opening, saleCashIn, purchaseReturnIn, capitalIn, customerPaymentIn,
           purchaseGoodsOut, purchaseExtraOut, saleReturnOut, supplierPaymentOut,
           loanPaymentOut, expenseOut, withdrawalOut, capitalOut, cashIn, cashOut,
           closing: r2(opening + cashIn - cashOut) };
})();

const newCashBySource = (() => {
  const inOf = (table) => r2(cashLedger.filter((c) => c.source_table === table && c.direction === 'in').reduce((s, c) => s + n(c.amount), 0));
  const outOf = (table) => r2(cashLedger.filter((c) => c.source_table === table && c.direction === 'out').reduce((s, c) => s + n(c.amount), 0));
  return {
    saleCashIn: inOf('sales'),
    purchaseReturnIn: r2(cashLedger.filter((c) => c.source_table === 'returns' && c.direction === 'in').reduce((s, c) => s + n(c.amount), 0)),
    capitalIn: inOf('capital_movements') + inOf('loans'),
    customerPaymentIn: r2(cashLedger.filter((c) => c.source_table === 'payments' && c.direction === 'in').reduce((s, c) => s + n(c.amount), 0)),
    purchaseAndExtraOut: outOf('purchases'),
    saleReturnOut: r2(cashLedger.filter((c) => c.source_table === 'returns' && c.direction === 'out').reduce((s, c) => s + n(c.amount), 0)),
    supplierAndLoanPaymentOut: r2(cashLedger.filter((c) => c.source_table === 'payments' && c.direction === 'out').reduce((s, c) => s + n(c.amount), 0)),
    expenseOut: outOf('expenses'),
    withdrawalOut: outOf('cash_withdrawals'),
    capitalOut: outOf('capital_movements'),
    cashIn,
    cashOut
  };
})();

console.log('\n================ OLD BACKUP VS NEW SUPABASE AUDIT ================');
console.log(`Shop: ${SHOP}`);
console.log(`Backup: ${(old.products || []).length} products, ${(old.transactions || []).length} transaction rows, ${oldDocs.size} grouped documents`);

console.log('\nCOUNTS');
console.table([
  { area: 'products', old: (old.products || []).filter((p) => String(p.id) !== '__CAPITAL__').length, new: products.length, diff: products.length - (old.products || []).filter((p) => String(p.id) !== '__CAPITAL__').length },
  { area: 'parties', old: new Set([...(old.credits || []).map((c) => c.customerPhone || c.customerName), ...(old.supplierCredits || []).map((c) => c.supplierPhone || c.supplierName)]).size, new: parties.length, diff: null },
  { area: 'sale docs', old: oldDocTypes.sale || 0, new: newDocTypes.sale, diff: newDocTypes.sale - (oldDocTypes.sale || 0) },
  { area: 'purchase docs', old: oldDocTypes.purchase || 0, new: newDocTypes.purchase, diff: newDocTypes.purchase - (oldDocTypes.purchase || 0) },
  { area: 'return docs', old: oldDocTypes.return || 0, new: newDocTypes.return, diff: newDocTypes.return - (oldDocTypes.return || 0) },
  { area: 'adjustment docs', old: oldDocTypes.adjustment || 0, new: newDocTypes.adjustment, diff: newDocTypes.adjustment - (oldDocTypes.adjustment || 0) },
  { area: 'payments', old: (old.payments || []).length + (old.supplierPayments || []).length + (old.loanPayments || []).length, new: newDocTypes.payment, diff: newDocTypes.payment - ((old.payments || []).length + (old.supplierPayments || []).length + (old.loanPayments || []).length) },
  { area: 'loans', old: (old.transactions || []).filter((t) => t.type === 'capital-in' && String(t.capitalSource || '') === 'loan').length, new: newDocTypes.loan, diff: newDocTypes.loan - (old.transactions || []).filter((t) => t.type === 'capital-in' && String(t.capitalSource || '') === 'loan').length }
]);

console.log('\nDUES');
console.table([
  { area: 'customer due', old: money(oldCustomerDue), new: money(newDue.total_receivable), diff: money(n(newDue.total_receivable) - oldCustomerDue) },
  { area: 'supplier due without loans', old: money(oldSupplierDue), new: money(n(newDue.total_payable) - oldLoanDue), diff: money(n(newDue.total_payable) - oldLoanDue - oldSupplierDue) },
  { area: 'loan due', old: money(oldLoanDue), new: money(oldLoanDue), diff: money(0) },
  { area: 'supplier + loan payable', old: money(oldSupplierDue + oldLoanDue), new: money(newDue.total_payable), diff: money(n(newDue.total_payable) - oldSupplierDue - oldLoanDue) }
]);

console.log('\nSTOCK');
console.table([
  { area: 'products with stock', old: oldStockProducts.length, new: newStockProducts.length, diff: newStockProducts.length - oldStockProducts.length },
  { area: 'negative stock products', old: oldNegStock.length, new: newNegStock.length, diff: newNegStock.length - oldNegStock.length },
  { area: 'stock value FIFO', old: '(old app has no auditable FIFO value in backup)', new: money(stockView.reduce((s, r) => s + n(r.stock_value), 0)), diff: '' },
  { area: 'stock qty mismatched products', old: 0, new: stockDiffs.length, diff: stockDiffs.length }
]);

console.log('\nPOSTGRES INTERNALS');
console.table([
  { area: 'sale lines', count: saleLines.length },
  { area: 'purchase lines', count: purchaseLines.length },
  { area: 'return lines', count: returnLines.length },
  { area: 'party bills open', count: billOpen.length },
  { area: 'payments', count: payments.length },
  { area: 'payment allocations', count: allocations.length },
  { area: 'cash ledger in', count: money(cashIn) },
  { area: 'cash ledger out', count: money(cashOut) },
  { area: 'cash ledger net', count: money(cashIn - cashOut) }
]);

console.log('\nCASH MOVEMENT TOTALS');
console.table([
  { area: 'opening cash', old: money(oldCash.opening), new: '(opening_cash table, not cash_ledger)', diff: '' },
  { area: 'sale cash in', old: money(oldCash.saleCashIn), new: money(newCashBySource.saleCashIn), diff: money(newCashBySource.saleCashIn - oldCash.saleCashIn) },
  { area: 'purchase return cash in', old: money(oldCash.purchaseReturnIn), new: money(newCashBySource.purchaseReturnIn), diff: money(newCashBySource.purchaseReturnIn - oldCash.purchaseReturnIn) },
  { area: 'capital/loan cash in', old: money(oldCash.capitalIn), new: money(newCashBySource.capitalIn), diff: money(newCashBySource.capitalIn - oldCash.capitalIn) },
  { area: 'customer payments in', old: money(oldCash.customerPaymentIn), new: money(newCashBySource.customerPaymentIn), diff: money(newCashBySource.customerPaymentIn - oldCash.customerPaymentIn) },
  { area: 'purchase goods+extra out', old: money(oldCash.purchaseGoodsOut + oldCash.purchaseExtraOut), new: money(newCashBySource.purchaseAndExtraOut), diff: money(newCashBySource.purchaseAndExtraOut - oldCash.purchaseGoodsOut - oldCash.purchaseExtraOut) },
  { area: 'sale return cash out', old: money(oldCash.saleReturnOut), new: money(newCashBySource.saleReturnOut), diff: money(newCashBySource.saleReturnOut - oldCash.saleReturnOut) },
  { area: 'supplier/loan payments out', old: money(oldCash.supplierPaymentOut + oldCash.loanPaymentOut), new: money(newCashBySource.supplierAndLoanPaymentOut), diff: money(newCashBySource.supplierAndLoanPaymentOut - oldCash.supplierPaymentOut - oldCash.loanPaymentOut) },
  { area: 'expenses out', old: money(oldCash.expenseOut), new: money(newCashBySource.expenseOut), diff: money(newCashBySource.expenseOut - oldCash.expenseOut) },
  { area: 'withdrawals out', old: money(oldCash.withdrawalOut), new: money(newCashBySource.withdrawalOut), diff: money(newCashBySource.withdrawalOut - oldCash.withdrawalOut) },
  { area: 'capital out', old: money(oldCash.capitalOut), new: money(newCashBySource.capitalOut), diff: money(newCashBySource.capitalOut - oldCash.capitalOut) },
  { area: 'total cash ledger in', old: money(oldCash.cashIn), new: money(newCashBySource.cashIn), diff: money(newCashBySource.cashIn - oldCash.cashIn) },
  { area: 'total cash ledger out', old: money(oldCash.cashOut), new: money(newCashBySource.cashOut), diff: money(newCashBySource.cashOut - oldCash.cashOut) }
]);

console.log('\nTOP CUSTOMER DUE DIFFERENCES');
console.table(customerDiffs.sort(byAbsDiff).slice(0, 25));

console.log('\nTOP SUPPLIER/PAYABLE DIFFERENCES');
console.table(supplierDiffs.sort(byAbsDiff).slice(0, 25));

console.log('\nTOP STOCK QUANTITY DIFFERENCES');
console.table(stockDiffs.sort(byAbsDiff).slice(0, 25));

if (stockDiffs.length) {
  console.log('\nDETAIL FOR STOCK DIFFERENCES');
  for (const d of stockDiffs.sort(byAbsDiff).slice(0, 5)) {
    const productIds = products.filter((p) => String(p.legacy_id) === d.product).map((p) => p.id);
    const oldRows = (old.transactions || [])
      .filter((t) => String(t.productId || '') === d.product)
      .map((t) => ({
        id: t.id,
        type: t.type,
        returnType: t.returnType || '',
        billId: t.billId || t.sourceBillId || '',
        linkedTxId: t.linkedTxId || '',
        qty: n(t.qty),
        cashPaid: n(t.cashPaid),
        total: n(t.total),
        date: t.date
      }));
    const newRows = inventoryRowsForProducts(productIds);
    console.log(`\n${d.product} ${d.name}: old ${d.oldQty}, new ${d.newQty}, diff ${d.diff}`);
    console.log('Old movements:');
    console.table(oldRows);
    console.log('New inventory movements:');
    console.table(newRows);
  }
}

function inventoryRowsForProducts(productIds) {
  const ids = new Set(productIds.map(String));
  return cashSafeInventory
    .filter((m) => ids.has(String(m.product_id)))
    .map((m) => ({
      type: m.movement_type,
      qty: n(m.qty_delta),
      source: `${m.source_table}:${m.source_id}`,
      date: m.business_date
    }));
}

console.log('\nNOTES');
console.log('- Old supplier due excludes loans. New total_payable includes loans because a loan is money owed.');
console.log('- If a customer row has advance equal to the diff, the payment exists but was not allocated to an old bill.');
console.log('- Stock value is more reliable in the new database because FIFO lots/consumption are stored and auditable.');
