// modules/statement.js — the whole period on one sheet of paper.
//
// WHY
// Everything in this app is on a phone, and a phone is not a record. A shop
// that has just moved its books online needs the same thing it always had: a
// page it can file, initial, and hand to whoever asks. The report screen holds
// every figure already; this arranges them for A4 and prints them.
//
// "Print" is also "Save as PDF" in every browser's print dialog, so this is the
// PDF feature too - without shipping a PDF library to a phone on a slow
// connection.
//
// WHERE THE FIGURES COME FROM
// The same call the report screen makes, for the same period the shopkeeper is
// looking at, and the server's answers where they have arrived. So the sheet
// cannot say something the screen does not - if the two ever disagreed, the bug
// would be here, and there is nothing here for a bug to live in: no arithmetic,
// only layout.

function buildStatementHtml(periodType, periodDate) {
  const type = periodType || 'daily';
  const date = periodDate || todayStr();
  const from = getPeriodStartDate(type, date);
  const to   = getPeriodEndDate(type, date);

  const bundle  = getCentralCalculationBundle(type, date, { includeOps: true });
  const metrics = bundle.metrics || {};
  const cash    = metrics.cash || {};
  const sales   = metrics.sales || {};
  const purch   = metrics.purchase || {};
  const biz     = metrics.business || {};
  const credit  = bundle.creditMetrics || {};

  // The database's answers when they are here, this device's when they are not.
  const srvCash = window.KoshTotals ? KoshTotals.rowFor(type, date) : null;
  const srvEarn = window.KoshTotals ? KoshTotals.profitFor(type, date) : null;
  const srvPos  = window.KoshTotals ? KoshTotals.snapshotFor(type, date) : null;
  const pick = (row, key, fallback) => {
    const v = row && row[key];
    return (v === undefined || v === null) ? round2(Number(fallback) || 0) : round2(Number(v) || 0);
  };
  const fromServer = !!(srvCash || srvEarn || srvPos);

  const periodLabel = type === 'custom'
    ? `${displayDateOnly(from)} — ${displayDateOnly(to)}`
    : (type === 'daily'   ? displayDateOnly(to)
    :  type === 'weekly'  ? `Week of ${displayDateOnly(from)} — ${displayDateOnly(to)}`
    :  type === 'monthly' ? `${displayDateOnly(from)} — ${displayDateOnly(to)}`
    :  `Year to date: ${displayDateOnly(from)} — ${displayDateOnly(to)}`);

  // ---- cash ----
  const openingCash   = pick(srvCash, 'opening_cash',        cash.openingCash);
  const saleCashIn    = pick(srvCash, 'sale_cash_in',        sales.saleCashIn);
  const paymentsIn    = pick(srvCash, 'customer_payment_in', cash.periodPaymentsReceived);
  const purchRetIn    = pick(srvCash, 'purchase_return_in',  cash.purchaseReturnCashIn);
  const investIn      = pick(srvCash, 'investment_in',       cash.investmentCashIn);
  const loanIn        = pick(srvCash, 'loan_in',             cash.loanCashIn);
  const totalIn       = pick(srvCash, 'total_in',            cash.cashIn);
  const purchOut      = pick(srvCash, 'purchase_goods_out',  purch.cashPaidAtBuy);
  const purchExtraOut = pick(srvCash, 'purchase_extra_out',  purch.extraCostCashOut);
  const saleRetOut    = pick(srvCash, 'sale_return_out',     sales.saleReturnCashOut);
  const suppPayOut    = pick(srvCash, 'supplier_payment_out', purch.supplierDuePaidCashOut);
  const loanPayOut    = pick(srvCash, 'loan_payment_out',    cash.loanPaymentCashOut);
  const expenseOut    = pick(srvCash, 'expense_out',         cash.extraExpensesTotal);
  const withdrawOut   = pick(srvCash, 'withdrawal_out',      cash.cashWithdrawalsTotal);
  const capitalOut    = pick(srvCash, 'capital_out',         cash.capitalCashOut);
  const totalOut      = pick(srvCash, 'total_out',           cash.cashOut);
  const closingCash   = pick(srvCash, 'cash_in_hand',        cash.closingCash);

  // ---- trading ----
  const grossRev   = pick(srvEarn, 'gross_revenue',       sales.grossRevenue);
  const billDisc   = pick(srvEarn, 'bill_discount',       sales.billDiscount);
  const saleRet    = pick(srvEarn, 'sale_return_revenue', sales.returnRevenue);
  const netRev     = pick(srvEarn, 'net_revenue',         sales.netRevenue);
  // buildFinancialUiMetrics does not carry the cost out to metrics.sales - the
  // screens show profit, not what it was made from - so the snapshot is where
  // the local fallback comes from.
  const netCost    = pick(srvEarn, 'net_cost',            (bundle.snap || {}).netCost);
  const adjLoss    = pick(srvEarn, 'adjustment_loss',     sales.adjustmentLoss);
  const grossProfit= pick(srvEarn, 'profit',              sales.profit);
  const netProfit  = round2(grossProfit - expenseOut);

  // ---- position at the end of the period ----
  const stockValue = pick(srvPos, 'stock_value',         biz.stockValue);
  const custDue    = pick(srvPos, 'customer_receivable', biz.customerDueAll);
  const suppDue    = pick(srvPos, 'supplier_payable',    biz.supplierDueAll);
  const loanDue    = pick(srvPos, 'loan_payable',        biz.loanDueAll);
  const worth      = pick(srvPos, 'business_worth',      biz.netBusinessWorth);

  const money = (v) => Number(v || 0).toLocaleString('en-IN',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => escapeHtml(String(s == null ? '' : s));

  // A row only appears when it has something to say. A statement full of zeros
  // is harder to read than a short one, and the totals still prove nothing was
  // left out.
  const line = (label, value, opts = {}) => {
    if (!opts.always && !(Math.abs(Number(value) || 0) > 0.004)) return '';
    return `<tr${opts.strong ? ' style="font-weight:700"' : ''}>
      <td style="padding:3px 6px;border:1px solid #bbb">${esc(label)}</td>
      <td style="padding:3px 6px;border:1px solid #bbb;text-align:right;font-variant-numeric:tabular-nums">${
        opts.sign === '-' ? '−' : opts.sign === '+' ? '+' : ''}${money(value)}</td>
    </tr>`;
  };
  const block = (title, rows) => {
    const body = rows.filter(Boolean).join('');
    if (!body) return '';
    return `<table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:5mm">
      <thead><tr><th colspan="2" style="text-align:left;padding:4px 6px;border:1px solid #111;background:#eee;font-size:11.5px">${esc(title)}</th></tr></thead>
      <tbody>${body}</tbody></table>`;
  };

  // ---- who still owes, and who is still owed ----
  const dueRows = (list, dueOf, nameOf) => (list || [])
    .map((c) => ({ name: nameOf(c), due: round2(dueOf(c)) }))
    .filter((r) => r.due > 0.004)
    .reduce((acc, r) => {
      const hit = acc.find((x) => x.name === r.name);
      if (hit) hit.due = round2(hit.due + r.due); else acc.push(r);
      return acc;
    }, [])
    .sort((a, b) => b.due - a.due);
  const custRows = dueRows(data.credits, (c) => getCreditDue(c),
    (c) => c.customerName || 'Walk-in');
  const suppRows = dueRows((data.supplierCredits || []).filter((s) => !s || !s.isLoan),
    (s) => getSupplierDue(s), (s) => s.supplierName || 'Unknown');
  const partyTable = (title, rows, total) => {
    if (!rows.length) return '';
    return `<table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:5mm">
      <thead><tr><th colspan="2" style="text-align:left;padding:4px 6px;border:1px solid #111;background:#eee;font-size:11.5px">${esc(title)}</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td style="padding:3px 6px;border:1px solid #bbb">${esc(r.name)}</td>
        <td style="padding:3px 6px;border:1px solid #bbb;text-align:right;font-variant-numeric:tabular-nums">${money(r.due)}</td>
      </tr>`).join('')}
      <tr style="font-weight:700"><td style="padding:3px 6px;border:1px solid #bbb">Total</td>
        <td style="padding:3px 6px;border:1px solid #bbb;text-align:right;font-variant-numeric:tabular-nums">${money(total)}</td></tr>
      </tbody></table>`;
  };

  const logoSrc = new URL('./icons/icon_192.png', window.location.href).href;
  const printedAt = formatInvoiceDateTime(new Date());

  return `<div id="printStatementRoot" style="font-family:Arial,Helvetica,sans-serif;color:#000;background:#fff;width:190mm;margin:0 auto;box-sizing:border-box;padding:14mm 12mm">
    <div style="display:grid;grid-template-columns:22mm 1fr;gap:5mm;align-items:center;border-bottom:2px solid #111;padding-bottom:4mm;margin-bottom:5mm">
      <img src="${logoSrc}" alt="" style="width:20mm;height:20mm;object-fit:contain">
      <div>
        <div style="font-size:19px;font-weight:700">${esc(getShopName())}</div>
        <div style="font-size:11px">${esc(getShopAddress() || '')}${getShopMobile() ? ' · ' + esc(getShopMobile()) : ''}</div>
        <div style="font-size:14px;font-weight:700;margin-top:2mm">Business Statement</div>
        <div style="font-size:11.5px">${esc(periodLabel)}</div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6mm">
      <div>
        ${block('CASH IN', [
          line('Opening cash', openingCash, { always: true }),
          line('Sales (cash)', saleCashIn, { sign: '+' }),
          line('Customer payments', paymentsIn, { sign: '+' }),
          line('Purchase returns', purchRetIn, { sign: '+' }),
          line('Investment', investIn, { sign: '+' }),
          line('Loan received', loanIn, { sign: '+' }),
          line('Total in', totalIn, { strong: true, always: true })
        ])}
        ${block('CASH OUT', [
          line('Purchases (cash)', purchOut, { sign: '-' }),
          line('Carrying / labour', purchExtraOut, { sign: '-' }),
          line('Sale refunds', saleRetOut, { sign: '-' }),
          line('Supplier payments', suppPayOut, { sign: '-' }),
          line('Loan repaid', loanPayOut, { sign: '-' }),
          line('Expenses', expenseOut, { sign: '-' }),
          line('Owner withdrawal', withdrawOut, { sign: '-' }),
          line('Capital withdrawn', capitalOut, { sign: '-' }),
          line('Total out', totalOut, { strong: true, always: true }),
          line('CLOSING CASH', closingCash, { strong: true, always: true })
        ])}
      </div>
      <div>
        ${block('TRADING', [
          line('Gross sales', grossRev, { always: true }),
          line('Bill discount', billDisc, { sign: '-' }),
          line('Sale returns', saleRet, { sign: '-' }),
          line('Net sales', netRev, { strong: true, always: true }),
          line('Cost of goods sold', netCost, { sign: '-', always: true }),
          line('Stock adjustment loss', adjLoss, { sign: '-' }),
          line('Gross profit', grossProfit, { strong: true, always: true }),
          line('Expenses', expenseOut, { sign: '-' }),
          line('NET PROFIT', netProfit, { strong: true, always: true })
        ])}
        ${block(`POSITION AS OF ${displayDateOnly(to)}`, [
          line('Cash in hand', closingCash, { always: true }),
          line('Stock value', stockValue, { sign: '+', always: true }),
          line('Customers owe you', custDue, { sign: '+', always: true }),
          line('You owe suppliers', suppDue, { sign: '-', always: true }),
          line('Loan outstanding', loanDue, { sign: '-' }),
          line('BUSINESS WORTH', worth, { strong: true, always: true })
        ])}
      </div>
    </div>

    ${partyTable('CUSTOMERS WHO STILL OWE', custRows.slice(0, 30), custDue)}
    ${partyTable('SUPPLIERS STILL TO BE PAID', suppRows.slice(0, 30), suppDue)}

    <div style="margin-top:8mm;display:grid;grid-template-columns:1fr 1fr;gap:20mm;font-size:11px">
      <div style="border-top:1px solid #111;padding-top:2mm;text-align:center">Checked by</div>
      <div style="border-top:1px solid #111;padding-top:2mm;text-align:center">Owner</div>
    </div>
    <div style="margin-top:5mm;font-size:9.5px;color:#555;text-align:center">
      Printed ${esc(printedAt)} · figures from ${fromServer ? 'the shop database' : 'this device'}
      · KoshAgar
    </div>
  </div>`;
}

// Opens the sheet in its own window and prints it. "Save as PDF" in that dialog
// is how it becomes a file; nothing here needs a PDF library.
function printStatement() {
  let html;
  try {
    const period = getReportPeriodSelection();
    html = buildStatementHtml(period.type, period.date);
  } catch (err) {
    console.error('Statement failed:', err);
    toast('Could not build the statement');
    return;
  }
  const w = window.open('', '_blank');
  if (!w) { toast('Your browser blocked the print window. Please allow pop-ups and try again.'); return; }
  w.document.write(`<html><head><title>Statement</title>
    <style>
      @page { size: A4 portrait; margin: 0; }
      html, body { margin: 0; padding: 0; background: #fff; }
      body { font-family: Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      table { page-break-inside: auto; }
      tr { page-break-inside: avoid; }
      thead { display: table-header-group; }
    </style>
  </head><body>${html}</body></html>`);
  w.document.close();

  // The logo is an <img> that has not been fetched yet in the new window, and
  // the print dialog captures the page as it stands. Same wait, and the same
  // cap, as printInvoice() - see the note there.
  const ready = Array.from(w.document.images).map((img) =>
    (img.complete && img.naturalWidth > 0)
      ? Promise.resolve()
      : new Promise((done) => {
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
        }));
  Promise.race([Promise.all(ready), new Promise((done) => setTimeout(done, 3000))])
    .then(() => { try { w.focus(); w.print(); } catch (_) { /* closed by hand */ } });
}
