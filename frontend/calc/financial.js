// calc/financial.js — KoshCalc financial calculation layer
// Phase 3 extraction. Classic script sharing index.html's global scope; loads
// AFTER the main script (so the globals it reads at call time already exist)
// and before bootstrap. Pure, DOM-free financial math — the single source of
// truth for snapshot/report calculations. Reads the global `data` object and
// pure helpers (round2, buildPeriodMatcher, getNetTxView, getReturnCost,
// getCreditDueAsOf, getSupplierDueAsOf, getCreditDue, getStock, getProd,
// getOpeningCashForDate, getTotalInventoryValueAsOf, getPeriodStartDate,
// getPeriodEndDate,
// groupTxnsByBill, groupReturnTxns, isLinkedReturnTx, buildCreditMetrics,
// todayStr). No DOM access.

// ===== KoshCalc — isolated financial calculation namespace (Phase 1) =====
var KoshCalc = window.KoshCalc || (window.KoshCalc = {});

function saleCostTotal(t) {
  if(typeof getSaleCostTotal === 'function') return getSaleCostTotal(t);
  const exact = Number(t && t.costTotal);
  if(Number.isFinite(exact) && exact >= 0) return round2(exact);
  return round2((Number(t && t.cost) || 0) * (Number(t && t.qty) || 0));
}

function returnCostTotal(t) {
  if(typeof getReturnCostTotal === 'function') return getReturnCostTotal(t);
  return round2(getReturnCost(t) * (Number(t && t.qty) || 0));
}

// The transactions themselves, and the same rule: they come from the server or
// they do not come at all. See _loadPeriodJsonRowsFromSqlite below.
KoshCalc._loadPeriodTransactionsFromSqlite = function() {
  return null;
};

// THERE IS ONE SOURCE OF TRUTH, AND IT IS THE SERVER.
//
// This used to read six tables straight out of the device's SQLite database and
// prefer them over `data`, which is loaded from Postgres. On any device that
// still had rows from the offline era - and every device the old app ran on
// does - the old credits, payments and withdrawals silently won, and the
// dashboard quoted figures from a database nobody had written to in months.
//
// Nothing reads SQLite now. The function stays so the six call sites below keep
// their shape (`fromSqlite(...) || data.x.filter(...)`), and it always says "not
// here", so the filter beside it is what runs. Deleting the calls instead would
// touch six arithmetic expressions to no benefit.
KoshCalc._loadPeriodJsonRowsFromSqlite = function() {
  return null;
};

