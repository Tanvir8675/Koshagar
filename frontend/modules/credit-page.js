// modules/credit-page.js — Credit page rendering + credit/supplier-pay form toggles
// Phase 3 extraction. Classic script sharing index.html's global scope; loaded
// after the main script. Runtime-only (showPage('credit'), filter/mode buttons,
// entry-form toggles), so load order is safe. Depends on globals: buildCreditMetrics,
// getSupplierDue, getCreditDue, getCreditTotalPaid, getSupplierTotalPaid,
// normalizePhone, round2, fmt, todayStr, getEntryWorkingTotal, pgReset,
// groupSupplierCredits, groupCustomerCredits, getProd, dateToYMDLocal, displayDateTime, data,
// renderPaged, creditPartyMode, creditFilter (state vars in index.html), and the
// payment-modal openers in modules/payments.js (openPayModal, openSupplierPayModal,
// openPayModalByCustomerKey, openSupplierPayModalByKey, deleteCredit,
// deleteSupplierCredit, editPaymentEntry, deletePaymentEntry).

function creditSearchHaystack(parts) {
  return parts
    .filter(v => v !== undefined && v !== null && String(v).trim() !== '')
    .map(v => String(v).toLowerCase())
    .join(' ');
}

function creditProductSearchParts(items, fallbackProductId, fallbackQty, fallbackPrice) {
  const rows = Array.isArray(items) && items.length
    ? items
    : [{ productId: fallbackProductId, qty: fallbackQty, price: fallbackPrice }];
  return rows.flatMap(item => {
    const product = getProd(item.productId);
    return [
      product?.name,
      product?.code,
      product?.category,
      product?.unit,
      item.qty,
      item.price
    ];
  });
}

function creditRecordMatchesQuery(row, query, partyType) {
  const q = String(query || '').toLowerCase().trim();
  if(!q) return true;
  const qPhone = /^[+\d\s()-]+$/.test(q) ? normalizePhone(q) : '';
  const isSupplier = partyType === 'supplier';
  const name = isSupplier ? row.supplierName : row.customerName;
  const phone = isSupplier ? row.supplierPhone : row.customerPhone;
  const due = isSupplier ? getSupplierDue(row) : getCreditDue(row);
  const paid = isSupplier ? getSupplierTotalPaid(row) : getCreditTotalPaid(row);
  const productParts = creditProductSearchParts(row.products, row.productId, row.qty, row.price);
  const dateOnly = dateToYMDLocal(row.date);
  const haystack = creditSearchHaystack([
    name,
    phone,
    normalizePhone(phone || ''),
    row.billId,
    row.txId,
    row.id,
    dateOnly,
    typeof displayDateOnly === 'function' ? displayDateOnly(row.date) : '',
    typeof displayDateTime === 'function' ? displayDateTime(row.date) : '',
    row.total,
    paid,
    due,
    ...productParts
  ]);
  const invoiceMatch = billNumberMatchesQuery(row, q) || (data.transactions || []).some(t =>
    (String(t.id) === String(row.txId) || (row.billId && String(t.billId) === String(row.billId))) &&
    billNumberMatchesQuery(t, q));
  return invoiceMatch || haystack.includes(q) || (!!qPhone && haystack.includes(qPhone));
}

// THE LINE THAT EXPLAINS THE GAP.
//
// The rows add up to the bill BEFORE any discount given on the whole bill, and
// the Total beneath them is what the party was actually charged. With nothing
// in between, a 2 x 500 bill totalling 700 reads as an arithmetic error - the
// figure is right and the table looks wrong, which is the worst way to be
// right.
//
// Only shown when there is something to explain.
function billDiscountRow(rows, total) {
  const sub = round2(rows.reduce((s, r) => s + (Number(r.sub) || 0), 0));
  const discount = round2(sub - (Number(total) || 0));
  if (!(discount > 0.005)) return '';
  return `<tr style="border-top:1px dashed var(--border)">`
    + `<td colspan="3" style="text-align:right;padding:5px 4px;font-weight:600;color:var(--ink2)">Discount</td>`
    + `<td style="text-align:right;padding:5px 4px;font-weight:700;color:var(--red)">-${fmt(discount)}</td></tr>`;
}

// WHEN THE MONEY RUNS THE OTHER WAY, SAY SO.
//
// A tab called Customer normally lists people who owe the shop. A refund owed
// back to a customer sits in the same tab - correctly, it is the same person -
// but reading "Outstanding: 300" there would mean the opposite of the truth.
// So the reversed rows carry their own words, and the word "Outstanding" is
// kept for money coming in.
function creditGroupWords(group, side) {
  const reversed = !!(group && group.reversed);
  if (!reversed) {
    return {
      badge: side === 'supplier' ? '⏳ You owe' : '⏳ Outstanding',
      dueLabel: 'Outstanding: ',
      note: ''
    };
  }
  return {
    badge: side === 'supplier' ? '↩️ They owe you' : '↩️ You owe them',
    dueLabel: side === 'supplier' ? 'They owe you: ' : 'You owe them: ',
    note: side === 'supplier'
      ? 'This supplier owes the shop — usually a purchase return that was not refunded in cash.'
      : 'The shop owes this customer — usually a sale return on a bill they had already paid.'
  };
}