KoshCalc._computeFinancialSnapshotUncached = function(periodType, periodDate) {
  const inPeriod = buildPeriodMatcher(periodType, periodDate);
  const cutoffYmd = typeof getPeriodEndDate === 'function' ? getPeriodEndDate(periodType, periodDate) : (periodDate || todayStr());
  const periodTransactions = KoshCalc._loadPeriodTransactionsFromSqlite(periodType, periodDate) || data.transactions;
  const sqlPeriodScoped = periodTransactions !== data.transactions;
  const periodTx = sqlPeriodScoped ? periodTransactions : data.transactions.filter(t => inPeriod(t.date));
  const salesRaw = periodTx.filter(t => t.type === 'sale');
  const purchasesRaw = periodTx.filter(t => t.type === 'purchase' && !t.opening);
  const saleReturnsRaw = periodTx.filter(t =>
    t.type === 'return' &&
    (t.returnType === 'sale-return' || !t.returnType)
  );
  const purchaseReturnsRaw = periodTx.filter(t =>
    t.type === 'return' &&
    t.returnType === 'purchase-return'
  );
  const capitalInRaw = periodTx.filter(t => t.type === 'capital-in' && !t.seedOpening);
  const capitalOutRaw = periodTx.filter(t => t.type === 'capital-out');
  const adjustmentsRaw = periodTx.filter(t => t.type === 'adjustment');
  const salesNet = salesRaw.map(getNetTxView).filter(t => t.qty > 0.0001);
  const purchasesNet = purchasesRaw.map(getNetTxView).filter(t => t.qty > 0.0001);

  // Revenue/profit must always deduct ALL sale returns (linked + unlinked).
  // Linked returns are transactional adjustments and must remain visible in return totals.
  const grossSalesRevenue = round2(salesRaw.reduce((s, t) => s + (Number(t.total) || 0), 0));
  const saleReturnRevenue = round2(saleReturnsRaw.reduce((s, t) => s + (Number(t.total) || 0), 0));

  // A DISCOUNT ON THE WHOLE BILL IS NOT REVENUE.
  //
  // Every row of a bill carries the same header discount, so it is counted once
  // per bill. Summing it row by row would multiply it by the number of items.
  //
  // This used to be missing entirely: revenue was the sum of the line totals and
  // the bill discount reduced nothing. The cash was right and the customer's
  // balance was right; what the shop appeared to have EARNED was overstated by
  // exactly the discount - 1,000 of revenue reported against 900 that would
  // ever arrive. Corrected here and in 41_profit_summary.sql together, because
  // correcting one calculator alone only makes the two disagree.
  //
  // Line discounts are not involved: sale_lines.line_total already has those
  // taken off, by the column's own definition.
  const billDiscountByBill = new Map();
  for (const t of salesRaw) {
    const bill = String(t.billId || t.id || '');
    if (bill && !billDiscountByBill.has(bill)) {
      billDiscountByBill.set(bill, Number(t.docBillDiscount) || 0);
    }
  }
  const saleBillDiscount = round2([...billDiscountByBill.values()].reduce((s, v) => s + v, 0));

  // Period-consistent net sales: only current-period sale minus current-period sale return.
  const netRevenue = round2(grossSalesRevenue - saleBillDiscount - saleReturnRevenue);

  const grossSalesCost = round2(salesRaw.reduce((s, t) => s + saleCostTotal(t), 0));
  const saleReturnCost = round2(saleReturnsRaw.reduce((s, t) => s + returnCostTotal(t), 0));
  const netCost = round2(grossSalesCost - saleReturnCost);
  // STOCK ADJUSTMENTS HAVE A DIRECTION.
  //
  // damage, theft and correction_out take goods off the shelf and cost the shop
  // what those goods were worth. correction_in PUTS GOODS ON the shelf - it
  // creates a lot, the same as an opening balance does (10_adjustments.sql).
  //
  // Every kind used to be added up together and called a loss, so finding stock
  // you already owned made the day's profit fall by its value. Netted now, and
  // netted rather than merely ignored: a stock count that comes out low is a
  // cost, one that comes out high is not, and counting only the first would
  // describe a business that can lose by counting but never gain.
  //
  // 41_profit_summary.sql applies the same rule; changing one alone would only
  // make the two calculators disagree.
  //
  // The stored exact total is preferred; cost × qty is a legacy fallback (it
  // rebuilds the amount from a rounded per-unit rate and can drift by a paisa).
  const adjustmentLossTotal = round2(adjustmentsRaw.reduce((s, t) => {
    const stored = Number(t.total);
    const amount = Number.isFinite(stored) && stored > 0
      ? round2(stored)
      : round2((Number(t.cost) || 0) * (Number(t.qty) || 0));
    const sign = String(t.adjustmentType || '') === 'correction_in' ? -1 : 1;
    return s + sign * amount;
  }, 0));
  // Single source of truth for profit: net revenue - net cost - adjustment losses.
  const profit = round2(netRevenue - netCost - adjustmentLossTotal);

  const saleCashIn = round2(salesRaw.reduce((s, t) => s + (t.cashPaid !== undefined ? t.cashPaid : t.total), 0));
  const saleReturnCashOut = round2(saleReturnsRaw.reduce((s, t) => s + (t.cashPaid !== undefined ? t.cashPaid : t.total), 0));
  const cashSales = round2(saleCashIn - saleReturnCashOut);

  const periodCredits = KoshCalc._loadPeriodJsonRowsFromSqlite('credits', periodType, periodDate) || data.credits.filter(c => inPeriod(c.date));
  const periodPayments = KoshCalc._loadPeriodJsonRowsFromSqlite('payments', periodType, periodDate) || data.payments.filter(p => inPeriod(p.date));
  const periodSupplierCredits = KoshCalc._loadPeriodJsonRowsFromSqlite('supplier_credits', periodType, periodDate) || (data.supplierCredits || []).filter(sc => inPeriod(sc.date));
  const periodSupplierPayments = KoshCalc._loadPeriodJsonRowsFromSqlite('supplier_payments', periodType, periodDate) || (data.supplierPayments || []).filter(sp => inPeriod(sp.date));
  const periodCreditGiven = round2(periodCredits.reduce((s, c) => s + (Number(c.total) || 0), 0));
  const periodCreditPaidNow = round2(periodCredits.reduce((s, c) => s + (Number(c.paid) || 0), 0));
  const periodCreditDue = round2(periodCredits.reduce((s, c) => s + getCreditDueAsOf(c, cutoffYmd), 0));
  const periodPaymentsReceived = round2(periodPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0));

  const purchaseCashPaid = round2(purchasesRaw.reduce((s, t) => s + (t.cashPaid !== undefined ? t.cashPaid : t.total), 0));
  const purchaseExtraCostCashOut = round2(purchasesRaw.reduce((s, t) => s + (Number(t.lineExtraCost) || 0), 0));
  const supplierDuePaidCashOut = round2(periodSupplierPayments.reduce((s, sp) => s + (Number(sp.amount) || 0), 0));
  const purchaseReturnCashIn = round2(purchaseReturnsRaw.reduce((s, t) => s + (t.cashPaid !== undefined ? t.cashPaid : t.total), 0));
  const purchaseCashOut = round2(purchaseCashPaid + purchaseExtraCostCashOut + supplierDuePaidCashOut - purchaseReturnCashIn);
  const netPurchaseValue = round2(
    purchasesRaw.reduce((s, t) => s + (Number(t.total) || 0) + (Number(t.lineExtraCost) || 0), 0)
    - purchaseReturnsRaw.reduce((s, t) => s + (Number(t.total) || 0), 0)
  );
  const netPurchaseQty = round2(
    purchasesRaw.reduce((s, t) => s + (Number(t.qty) || 0), 0)
    - purchaseReturnsRaw.reduce((s, t) => s + (Number(t.qty) || 0), 0)
  );
  // The period figure splits the same way, and for the same reason: it feeds
  // the dashboard's "Purchased (Cash)" card, and money borrowed this month was
  // not stock bought this month.
  const periodLoanDue = round2(
    periodSupplierCredits.reduce((s, sc) => s + (sc && sc.isLoan ? getSupplierDueAsOf(sc, cutoffYmd) : 0), 0)
  );
  const periodSupplierDue = round2(
    periodSupplierCredits.reduce((s, sc) => s + (sc && sc.isLoan ? 0 : getSupplierDueAsOf(sc, cutoffYmd)), 0)
  );
  const purchaseNetSpendNow = round2(purchaseCashOut + periodSupplierDue);

  // ONE FIGURE PER SIDE OF THE COUNTER, AND THE SAME ONE EVERY SCREEN SHOWS.
  //
  // These used to be netted per person: someone owed 5,058 who was owed 6,200
  // was counted once, as 1,142 of payable, and both headline figures fell by
  // 5,058. Arithmetically defensible, and it made the report disagree with the
  // credit page - which adds up bills, because a bill is what gets settled -
  // by exactly that amount, with no way for the reader to tell which was which.
  //
  // A bill is counted on the side that RAISED it, which is what the credit page
  // has always done (sideOfBill in load-shop.js) and what fixes the problem
  // 58_due_is_netted_per_party.sql was written for: a customer's credit note
  // stays on the customer's side instead of swelling "you owe suppliers". That
  // was the actual fault; netting was a heavier remedy than it needed.
  //
  // So the shopkeeper now reads one customer-due figure and one supplier-due
  // figure, and they are the same on the credit page, the dashboard and the
  // report. 62_due_totals_by_side.sql makes the database answer the same way.
  const sideOf = (c) => (typeof creditSideOf === 'function')
    ? creditSideOf(c)
    : (String(c && c.direction) === 'payable' ? 'supplier' : 'customer');
  let customerDueAll = 0, supplierDueAll = 0, loanDueAll = 0;
  let owedToCustomers = 0, owedBySuppliers = 0;
  const sortInto = (c, due) => {
    if (!(due > 0)) return;
    const payable = String(c && c.direction) === 'payable';
    if (c && c.isLoan) { loanDueAll = round2(loanDueAll + due); return; }
    if (sideOf(c) === 'customer') {
      if (payable) owedToCustomers = round2(owedToCustomers + due);
      else customerDueAll = round2(customerDueAll + due);
    } else {
      if (payable) supplierDueAll = round2(supplierDueAll + due);
      else owedBySuppliers = round2(owedBySuppliers + due);
    }
  };
  (data.credits || []).forEach((c)  => sortInto(c,  getCreditDueAsOf(c, cutoffYmd)));
  (data.supplierCredits || []).forEach((sc) => sortInto(sc, getSupplierDueAsOf(sc, cutoffYmd)));
  // Worth still counts every open bill, whichever way round it runs, so a
  // credit note or a supplier who owes the shop cannot fall out of it.
  const payableDueAll = round2(supplierDueAll + loanDueAll + owedToCustomers);
  const receivableDueAll = round2(customerDueAll + owedBySuppliers);
  const investmentInRaw = capitalInRaw.filter(t => String(t.capitalSource || 'investment') !== 'loan');
  const loanInRaw = capitalInRaw.filter(t => String(t.capitalSource || '') === 'loan');
  const investmentCashIn = round2(investmentInRaw.reduce((s, t) => s + (Number(t.total) || Number(t.cashPaid) || 0), 0));
  const loanCashIn = round2(loanInRaw.reduce((s, t) => s + (Number(t.total) || Number(t.cashPaid) || 0), 0));
  const capitalCashIn = round2(investmentCashIn + loanCashIn);
  const capitalCashOut = round2(capitalOutRaw.reduce((s, t) => s + (Number(t.total) || Number(t.cashPaid) || 0), 0));
  const extraExpensesList = KoshCalc._loadPeriodJsonRowsFromSqlite('extra_expenses', periodType, periodDate) || (data.extraExpenses || []).filter(e => inPeriod(e.date));
  const extraExpensesTotal = round2(extraExpensesList.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  // Owner cash withdrawals (drawings): reduce cash-in-hand, NOT profit.
  const cashWithdrawalsList = KoshCalc._loadPeriodJsonRowsFromSqlite('cash_withdrawals', periodType, periodDate) || (data.cashWithdrawals || []).filter(w => inPeriod(w.date));
  const cashWithdrawalsTotal = round2(cashWithdrawalsList.reduce((s, w) => s + (Number(w.amount) || 0), 0));
  const loanPaymentsList = KoshCalc._loadPeriodJsonRowsFromSqlite('loan_payments', periodType, periodDate) || (data.loanPayments || []).filter(lp => inPeriod(lp.date));
  const loanPaymentCashOut = round2(loanPaymentsList.reduce((s, lp) => s + (Number(lp.amount) || 0), 0));
  const netCashDelta = round2(saleCashIn + periodPaymentsReceived + purchaseReturnCashIn + capitalCashIn - purchaseCashPaid - purchaseExtraCostCashOut - saleReturnCashOut - supplierDuePaidCashOut - capitalCashOut - extraExpensesTotal - cashWithdrawalsTotal - loanPaymentCashOut);
  const totalIncomeBreakdown = round2(saleCashIn + periodPaymentsReceived + purchaseReturnCashIn + capitalCashIn);
  const totalCostBreakdown = round2(purchaseCashPaid + purchaseExtraCostCashOut + saleReturnCashOut + supplierDuePaidCashOut + capitalCashOut + extraExpensesTotal + cashWithdrawalsTotal + loanPaymentCashOut);
  const purchaseCreditAtBuy = round2(Math.max(0, purchasesRaw.reduce((s, t) => s + (Number(t.total) || 0), 0) - purchaseCashPaid));

  return {
    inPeriod,
    salesRaw,
    purchasesRaw,
    saleReturnsRaw,
    purchaseReturnsRaw,
    capitalInRaw,
    investmentInRaw,
    loanInRaw,
    capitalOutRaw,
    adjustmentsRaw,
    salesNet,
    purchasesNet,
    grossSalesRevenue,
    saleBillDiscount,
    saleReturnRevenue,
    netRevenue,
    grossSalesCost,
    saleReturnCost,
    netCost,
    profit,
    adjustmentLossTotal,
    saleCashIn,
    saleReturnCashOut,
    cashSales,
    periodCredits,
    periodCreditGiven,
    periodCreditPaidNow,
    periodCreditDue,
    periodPaymentsReceived,
    supplierDuePaidCashOut,
    purchaseCashPaid,
    purchaseExtraCostCashOut,
    purchaseReturnCashIn,
    capitalCashIn,
    investmentCashIn,
    loanCashIn,
    capitalCashOut,
    purchaseCashOut,
    purchaseNetSpendNow,
    netPurchaseValue,
    netPurchaseQty,
    periodSupplierDue,
    periodLoanDue,
    customerDueAll,
    supplierDueAll,
    loanDueAll,
    payableDueAll,
    receivableDueAll,
    owedToCustomers,
    owedBySuppliers,
    netCashDelta,
    totalIncomeBreakdown,
    totalCostBreakdown,
    purchaseCreditAtBuy,
    extraExpensesTotal,
    extraExpensesList,
    cashWithdrawalsTotal,
    cashWithdrawalsList,
    loanPaymentCashOut,
    loanPaymentsList
  };
};

// ===== Phase 5 — financial snapshot memoization =====
// Full-content signature (dual FNV-1a, 64-bit combined) over every field the
// snapshot reads. Re-checked on each call, so any changed value changes the
// key and a stale result can never be served. Also force-cleared by
// invalidateCoreCalcState() as a fast path. Returned snapshots are treated
// as read-only by all callers.
let __financialSnapshotCache = new Map();
let __financialViewCache = new Map();
let __centralBundleCache = new Map();

// Called by the main script's invalidateCoreCalcState() via the global KoshCalc
// object (load-order-safe — no cross-script `let` reference).
KoshCalc.invalidateSnapshotCache = function() {
  __financialSnapshotCache.clear();
  __financialViewCache.clear();
  __centralBundleCache.clear();
};

function computeFinancialSignature() {
  let h1 = 0x811c9dc5 >>> 0, h2 = 0xc2b2ae35 >>> 0;
  const feed = (val) => {
    const s = String(val);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ c, 0x85ebca77) >>> 0;
    }
    h1 = Math.imul(h1 ^ 0x7c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ 0x7c, 0x85ebca77) >>> 0;
  };
  const txs = data.transactions || [];
  feed('T'); feed(txs.length);
  for (let i = 0; i < txs.length; i++) {
    const t = txs[i];
    feed(t.id); feed(t.type); feed(t.date);
    feed(t.qty); feed(t.total); feed(t.cost); feed(t.costTotal); feed(t.price);
    feed(t.cashPaid); feed(t.returnType); feed(t.linkedTxId); feed(t.seedOpening); feed(t.opening);
  }
  const credits = data.credits || [];
  feed('C'); feed(credits.length);
  for (let i = 0; i < credits.length; i++) {
    const c = credits[i];
    feed(c.id); feed(c.date); feed(c.total); feed(c.paid);
    feed(c.txId); feed(Array.isArray(c.txIds) ? c.txIds.join(',') : '');
  }
  const payments = data.payments || [];
  feed('P'); feed(payments.length);
  for (let i = 0; i < payments.length; i++) {
    const p = payments[i];
    feed(p.id); feed(p.date); feed(p.amount); feed(p.creditId);
  }
  const supplierCredits = data.supplierCredits || [];
  feed('S'); feed(supplierCredits.length);
  for (let i = 0; i < supplierCredits.length; i++) {
    const sc = supplierCredits[i];
    feed(sc.id); feed(sc.date); feed(sc.total); feed(sc.paid);
  }
  const supplierPayments = data.supplierPayments || [];
  feed('Q'); feed(supplierPayments.length);
  for (let i = 0; i < supplierPayments.length; i++) {
    const sp = supplierPayments[i];
    feed(sp.id); feed(sp.date); feed(sp.amount); feed(sp.scId);
  }
  const extraExpenses = data.extraExpenses || [];
  feed('E'); feed(extraExpenses.length);
  for (let i = 0; i < extraExpenses.length; i++) {
    const e = extraExpenses[i];
    feed(e.id); feed(e.date); feed(e.amount);
  }
  const cashWithdrawals = data.cashWithdrawals || [];
  feed('W'); feed(cashWithdrawals.length);
  for (let i = 0; i < cashWithdrawals.length; i++) {
    const w = cashWithdrawals[i];
    feed(w.id); feed(w.date); feed(w.amount);
  }
  return (h1 >>> 0).toString(16) + ':' + (h2 >>> 0).toString(16);
}