// One line under a bill card when part of it has come back - read from the
// database's per-line return figures for that bill's lines.
function billReturnFooterFor(kind, billId) {
  if(!billId || typeof billReturnFooter !== 'function') return '';
  const text = billReturnFooter((data.transactions || []).filter(t => t.type === kind && String(t.billId || '') === String(billId)));
  return text ? `<div style="margin-top:5px;font-size:0.7rem;font-weight:700;color:var(--ink2);padding:4px 7px;background:var(--surface2);border-radius:6px">${text}</div>` : '';
}

function buildCreditPageMetrics(creditPartyMode, creditFilter, query) {
  const centralCredit = buildCreditMetrics('daily', todayStr());
  // WHICH TAB A BILL BELONGS IN IS ABOUT THE PARTY, NOT THE DIRECTION.
  //
  // The two lists behind these tabs are kept by direction - receivable and
  // payable - because that is what every balance calculation needs. But a
  // shopkeeper looking for Tanvir Ahmed looks under Customer, whether the shop
  // owes him or he owes the shop. So the tabs are filled by SIDE, drawing from
  // both lists; see creditSideOf() in index.html.
  const everyBill = [...(centralCredit.allCredits || []), ...(centralCredit.allSupplierCredits || [])]
    .sort((a,b)=>new Date(b.date)-new Date(a.date));
  // An unmatched return credit is still owed, even without an unpaid invoice.
  const displayBills = everyBill;
  const allCredits = displayBills.filter(b => creditSideOf(b) === 'customer');
  // A LOAN IS NOT A SUPPLIER BILL, AND MIXING THEM HID BOTH.
  //
  // Buying on credit brings goods and no cash; borrowing brings cash and no
  // goods, and the amount need not match anything bought - 20,000 borrowed can
  // buy 15,000 of stock. They are settled differently too: one is paid for, the
  // other is repaid. Adding them into one "Total Supplier Due" answered neither
  // "what do I owe my suppliers" nor "how much of my money is borrowed".
  //
  // Same list, same rendering, its own tab - so the split costs no new screen.
  const allLoanCredits = displayBills.filter(b => b.isLoan);
  const allSupplierCredits = displayBills.filter(b => creditSideOf(b) === 'supplier' && !b.isLoan);
  const q = String(query || '').toLowerCase().trim();

  // A card is the party's net balance. Returns offset the party's existing
  // outstanding first, so a person cannot appear in both directions at once.
  const dueOfDirection = (rows, direction) => round2(rows
    .filter(b => String(b.direction) === direction)
    .reduce((s, b) => s + creditDueOf(b), 0));

  const totalCustDue = dueOfDirection(allCredits, 'receivable');
  const totalSuppDue = dueOfDirection(allSupplierCredits, 'payable');
  const openCustCount = new Set(allCredits
    .filter(b => String(b.direction) === 'receivable' && creditDueOf(b) > 0)
    .map(b => getCreditCustomerKey(b))).size;
  const openSuppCount = new Set(allSupplierCredits
    .filter(b => String(b.direction) === 'payable' && creditDueOf(b) > 0)
    .map(b => getSupplierIdentityKey(b))).size;

  let list = creditPartyMode === 'loan' ? allLoanCredits
           : creditPartyMode === 'supplier' ? allSupplierCredits
           : allCredits;
  // creditDueOf() reads the row's own direction, so one filter serves a tab
  // that now holds bills running both ways.
  if(creditFilter==='due')  list = list.filter(b=>creditDueOf(b)>0);
  if(creditFilter==='done') list = list.filter(b=>creditDueOf(b)<=0);
  if(q) list = list.filter(b=>creditRecordMatchesQuery(b, q, creditPartyMode === 'customer' ? 'customer' : 'supplier'));
  const totalLoanDue = round2(allLoanCredits.reduce((s,b)=>s+creditDueOf(b),0));

  return {
    allCredits,
    allSupplierCredits,
    allLoanCredits,
    totalLoanDue,
    totalCustDue,
    totalSuppDue,
    openCustCount,
    openSuppCount,
    owedToCustomers: round2(Number(centralCredit.owedToCustomers) || 0),
    owedBySuppliers: round2(Number(centralCredit.owedBySuppliers) || 0),
    filteredList: list
  };
}