KoshCalc.computeFinancialSnapshot = function(periodType, periodDate) {
  // Resolve the date exactly as the impl does (periodDate || today) so a cached
  // entry can never survive a midnight rollover and serve a stale "today".
  const key = (window.__dataRevision || 0) + '|' + (periodType || '') + '|' + (periodDate || todayStr());
  const cached = __financialSnapshotCache.get(key);
  if (cached) return cached;
  const result = KoshCalc._computeFinancialSnapshotUncached(periodType, periodDate);
  __financialSnapshotCache.set(key, result);
  if (__financialSnapshotCache.size > 200) {
    __financialSnapshotCache.delete(__financialSnapshotCache.keys().next().value);
  }
  return result;
};

// Backward-compatible global shim — existing callers stay untouched.
function computeFinancialSnapshot(periodType, periodDate) {
  return KoshCalc.computeFinancialSnapshot(periodType, periodDate);
}

KoshCalc.buildFinancialView = function(periodType, periodDate, opts = {}) {
  const includeBusiness = opts.includeBusiness !== false;
  const viewCacheKey = [periodType || 'daily', periodDate || todayStr(), includeBusiness ? 'business' : 'lean', window.__dataRevision || 0].join('|');
  const cachedView = __financialViewCache.get(viewCacheKey);
  if(cachedView) return cachedView;
  const snap = computeFinancialSnapshot(periodType, periodDate);
  const periodStartDate = getPeriodStartDate(periodType, periodDate);
  const periodEndDate = typeof getPeriodEndDate === 'function' ? getPeriodEndDate(periodType, periodDate) : (periodDate || todayStr());
  const openingCash = getOpeningCashForDate(periodStartDate);
  // Dashboard "Purchased (Cash)" should show period (daily/weekly/monthly/yearly) supplier due, not all-time due.
  const supplierDueOpen = round2(Number(snap.periodSupplierDue) || 0);
  const cashIn = round2(snap.saleCashIn + snap.periodPaymentsReceived + snap.purchaseReturnCashIn + (Number(snap.capitalCashIn) || 0));
  const cashOut = round2(snap.purchaseCashPaid + (Number(snap.purchaseExtraCostCashOut) || 0) + snap.saleReturnCashOut + snap.supplierDuePaidCashOut + (Number(snap.capitalCashOut) || 0) + snap.extraExpensesTotal + (Number(snap.cashWithdrawalsTotal) || 0) + (Number(snap.loanPaymentCashOut) || 0));
  const totalInWithOpening = round2(openingCash + cashIn);

  // Reconciled closing cash: always derived from selected date's daily close,
  // so daily and monthly agree on the same end date actual cash.
  const endDayOpening = getOpeningCashForDate(periodEndDate);
  const endDaySnap = computeFinancialSnapshot('daily', periodEndDate);
  const cashInHand = round2(endDayOpening + (Number(endDaySnap.netCashDelta) || 0));

  const netCashChange = round2(cashInHand - openingCash);
  const purchaseCashNow = round2(snap.purchaseCashPaid + (Number(snap.purchaseExtraCostCashOut) || 0) + snap.supplierDuePaidCashOut - round2(snap.purchaseReturnCashIn));
  // For report consistency, stock must be valued "as of" selected period end date.
  const stockValue = includeBusiness ? round2(getTotalInventoryValueAsOf(periodEndDate)) : 0;
  // What customers owe for goods, what the shop owes suppliers for goods, and
  // what it owes lenders - three separate figures, each counted on the side
  // that raised the bill, which is what every other screen shows.
  const customerDueAll = round2(snap.customerDueAll || 0);
  const supplierDueAll = round2(snap.supplierDueAll || 0);
  const loanDueAll = round2(snap.loanDueAll || 0);
  // The unusual way round: a credit note the shop owes a customer, or a
  // supplier who owes the shop. Rare, and never dropped from worth.
  const owedToCustomers = round2(snap.owedToCustomers || 0);
  const owedBySuppliers = round2(snap.owedBySuppliers || 0);
  const payableDueAll = round2(snap.payableDueAll || 0);
  const receivableDueAll = round2(snap.receivableDueAll || 0);
  // Every open bill, whichever direction it runs. Unchanged to the paisa by the
  // move away from netting: netting only decided which COLUMN a person landed
  // in, and worth is a difference of the two columns.
  const netBusinessWorth = round2(cashInHand + stockValue + receivableDueAll - payableDueAll);
  const view = {
    snap,
    openingCash,
    supplierDueOpen,
    loanDueOpen: round2(snap.periodLoanDue || 0),
    cashIn,
    cashOut,
    totalInWithOpening,
    cashInHand,
    netCashChange,
    purchaseCashNow,
    stockValue,
    customerDueAll,
    supplierDueAll,
    loanDueAll,
    payableDueAll,
    receivableDueAll,
    owedToCustomers,
    owedBySuppliers,
    netBusinessWorth
  };
  __financialViewCache.set(viewCacheKey, view);
  if(__financialViewCache.size > 80) {
    __financialViewCache.delete(__financialViewCache.keys().next().value);
  }
  return view;
};

// Backward-compatible global shim — existing callers stay untouched.
function buildFinancialView(periodType, periodDate, opts = {}) {
  return KoshCalc.buildFinancialView(periodType, periodDate, opts);
}

KoshCalc.buildFinancialUiMetrics = function(view) {
  const snap = view.snap;
  const grossRevenue = round2(snap.grossSalesRevenue || 0);
  const billDiscount = round2(snap.saleBillDiscount || 0);
  const returnRevenue = round2(snap.saleReturnRevenue || 0);
  const netRevenue = round2(snap.netRevenue || 0);
  const profit = round2(snap.profit || 0);
  const marginPct = netRevenue > 0 ? round2((profit / netRevenue) * 100) : 0;
  const purchaseCashOut = round2(snap.purchaseCashOut || 0);
  const supplierDueOpen = round2(view.supplierDueOpen || 0);

  return {
    sales: {
      grossRevenue,
      billDiscount,
      returnRevenue,
      netRevenue,
      profit,
      marginPct,
      adjustmentLoss: round2(snap.adjustmentLossTotal || 0),
      cashSales: round2(snap.cashSales || 0),
      saleCashIn: round2(snap.saleCashIn || 0),
      saleReturnCashOut: round2(snap.saleReturnCashOut || 0),
      creditDueInPeriod: round2(snap.periodCreditDue || 0)
    },
    purchase: {
      netPurchaseValue: round2(snap.netPurchaseValue || 0),
      netPurchaseQty: round2(snap.netPurchaseQty || 0),
      cashPaidAtBuy: round2(snap.purchaseCashPaid || 0),
      extraCostCashOut: round2(snap.purchaseExtraCostCashOut || 0),
      supplierDuePaidCashOut: round2(snap.supplierDuePaidCashOut || 0),
      purchaseReturnCashIn: round2(snap.purchaseReturnCashIn || 0),
      cashOutNow: purchaseCashOut,
      outstandingSupplierDueNow: round2(snap.periodSupplierDue || 0),
      netSpendNow: round2(snap.purchaseNetSpendNow || 0)
    },
    cash: {
      openingCash: round2(view.openingCash || 0),
      cashIn: round2(view.cashIn || 0),
      cashOut: round2(view.cashOut || 0),
      totalInWithOpening: round2(view.totalInWithOpening || 0),
      closingCash: round2(view.cashInHand || 0),
      netCashChange: round2(view.netCashChange || 0),
      totalIncomeBreakdown: round2(snap.totalIncomeBreakdown || 0),
      totalCostBreakdown: round2(snap.totalCostBreakdown || 0),
      periodPaymentsReceived: round2(snap.periodPaymentsReceived || 0),
      purchaseReturnCashIn: round2(snap.purchaseReturnCashIn || 0),
      capitalCashIn: round2(snap.capitalCashIn || 0),
      investmentCashIn: round2(snap.investmentCashIn || snap.capitalCashIn || 0),
      loanCashIn: round2(snap.loanCashIn || 0),
      capitalCashOut: round2(snap.capitalCashOut || 0),
      extraExpensesTotal: round2(snap.extraExpensesTotal || 0),
      extraExpensesList: snap.extraExpensesList || [],
      cashWithdrawalsTotal: round2(snap.cashWithdrawalsTotal || 0),
      cashWithdrawalsList: snap.cashWithdrawalsList || [],
      // Repaying a loan is cash leaving the drawer, and netCashDelta/cashOut
      // have always subtracted it - but it was never passed out here, so the
      // dashboard and the report read `undefined || 0` and hid their own
      // "Loan Payment" rows. The total was right and the breakdown under it did
      // not add up to it, which is the worst way for a figure to be wrong.
      loanPaymentCashOut: round2(snap.loanPaymentCashOut || 0),
      loanPaymentsList: snap.loanPaymentsList || []
    },
    business: {
      stockValue: round2(view.stockValue || 0),
      customerDueAll: round2(view.customerDueAll || 0),
      // Goods delivered and cash borrowed, kept apart. payableDueAll is the two
      // added back together, for anything that wants the single old figure.
      supplierDueAll: round2(view.supplierDueAll || 0),
      loanDueAll: round2(view.loanDueAll || 0),
      payableDueAll: round2(view.payableDueAll || 0),
      receivableDueAll: round2(view.receivableDueAll || 0),
      // The unusual way round, kept so nothing falls out of business worth.
      owedToCustomers: round2(view.owedToCustomers || 0),
      owedBySuppliers: round2(view.owedBySuppliers || 0),
      netBusinessWorth: round2(view.netBusinessWorth || 0)
    },
    dashboard: {
      purchaseCashOut,
      supplierDueOpen,
      loanDueOpen: round2(view.loanDueOpen || 0)
    }
  };
};