function onCreditToggle() {
  const on = document.getElementById('isCreditSale').checked;
  document.getElementById('creditSaleFields').style.display = on ? 'block' : 'none';
  const custRow = document.getElementById('creditCustNameRow');
  const phoneRow = document.getElementById('creditCustPhoneRow');
  if(custRow) custRow.style.display = 'none';
  if(phoneRow) phoneRow.style.display = 'none';
  if(!on) {
    document.getElementById('eCustName').value='';
    document.getElementById('eCustPhone').value='';
    document.getElementById('ePaidAmt').value='';
    document.getElementById('creditPreviewPills').style.display='none';
  }
  updateCreditPreview();
}

function onSupplierPayToggle() {
  const on = document.getElementById('isPartialPay').checked;
  document.getElementById('supplierPayFields').style.display = on ? 'block' : 'none';
  if(!on) {
    document.getElementById('eSupplierPaid').value='';
    document.getElementById('supplierPayPreviewPills').style.display='none';
  }
  updateSupplierPayPreview();
  if(typeof updatePurchaseFundingPreview === 'function') updatePurchaseFundingPreview();
}

function updateSupplierPayPreview() {
  const total = getEntryWorkingTotal();
  const paid  = Math.min(parseFloat(document.getElementById('eSupplierPaid').value)||0, total);
  const due   = Math.max(0, total - paid);
  const pills = document.getElementById('supplierPayPreviewPills');
  if(total > 0 && document.getElementById('isPartialPay').checked) {
    pills.style.display='flex';
    document.getElementById('spTotal').textContent = fmt(total);
    document.getElementById('spPaid').textContent  = fmt(paid);
    document.getElementById('spDue').textContent   = fmt(due);
  } else {
    pills.style.display='none';
  }
  if(typeof updatePurchaseFundingPreview === 'function') updatePurchaseFundingPreview();
}

function updateCreditPreview() {
  const total = getEntryWorkingTotal();
  const paid  = Math.min(parseFloat(document.getElementById('ePaidAmt').value)||0, total);
  const due   = Math.max(0, total - paid);
  const pills = document.getElementById('creditPreviewPills');
  if(total > 0 && document.getElementById('isCreditSale').checked) {
    pills.style.display='flex';
    document.getElementById('cpTotal').textContent = fmt(total);
    document.getElementById('cpPaid').textContent  = fmt(paid);
    document.getElementById('cpDue').textContent   = fmt(due);
  } else {
    pills.style.display='none';
  }
}

function setCreditPartyMode(mode) {
  pgReset('creditList');
  creditPartyMode = (mode === 'supplier' || mode === 'loan') ? mode : 'customer';
  // One loop instead of a branch per button: three of them now, and the next
  // one should not need this function rewritten again.
  const buttons = {
    customer: { id: 'creditModeCustomer', active: 'active-sale' },
    supplier: { id: 'creditModeSupplier', active: 'active-buy'  },
    loan:     { id: 'creditModeLoan',     active: 'active-buy'  }
  };
  Object.entries(buttons).forEach(([mode2, cfg]) => {
    const btn = document.getElementById(cfg.id);
    if(!btn) return;
    const on = creditPartyMode === mode2;
    btn.className = 'type-btn' + (on ? ' ' + cfg.active : '');
    btn.style.background = on ? '' : 'var(--surface2)';
    btn.style.color = on ? '' : 'var(--ink2)';
  });
  const search = document.getElementById('creditSearch');
  if(search) {
    search.placeholder = creditPartyMode === 'loan'
      ? '🔍 Search lender, phone...'
      : creditPartyMode === 'supplier'
        ? '🔍 Search supplier, phone, bill, product...'
        : '🔍 Search customer, phone, bill, product...';
  }
  setCreditFilter('all');
}

function setCreditFilter(f) {
  pgReset('creditList');
  creditFilter = f;
  const activeClass = creditPartyMode === 'supplier' ? 'type-btn active-buy' : 'type-btn active-sale';
  ['all','due','done'].forEach(v=>{
    const btn = document.getElementById('cFilter'+v.charAt(0).toUpperCase()+v.slice(1));
    if(!btn) return;
    btn.className='type-btn';
    btn.style.background='var(--surface2)'; btn.style.color='var(--ink2)';
  });
  const activeBtn = document.getElementById('cFilter'+f.charAt(0).toUpperCase()+f.slice(1));
  if(activeBtn) { activeBtn.className=activeClass; activeBtn.style.background=''; activeBtn.style.color=''; }
  renderCreditPage();
}