// Backward-compatible global shim — existing callers stay untouched.
function buildFinancialUiMetrics(view) {
  return KoshCalc.buildFinancialUiMetrics(view);
}

function buildCentralOperationalMetrics(periodType, periodDate, view, metrics) {
  const snap = view.snap;
  const inPeriod = buildPeriodMatcher(periodType, periodDate);
  // A removed product is not stock. Deleting a product deactivates it rather
  // than dropping the row, so an old bill can still print the name it was sold
  // under - but the dashboard was then raising an "out of stock" alert for
  // every product the shopkeeper had deliberately removed, and those products
  // appear on no screen where the alert could be acted on.
  const stockedProducts = (data.products || []).filter(p => p && p.isActive !== false);
  const lowStockCount = stockedProducts.filter(p => { const s = getStock(p.id); return s > 0 && s < 5; }).length;
  const outStockCount = stockedProducts.filter(p => getStock(p.id) <= 0).length;
  const allPeriodReturns = [
    ...(snap.saleReturnsRaw || []),
    ...(snap.purchaseReturnsRaw || [])
  ].filter(t => getProd(t.productId));
  const dashboardAggregates = buildDashboardAggregates({
    // Aggregators and bill grouping subtract returns themselves. Supplying
    // already-netted rows subtracts the same return a second time.
    sales: snap.salesRaw.filter(t => getProd(t.productId)),
    buys: snap.purchasesRaw.filter(t => getProd(t.productId)),
    allReturns: allPeriodReturns
  });
  const openCredits = data.credits.filter(c => getCreditDue(c) > 0.001);
  const totalOpenCustomerDue = round2(openCredits.reduce((s, c) => s + getCreditDue(c), 0));
  return {
    lowStockCount,
    outStockCount,
    dashboardAggregates,
    openCredits,
    totalOpenCustomerDue
  };
}

KoshCalc.getCentralCalculationBundle = function(periodType, periodDate, opts = {}) {
  const safeType = periodType || 'daily';
  const safeDate = periodDate || todayStr();
  const saleTxQ = String(opts.saleTxQ || '').toLowerCase().trim();
  const purchTxQ = String(opts.purchTxQ || '').toLowerCase().trim();
  const includeBusiness = opts.includeBusiness !== false;
  const includeOps = opts.includeOps !== false;
  // The last part flips when the server's per-product answer for this period
  // arrives. Without it the cached bundle would keep serving the figures worked
  // out before the answer came, and the re-render would change nothing.
  const serverProdReady = !!(window.KoshTotals
    && typeof KoshTotals.productSalesLoaded === 'function'
    && KoshTotals.productSalesLoaded(safeType, safeDate));
  const cacheKey = [safeType, safeDate, saleTxQ, purchTxQ, includeBusiness ? 'business' : 'lean', includeOps ? 'ops' : 'noops', window.__dataRevision || 0, serverProdReady ? 'srv' : 'local'].join('|');
  const cached = __centralBundleCache.get(cacheKey);
  if(cached) return cached;
  const view = KoshCalc.buildFinancialView(safeType, safeDate, { includeBusiness });
  const snap = view.snap;
  const metrics = buildFinancialUiMetrics(view);
  const creditMetrics = buildCreditMetrics(safeType, safeDate);
  const ops = includeOps ? buildCentralOperationalMetrics(safeType, safeDate, view, metrics) : null;
  // Use the same pre-filtered arrays from the snapshot — single source of truth.
  const saleTxns = (snap.salesRaw || []).filter(t => (Number(t.qty) || 0) > 0.0001);
  const saleRetTxns = snap.saleReturnsRaw || [];
  const purchaseTxns = (snap.purchasesRaw || []).filter(t => (Number(t.qty) || 0) > 0.0001);
  const purchaseRetTxns = snap.purchaseReturnsRaw || [];
  const saleReportAgg = buildSaleReportAggregates({
    txns: saleTxns, retTxnsAll: saleRetTxns, saleTxQ,
    // Null until the answer for this period arrives; the report re-renders when
    // it does. See modules/reports.js.
    serverProductSales: (window.KoshTotals && typeof KoshTotals.productSalesFor === 'function')
      ? KoshTotals.productSalesFor(safeType, safeDate,
          () => { if(typeof scheduleReportRender === 'function') scheduleReportRender(0); })
      : null
  });
  const purchaseReportAgg = buildPurchaseReportAggregates({ txns: purchaseTxns, purchRetTxnsAll: purchaseRetTxns, purchTxQ });
  const bundle = {
    periodType: safeType,
    periodDate: safeDate,
    view,
    snap: view.snap,
    metrics,
    creditMetrics,
    ops,
    report: {
      saleTxQ,
      purchTxQ,
      saleReportAgg,
      purchaseReportAgg
    }
  };
  __centralBundleCache.set(cacheKey, bundle);
  if(__centralBundleCache.size > 80) {
    __centralBundleCache.delete(__centralBundleCache.keys().next().value);
  }
  return bundle;
};

// Backward-compatible global shim — existing callers stay untouched.
function getCentralCalculationBundle(periodType, periodDate, opts = {}) {
  return KoshCalc.getCentralCalculationBundle(periodType, periodDate, opts);
}

function buildDashboardAggregates({ sales, buys, allReturns }) {
  const byCategory = {};
  const discountShares = allocateBillDiscounts(sales);
  sales.forEach(t => {
    const p = getProd(t.productId);
    const cat = p?.category || 'Uncategorized';
    if(!byCategory[cat]) byCategory[cat] = { qty: 0, revenue: 0, cost: 0 };
    byCategory[cat].qty += t.qty;
    byCategory[cat].revenue += round2((Number(t.total) || 0) - (discountShares.get(t) || 0));
    byCategory[cat].cost += saleCostTotal(t);
  });
  allReturns
    .filter(t => (t.returnType === 'sale-return' || !t.returnType))
    .forEach(t => {
      const p = getProd(t.productId);
      const cat = p?.category || 'Uncategorized';
      if(!byCategory[cat]) byCategory[cat] = { qty: 0, revenue: 0, cost: 0 };
      byCategory[cat].qty -= (Number(t.qty) || 0);
      byCategory[cat].revenue -= (Number(t.total) || 0);
      byCategory[cat].cost -= returnCostTotal(t);
    });
  return {
    byCategoryEntries: Object.entries(byCategory).sort((a, b) => b[1].revenue - a[1].revenue),
    groupedTodaySales: groupTxnsByBill([...sales].reverse(), 'sale'),
    groupedTodayBuys: groupTxnsByBill([...buys].reverse(), 'purchase'),
    todayReturns: [...allReturns].reverse(),
    openCredits: data.credits.filter(c => getCreditDue(c) > 0.001)
  };
}