const expandedSupplierHistory = new Set();
function toggleSupplierHistory(key) {
  if(expandedSupplierHistory.has(key)) expandedSupplierHistory.delete(key);
  else expandedSupplierHistory.add(key);
  renderCreditPage();
}
function supplierHistoryScope(g) {
  const all = g.historyBills || g.bills;
  const shown = expandedSupplierHistory.has(g.key) ? all : g.bills;
  return { all, shown, canExpand: all.some(b => !g.bills.some(v => String(v.id) === String(b.id))) };
}
function renderCreditPage() {
  const q = (document.getElementById('creditSearch')?.value||'').toLowerCase().trim();
  if(window.__creditLastQuery !== q) {
    pgReset('creditList');
    window.__creditLastQuery = q;
  }
  const cm = buildCreditPageMetrics(creditPartyMode, creditFilter, q);
  const allCredits = cm.allCredits;
  const allSupplierCredits = cm.allSupplierCredits;
  document.getElementById('creditStats').innerHTML=`
    <div class="stat"><div class="stat-label">Total Customer Due</div><div class="stat-value red">${fmt(cm.totalCustDue)}</div><div class="stat-sub">${cm.openCustCount} customer${cm.openCustCount===1?'':'s'}${cm.owedToCustomers>0?` · <span style="color:var(--blue)">you owe ${fmt(cm.owedToCustomers)}</span>`:''}</div></div>
    <div class="stat"><div class="stat-label">${creditPartyMode === 'loan' ? 'Total Loan Due' : 'Total Supplier Due'}</div><div class="stat-value red">${fmt(creditPartyMode === 'loan' ? cm.totalLoanDue : cm.totalSuppDue)}</div><div class="stat-sub">${creditPartyMode === 'loan' ? `${cm.allLoanCredits.length} loan${cm.allLoanCredits.length===1?'':'s'}` : `${cm.openSuppCount} supplier${cm.openSuppCount===1?'':'s'}`}${creditPartyMode !== 'loan' && cm.totalLoanDue>0?` · <span style="color:var(--blue)">loans ${fmt(cm.totalLoanDue)}</span>`:''}${creditPartyMode !== 'loan' && cm.owedBySuppliers>0?` · <span style="color:var(--green)">they owe ${fmt(cm.owedBySuppliers)}</span>`:''}</div></div>`;

  if(creditPartyMode === 'supplier' || creditPartyMode === 'loan') {
    const isLoanTab = creditPartyMode === 'loan';
    const tabAll = isLoanTab ? cm.allLoanCredits : allSupplierCredits;
    const groupedList = groupSupplierCredits(cm.filteredList);
    if(groupedList.length===0) {
      const hint = creditFilter==='due' && tabAll.length>0
        ? '<div class="empty-text" style="margin-top:4px;color:var(--ink2)">No outstanding now. Switch to All/Settled for history.</div>'
        : '';
      document.getElementById('creditList').innerHTML=`<div class="empty"><div class="empty-icon">${isLoanTab ? '🏦' : '🏪'}</div><div class="empty-text">No ${isLoanTab ? 'loans' : 'supplier due'} records</div>${hint}</div>`;
      return;
    }
    renderPaged('creditList', groupedList, g=>{
      const due = g.due;
      const paid = g.paid;
      const total = g.total;
      const totalSummary = g.hasInvoiceTotal
        ? `Total invoice value ${fmt(g.invoiceTotal)}${g.returnTotal>0.005?` · Returns ${fmt(g.returnTotal)} · Net ${fmt(total)}`:''}`
        : `Total ${fmt(total)}`;
      const pct = total>0 ? Math.min(100,(paid/total*100)).toFixed(0) : 0;
    const settled = Math.abs(due)<=0.001;
    const openBillCount = g.bills.filter(sc => creditDueOf(sc) > 0.001).length;
      const latestDate = g.bills.length ? (displayDateTime(g.bills.slice().sort((a,b)=>new Date(b.date)-new Date(a.date))[0].date) || dateToYMDLocal(g.bills.slice().sort((a,b)=>new Date(b.date)-new Date(a.date))[0].date)) : '-';
      const phoneText = g.supplierPhone ? ` · 📞 ${g.supplierPhone}` : '';
      const historyScope = supplierHistoryScope(g);
      const billRows = historyScope.shown
        .slice()
        .sort((a,b)=>new Date(b.date)-new Date(a.date))
        .map(sc => {
          const bDue = getSupplierDue(sc);
          const bPaid = getSupplierTotalPaid(sc);
          const bSettled = bDue <= 0.001;
          // A loan has no invoice number, so naming it "Bill <uuid>" said
          // nothing and looked broken. It is identified by who lent the money.
          const billLabel = sc.isLoan
            ? `Loan from ${escapeHtml(sc.lenderName || sc.supplierName || 'lender')}`
            : (sc.billId ? `Bill ${displayBillNo(sc.billId)}` : `Tx #${sc.txId}`);
          const scInitialPaid = round2(Number(sc.paid) || 0);
          // Product list for subtitle
          const scItemsText = Array.isArray(sc.products) && sc.products.length > 0
            ? sc.products.map(pr=>{const prod=getProd(pr.productId);return `${pr.qty} ${prod?.unit||''} ${prod?.name||'?'}`;}).join(', ')
            : (()=>{const p=getProd(sc.productId);return `${sc.qty||''} ${p?.unit||''} ${p?.name||'?'}`.trim();})();
          // Product breakdown rows
          const scProds = Array.isArray(sc.products) && sc.products.length > 0
            ? sc.products.map(pr=>{const prod=getProd(pr.productId);const sub=round2((pr.qty||0)*(pr.price||0));return {name:prod?.name||'?',unit:prod?.unit||'',qty:pr.qty||0,price:pr.price||0,sub};})
            : (()=>{const p=getProd(sc.productId);const sub=round2((sc.qty||0)*(sc.price||0));return [{name:p?.name||'?',unit:p?.unit||'',qty:sc.qty||0,price:sc.price||0,sub}];})();
          const scProdBreakdown = `<div id="sbd_${sc.id}" style="display:none;margin-top:8px;border-radius:7px;background:var(--surface2);padding:6px 8px"><div style="font-size:0.62rem;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:var(--ink2);margin-bottom:5px">Bill Breakdown</div><table style="width:100%;border-collapse:collapse;font-size:0.72rem"><thead><tr style="border-bottom:1px solid var(--border)"><th style="text-align:left;padding:3px 4px;color:var(--ink2);font-weight:600">Product</th><th style="text-align:right;padding:3px 4px;color:var(--ink2);font-weight:600">Qty</th><th style="text-align:right;padding:3px 4px;color:var(--ink2);font-weight:600">Unit Price</th><th style="text-align:right;padding:3px 4px;color:var(--ink2);font-weight:600">Subtotal</th></tr></thead><tbody>${scProds.map(r=>`<tr style="border-bottom:1px dashed var(--border)"><td style="padding:4px 4px;font-weight:600">${r.name}</td><td style="text-align:right;padding:4px 4px;color:var(--ink2)">${r.qty} ${r.unit}</td><td style="text-align:right;padding:4px 4px;color:var(--ink2)">${fmt(r.price)}</td><td style="text-align:right;padding:4px 4px;font-weight:700">${fmt(r.sub)}</td></tr>`).join('')}</tbody><tfoot>${billDiscountRow(scProds, sc.total)}<tr style="border-top:1.5px solid var(--border)"><td colspan="3" style="text-align:right;padding:5px 4px;font-weight:700;color:var(--ink2)">Total</td><td style="text-align:right;padding:5px 4px;font-weight:700;color:var(--ink);font-size:0.82rem">${fmt(sc.total)}</td></tr></tfoot></table></div>`;
          // Loan repayments are kept in their own list, because financial.js
          // counts them separately from supplier payments - leaving them in both
          // would spend every repayment twice. They still belong in this bill's
          // history: the due above has already come down by them, and a history
          // that omits them reads as "nothing paid" beside a figure saying
          // otherwise.
          const scPayments = [
            ...(data.supplierPayments || []),
            ...(data.loanPayments || [])
          ].filter(p=>String(p.scId)===String(sc.id)).slice().sort((a,b)=>new Date(a.date)-new Date(b.date));
          const scHistRows = [];
          if(scInitialPaid > 0) scHistRows.push(`<div style="display:flex;justify-content:space-between;align-items:center;padding:3px 0;border-bottom:1px dashed var(--border)"><span style="font-size:0.68rem;color:var(--ink2)">📅 ${displayDateTime(sc.date) || dateToYMDLocal(sc.date)} &nbsp;·&nbsp; Initial</span><span style="font-size:0.7rem;font-weight:700;color:var(--blue)">+${fmt(scInitialPaid)}</span></div>`);
          scPayments.forEach(p=>{const pDate=displayDateTime(p.date)||dateToYMDLocal(p.date);const note=p.note?` · ${p.note}`:'';scHistRows.push(`<div style="display:flex;justify-content:space-between;align-items:center;padding:3px 0;border-bottom:1px dashed var(--border)"><span style="font-size:0.68rem;color:var(--ink2)">📅 ${pDate}${note}${txEditNote(p)}</span><div style="display:flex;align-items:center;gap:3px"><span style="font-size:0.7rem;font-weight:700;color:var(--blue)">+${fmt(Number(p.amount)||0)}</span><button onclick="editPaymentEntry('${p.id}','supplier')" style="background:none;border:none;cursor:pointer;font-size:0.78rem;padding:1px 4px;color:var(--gold);line-height:1" title="Edit">✏️</button><button onclick="deletePaymentEntry('${p.id}','supplier')" style="background:none;border:none;cursor:pointer;font-size:0.78rem;padding:1px 4px;color:var(--red);line-height:1" title="Delete">🗑</button></div></div>`);});
          const scHistHtml = scHistRows.length>0
            ? `<div style="margin-top:7px;border-radius:7px;background:var(--blue-light);padding:5px 8px"><div style="font-size:0.62rem;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:var(--ink2);margin-bottom:3px">Payments on this bill</div>${scHistRows.join('')}<div style="display:flex;justify-content:space-between;padding-top:4px"><span style="font-size:0.68rem;font-weight:700;color:var(--ink2)">Paid on this bill</span><span style="font-size:0.7rem;font-weight:700;color:var(--blue)">${fmt(bPaid)}</span></div></div>`
            : `<div style="margin-top:5px;font-size:0.68rem;color:var(--ink2)">No payments recorded yet.</div>`;
          return `<div style="border:1px dashed var(--border);border-radius:8px;padding:8px 9px;margin-top:8px">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;cursor:pointer" onclick="(function(){var d=document.getElementById('sbd_${sc.id}');if(d)d.style.display=d.style.display==='none'?'block':'none';})()">
              <div>
                <div style="font-size:0.78rem;font-weight:700;color:var(--ink)">${billLabel} <span style="font-size:0.65rem;color:var(--gold);font-weight:600">▾ Details</span></div>
                <div style="font-size:0.72rem;color:var(--ink2)">${displayDateTime(sc.date) || dateToYMDLocal(sc.date)} · ${scItemsText}</div>
              </div>
              <div style="text-align:right">
                <div style="font-size:0.78rem;color:${bSettled?'var(--green)':'var(--red)'};font-weight:700">${bSettled?'✅ Settled':`Due: ${fmt(bDue)}`}</div>
              </div>
            </div>
            ${sc.isLoan ? '' : billReturnFooterFor('purchase', sc.billId)}
            ${scProdBreakdown}
            ${scHistHtml}
            <div style="display:flex;gap:8px;margin-top:7px">
              ${(sc.isLoan && sc.sourceDocId)?`<button class="pay-btn" style="background:var(--red)" onclick="undoInvestmentTx('${sc.sourceDocId}')" title="Undo this loan (a loan with repayments is refused by the database)">↩ Undo Loan</button>`:''}
              ${(!bSettled && !g.reversed)?`<button class="pay-btn" style="background:var(--blue)" onclick="openSupplierPayModal('${sc.id}')">${sc.isLoan ? '🏦 Pay Loan' : '🏪 Pay Supplier'}</button>`:`<button class="pay-btn" style="background:var(--ink2);display:inline-flex;align-items:center;gap:5px" onclick="deleteSupplierCredit('${sc.id}')"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v10a2 2 0 002 2h12a2 2 0 002-2V8"/><line x1="10" y1="13" x2="14" y2="13"/></svg>Archive</button>`}
            </div>
          </div>`;
        }).join('');
      return `<div class="credit-item">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:4px">
          <div>
            <div class="credit-name">${g.supplierName}</div>
            <div class="credit-meta">${latestDate}${phoneText} · Showing ${historyScope.shown.length} of ${historyScope.all.length} bill(s)</div>
            <div style="font-size:0.72rem;color:var(--ink2);margin-top:2px"><b>Account summary (including settled bills):</b> ${totalSummary} · Net paid ${fmt(paid)} · Outstanding ${fmt(due)}</div>
            ${historyScope.canExpand ? `<button class="pay-btn" style="margin-top:6px;background:var(--blue)" onclick="toggleSupplierHistory(${escapeHtml(JSON.stringify(g.key))})">${expandedSupplierHistory.has(g.key) ? 'Show filtered bills' : 'Show all bills and payment histories'}</button>` : ''}
          </div>
          <span class="${settled?'badge-paid':'badge-due'}">${settled?'✅ Settled':creditGroupWords(g,'supplier').badge}</span>
        </div>
        <div class="credit-bar-wrap">
          <div class="credit-bar-fill" style="width:${pct}%;background:${settled?'var(--green)':'var(--blue)'}"></div>
        </div>
        <div class="credit-amounts">
          <span class="credit-paid-tag">Account net paid: ${fmt(paid)}</span>
          <span class="credit-due-tag" style="color:${settled?'var(--green)':(g.reversed?'var(--green)':'var(--red)')}">${settled?'Settled':creditGroupWords(g,'supplier').dueLabel+fmt(due)}</span>
        </div>
        <div style="display:flex;gap:8px;margin-top:8px">
          ${(!settled && !g.reversed && openBillCount > 1)?`<button class="pay-btn" style="background:var(--blue)" onclick='openSupplierPayModalByKey(${JSON.stringify(g.key)})'>🏪 Pay All Bills</button>`:''}
        </div>
        ${billRows}
      </div>`;
    }, 'creditList', '');
    return;
  }

  const groupedCustomers = groupCustomerCredits(cm.filteredList);
  if(groupedCustomers.length===0) {
    const hint = creditFilter==='due' && allCredits.length>0
      ? '<div class="empty-text" style="margin-top:4px;color:var(--ink2)">No outstanding now. Switch to All/Settled for history.</div>'
      : '';
    document.getElementById('creditList').innerHTML=`<div class="empty"><div class="empty-icon">💳</div><div class="empty-text">No customer credit records</div>${hint}</div>`;
    return;
  }
  renderPaged('creditList', groupedCustomers, g=>{
    const pct = g.total>0 ? Math.min(100,(g.paid/g.total*100)).toFixed(0) : 0;
    const settled = Math.abs(g.due)<=0.001;
    const totalSummary = g.hasInvoiceTotal
      ? `Total invoice value ${fmt(g.invoiceTotal)}${g.returnTotal>0.005?` · Returns ${fmt(g.returnTotal)} · Net ${fmt(g.total)}`:''}`
      : `Total ${fmt(g.total)}`;
    const openBillCount = g.bills.filter(c => creditDueOf(c) > 0.001).length;
    const phoneText = g.customerPhone ? ` · 📞 ${g.customerPhone}` : '';
    const billRows = g.bills
      .slice()
      .sort((a,b)=>new Date(b.date)-new Date(a.date))
      .map(credit => {
        const due = getCreditDue(credit);
        const totalPaid = getCreditTotalPaid(credit);
        const initialPaid = round2(Number(credit.paid) || 0);
        const bSettled = due<=0.001;
        const dateStr = displayDateTime(credit.date) || dateToYMDLocal(credit.date);
        const payments = data.payments.filter(p=>String(p.creditId)===String(credit.id)).slice().sort((a,b)=>new Date(a.date)-new Date(b.date));
        // Product breakdown
        const cProds = (credit.products||[]).map(p=>{const pr=getProd(p.productId);const sub=round2((p.qty||0)*(p.price||0));return {name:pr?.name||'?',unit:pr?.unit||'',qty:p.qty||0,price:p.price||0,sub};});
        const cProdBreakdown = cProds.length>0?`<div id="cbd_${credit.id}" style="display:none;margin-top:8px;border-radius:7px;background:var(--surface2);padding:6px 8px"><div style="font-size:0.62rem;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:var(--ink2);margin-bottom:5px">Bill Breakdown</div><table style="width:100%;border-collapse:collapse;font-size:0.72rem"><thead><tr style="border-bottom:1px solid var(--border)"><th style="text-align:left;padding:3px 4px;color:var(--ink2);font-weight:600">Product</th><th style="text-align:right;padding:3px 4px;color:var(--ink2);font-weight:600">Qty</th><th style="text-align:right;padding:3px 4px;color:var(--ink2);font-weight:600">Unit Price</th><th style="text-align:right;padding:3px 4px;color:var(--ink2);font-weight:600">Subtotal</th></tr></thead><tbody>${cProds.map(r=>`<tr style="border-bottom:1px dashed var(--border)"><td style="padding:4px 4px;font-weight:600">${r.name}</td><td style="text-align:right;padding:4px 4px;color:var(--ink2)">${r.qty} ${r.unit}</td><td style="text-align:right;padding:4px 4px;color:var(--ink2)">${fmt(r.price)}</td><td style="text-align:right;padding:4px 4px;font-weight:700">${fmt(r.sub)}</td></tr>`).join('')}</tbody><tfoot>${billDiscountRow(cProds, credit.total)}<tr style="border-top:1.5px solid var(--border)"><td colspan="3" style="text-align:right;padding:5px 4px;font-weight:700;color:var(--ink2)">Total</td><td style="text-align:right;padding:5px 4px;font-weight:700;color:var(--ink);font-size:0.82rem">${fmt(credit.total)}</td></tr></tfoot></table></div>`:'';
        // Payment history
        const histRows = [];
        if(initialPaid > 0) histRows.push(`<div style="display:flex;justify-content:space-between;align-items:center;padding:3px 0;border-bottom:1px dashed var(--border)"><span style="font-size:0.68rem;color:var(--ink2)">📅 ${dateStr} &nbsp;·&nbsp; Initial</span><span style="font-size:0.7rem;font-weight:700;color:var(--green)">+${fmt(initialPaid)}</span></div>`);
        payments.forEach(p=>{const pDate=displayDateTime(p.date)||dateToYMDLocal(p.date);const note=p.note?` · ${p.note}`:'';histRows.push(`<div style="display:flex;justify-content:space-between;align-items:center;padding:3px 0;border-bottom:1px dashed var(--border)"><span style="font-size:0.68rem;color:var(--ink2)">📅 ${pDate}${note}${txEditNote(p)}</span><div style="display:flex;align-items:center;gap:3px"><span style="font-size:0.7rem;font-weight:700;color:var(--green)">+${fmt(Number(p.amount)||0)}</span><button onclick="editPaymentEntry('${p.id}','customer')" style="background:none;border:none;cursor:pointer;font-size:0.78rem;padding:1px 4px;color:var(--gold);line-height:1" title="Edit">✏️</button><button onclick="deletePaymentEntry('${p.id}','customer')" style="background:none;border:none;cursor:pointer;font-size:0.78rem;padding:1px 4px;color:var(--red);line-height:1" title="Delete">🗑</button></div></div>`);});
        const histHtml = histRows.length>0
          ? `<div style="margin-top:7px;border-radius:7px;background:var(--green-light);padding:5px 8px"><div style="font-size:0.62rem;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:var(--ink2);margin-bottom:3px">Payment History</div>${histRows.join('')}<div style="display:flex;justify-content:space-between;padding-top:4px"><span style="font-size:0.68rem;font-weight:700;color:var(--ink2)">Total Paid</span><span style="font-size:0.7rem;font-weight:700;color:var(--green)">${fmt(totalPaid)}</span></div></div>`
          : `<div style="margin-top:5px;font-size:0.68rem;color:var(--ink2)">No payments recorded yet.</div>`;
        return `<div style="border:1px dashed var(--border);border-radius:8px;padding:8px 9px;margin-top:8px">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;cursor:pointer" onclick="(function(){var d=document.getElementById('cbd_${credit.id}');if(d)d.style.display=d.style.display==='none'?'block':'none';})()">
            <div>
              <div style="font-size:0.78rem;font-weight:700;color:var(--ink)">${credit.billId ? `Bill ${displayBillNo(credit.billId)}` : `Tx #${credit.txId}`} <span style="font-size:0.65rem;color:var(--gold);font-weight:600">▾ Details</span></div>
              <div style="font-size:0.72rem;color:var(--ink2)">${dateStr} · ${(credit.products||[]).map(p=>{const pr=getProd(p.productId);return `${p.qty} ${pr?.unit||''} ${pr?.name||'?'}`;}).join(', ')}</div>
            </div>
            <div style="text-align:right">
              <div style="font-size:0.78rem;color:${bSettled?'var(--green)':'var(--red)'};font-weight:700">${bSettled?'✅ Settled':`Due: ${fmt(due)}`}</div>
            </div>
          </div>
          ${billReturnFooterFor('sale', credit.billId)}
          ${cProdBreakdown}
          ${histHtml}
          <div style="display:flex;gap:8px;margin-top:7px">
            ${(!bSettled && !g.reversed)?`<button class="pay-btn" onclick="openPayModal('${credit.id}')">💰 Pay This Bill</button>`:''}
            ${g.reversed?`<span style="font-size:0.68rem;color:var(--ink2)">Goods returned${credit.returnOfBillId?` off bill ${credit.returnOfBillId}`:''} — settled by refunding the customer, not by collecting.</span>`:''}
            ${bSettled?`<button class="pay-btn" style="background:var(--ink2);display:inline-flex;align-items:center;gap:5px" onclick="deleteCredit('${credit.id}')"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v10a2 2 0 002 2h12a2 2 0 002-2V8"/><line x1="10" y1="13" x2="14" y2="13"/></svg>Archive</button>`:''}
          </div>
        </div>`;
      }).join('');
    return `<div class="credit-item">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:4px">
        <div>
          <div class="credit-name">${g.customerName}</div>
          <div class="credit-meta">${g.count} bill(s)${phoneText}</div>
          <div style="font-size:0.72rem;color:var(--ink2);margin-top:2px"><b>Combined:</b> ${totalSummary} · Paid ${fmt(g.paid)} · Outstanding ${fmt(g.due)}</div>
        </div>
        <span class="${settled?'badge-paid':'badge-due'}">${settled?'✅ Settled':creditGroupWords(g,'customer').badge}</span>
      </div>
      <div class="credit-bar-wrap">
        <div class="credit-bar-fill" style="width:${pct}%;background:${settled?'var(--green)':'var(--gold)'}"></div>
      </div>
      <div class="credit-amounts">
        <span class="credit-paid-tag">Paid: ${fmt(g.paid)}</span>
        <span class="credit-due-tag" style="color:${settled?'var(--green)':(g.reversed?'var(--blue)':'var(--red)')}">${settled?'Settled':creditGroupWords(g,'customer').dueLabel+fmt(g.due)}</span>
      </div>
      <div style="display:flex;gap:8px;margin-top:9px">
        ${(!settled && !g.reversed && openBillCount > 1)?`<button class="pay-btn" onclick='openPayModalByCustomerKey(${JSON.stringify(g.key)})'>💰 Pay All Bills</button>`:''}
      </div>
      ${billRows}
    </div>`;
  }, 'creditList', '');
}