// Allocate every discount cent once, in the same original line order used by
// PostgreSQL returns. Integer arithmetic keeps the parts equal to the bill.
function allocateBillDiscounts(txns) {
  const groups = new Map(), shares = new Map();
  for(const t of txns) {
    const key = String(t.billId || t.id || '');
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const cents = n => BigInt(Math.round((Number(n) || 0) * 100));
  for(const lines of groups.values()) {
    lines.sort((a,b) => (Number(a.docLineNo) || 0) - (Number(b.docLineNo) || 0));
    const total = lines.reduce((s,t) => s + cents(t.total), 0n);
    const discount = cents(lines[0]?.docBillDiscount);
    let cumulative = 0n, previous = 0n;
    for(const t of lines) {
      cumulative += cents(t.total);
      const allocated = total > 0n && discount > 0n
        ? (2n * discount * cumulative + total) / (2n * total) : 0n;
      shares.set(t, Number(allocated - previous) / 100);
      previous = allocated;
    }
  }
  return shares;
}

function buildSaleReportAggregates({ txns, retTxnsAll, saleTxQ, serverProductSales = null }) {
  const retTxns = retTxnsAll; // include linked returns — same scope as computeFinancialSnapshot

  // A DISCOUNT ON THE WHOLE BILL BELONGS TO THE PRODUCTS ON THAT BILL.
  //
  // Without this the breakdown adds up to more than the revenue printed above
  // it, and every product on a discounted bill looks more profitable than it
  // was. Each line takes the share of the discount its own total earned.
  //
  // 42_product_sales.sql splits it by the same formula and rounds each share
  // the same way, so the server's map and this one agree line for line.
  const shares = allocateBillDiscounts(txns);
  const discountShare = t => shares.get(t) || 0;

  const byProd = {};
  txns.forEach(t => {
    if(!byProd[t.productId]) byProd[t.productId] = { qty: 0, revenue: 0, cost: 0 };
    byProd[t.productId].qty += t.qty;
    byProd[t.productId].revenue += round2((Number(t.total) || 0) - discountShare(t));
    byProd[t.productId].cost += saleCostTotal(t);
  });
  retTxns.forEach(t => {
    if(!byProd[t.productId]) byProd[t.productId] = { qty: 0, revenue: 0, cost: 0 };
    byProd[t.productId].qty -= t.qty;
    byProd[t.productId].revenue -= t.total;
    byProd[t.productId].cost -= returnCostTotal(t);
  });
  // The database's answer replaces this one when it has arrived. Only the three
  // figures are taken - the sorting, the categories, the badges and the fast /
  // slow split below are all derived from them, here, where the screen is.
  if(serverProductSales instanceof Map) {
    for(const key of Object.keys(byProd)) delete byProd[key];
    for(const [pid, d] of serverProductSales) {
      byProd[pid] = { qty: Number(d.qty) || 0, revenue: Number(d.revenue) || 0, cost: Number(d.cost) || 0 };
    }
  }

  const sorted = Object.entries(byProd).sort((a, b) => b[1].revenue - a[1].revenue);
  const maxRev = sorted.length ? sorted[0][1].revenue : 1;
  const byCategory = {};
  sorted.forEach(([pid, d]) => {
    const p = getProd(pid);
    const cat = p?.category || 'Uncategorized';
    if(!byCategory[cat]) byCategory[cat] = { qty: 0, revenue: 0, cost: 0 };
    byCategory[cat].qty += d.qty;
    byCategory[cat].revenue += d.revenue;
    byCategory[cat].cost += d.cost;
  });
  const profitAnalysis = sorted.map(([pid, d]) => {
    const p = getProd(pid);
    const profit = d.revenue - d.cost;
    const margin = d.revenue > 0 ? (profit / d.revenue * 100).toFixed(1) : 0;
    const status = profit < 0 ? 'loss' : profit < (d.revenue * 0.1) ? 'low' : 'high';
    const badge = profit < 0 ? '❌ Loss' : profit < (d.revenue * 0.1) ? '🐢 Low Profit' : '🚀 Fast Moving';
    return { pid, name: p?.name || pid, qty: d.qty, revenue: d.revenue, cost: d.cost, profit, margin, status, badge };
  }).sort((a, b) => b.profit - a.profit);
  const allProductQty = sorted.map(([pid, d]) => {
    const p = getProd(pid);
    return { pid, name: p?.name || pid, qty: d.qty, revenue: d.revenue, profit: d.revenue - d.cost };
  }).sort((a, b) => b.qty - a.qty);
  const avgQty = allProductQty.length > 0 ? allProductQty.reduce((s, p) => s + p.qty, 0) / allProductQty.length : 0;
  const allTxns = [...txns, ...retTxnsAll].sort((a, b) => new Date(b.date) - new Date(a.date));
  const filteredSaleTxns = saleTxQ
    ? allTxns.filter(t => {
        const p = getProd(t.productId);
        return (p?.name || '').toLowerCase().includes(saleTxQ) ||
               (p?.category || '').toLowerCase().includes(saleTxQ) ||
               (t.customer || '').toLowerCase().includes(saleTxQ) ||
               billNumberMatchesQuery(t, saleTxQ);
      })
    : allTxns;
  const filteredSaleReturnTxns = filteredSaleTxns.filter(t => t.type === 'return' && (t.returnType === 'sale-return' || !t.returnType));
  const filteredSaleOnlyTxns = filteredSaleTxns.filter(t => t.type === 'sale');
  return {
    txCount: txns.length,
    returnCount: retTxnsAll.length,
    retTxns,
    sorted,
    maxRev,
    byCategoryEntries: Object.entries(byCategory).sort((a, b) => b[1].revenue - a[1].revenue),
    profitAnalysis,
    fastSellingProds: allProductQty.filter(p => p.qty >= avgQty),
    slowSellingProds: allProductQty.filter(p => p.qty < avgQty).reverse(),
    groupedSaleTxns: groupTxnsByBill(filteredSaleOnlyTxns, 'sale'),
    groupedSaleReturnTxns: groupReturnTxns(filteredSaleReturnTxns)
  };
}

function buildPurchaseReportAggregates({ txns, purchRetTxnsAll, purchTxQ }) {
  const purchRetTxns = purchRetTxnsAll;
  const shares = allocateBillDiscounts(txns);
  const netOf = t => round2((Number(t.total) || 0) - (shares.get(t) || 0));
  // Distributor discount: gross = company/list amount (falls back to net for rows
  // with no list price); spend = net amount actually paid. discount = gross − net.
  const grossOf = t => (Number(t.grossAmount) || Number(t.total) || 0);
  const byProd = {};
  txns.forEach(t => {
    if(!byProd[t.productId]) byProd[t.productId] = { qty: 0, spend: 0, gross: 0 };
    byProd[t.productId].qty += t.qty;
    byProd[t.productId].spend += netOf(t);
    byProd[t.productId].gross += grossOf(t);
  });
  purchRetTxns.forEach(t => {
    if(!byProd[t.productId]) byProd[t.productId] = { qty: 0, spend: 0, gross: 0 };
    byProd[t.productId].qty -= t.qty;
    byProd[t.productId].spend -= t.total;
    byProd[t.productId].gross -= grossOf(t);
  });
  const grossPurchaseTotal = round2(
    txns.reduce((s, t) => s + grossOf(t), 0) - purchRetTxns.reduce((s, t) => s + grossOf(t), 0)
  );
  const netPurchaseTotal = round2(
    txns.reduce((s, t) => s + netOf(t), 0) - purchRetTxns.reduce((s, t) => s + (Number(t.total) || 0), 0)
  );
  const purchaseDiscountTotal = round2(grossPurchaseTotal - netPurchaseTotal);
  const sorted = Object.entries(byProd).sort((a, b) => b[1].spend - a[1].spend);
  const maxSpend = sorted.length ? sorted[0][1].spend : 1;
  const byCategory = {};
  sorted.forEach(([pid, d]) => {
    const p = getProd(pid);
    const cat = p?.category || 'Uncategorized';
    if(!byCategory[cat]) byCategory[cat] = { qty: 0, spend: 0 };
    byCategory[cat].qty += d.qty;
    byCategory[cat].spend += d.spend;
  });
  const bySupplier = {};
  txns.forEach(t => {
    const sup = t.supplier || '(No Supplier)';
    if(!bySupplier[sup]) bySupplier[sup] = { count: 0, spend: 0 };
    bySupplier[sup].count++;
    bySupplier[sup].spend += netOf(t);
  });
  purchRetTxns.forEach(t => {
    const sup = t.supplier || '(No Supplier)';
    if(!bySupplier[sup]) bySupplier[sup] = { count: 0, spend: 0 };
    bySupplier[sup].spend -= Number(t.total) || 0;
  });
  const allPurchTxns = [...txns, ...purchRetTxnsAll].sort((a, b) => new Date(b.date) - new Date(a.date));
  const filteredPurchTxns = purchTxQ
    ? allPurchTxns.filter(t => {
        const p = getProd(t.productId);
        const isPurchaseReturn = t.type === 'return' && t.returnType === 'purchase-return';
        return (p?.name || '').toLowerCase().includes(purchTxQ) ||
               (p?.category || '').toLowerCase().includes(purchTxQ) ||
               (t.supplier || '').toLowerCase().includes(purchTxQ) ||
               billNumberMatchesQuery(t, purchTxQ) ||
               (isPurchaseReturn && 'purchase return'.includes(purchTxQ));
      })
    : allPurchTxns;
  const filteredPurchaseReturnTxns = filteredPurchTxns.filter(t => t.type === 'return' && t.returnType === 'purchase-return');
  const filteredPurchaseOnlyTxns = filteredPurchTxns.filter(t => t.type === 'purchase');
  return {
    txCount: txns.length,
    returnCount: purchRetTxnsAll.length,
    uniqueSupplierCount: new Set(txns.map(t => t.supplier).filter(Boolean)).size,
    grossPurchaseTotal,
    netPurchaseTotal,
    purchaseDiscountTotal,
    purchRetTxnsAll,
    sorted,
    maxSpend,
    byCategoryEntries: Object.entries(byCategory).sort((a, b) => b[1].spend - a[1].spend),
    bySupplierEntries: Object.entries(bySupplier).sort((a, b) => b[1].spend - a[1].spend),
    groupedPurchTxns: groupTxnsByBill(filteredPurchaseOnlyTxns, 'purchase'),
    groupedPurchaseReturnTxns: groupReturnTxns(filteredPurchaseReturnTxns)
  };
}

// ===== Register remaining pure calc helpers on KoshCalc (Phase 1) =====
// Internal aggregate/credit helpers exposed as the canonical calc API.
// (computeFinancialSnapshot / buildFinancialView / buildFinancialUiMetrics /
// getCentralCalculationBundle route through KoshCalc via shims.)
Object.assign(KoshCalc, {
  buildCentralOperationalMetrics,
  buildDashboardAggregates,
  buildSaleReportAggregates,
  buildPurchaseReportAggregates,
  buildCreditMetrics
});
