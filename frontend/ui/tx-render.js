// ui/tx-render.js — Transaction row rendering + grouping/display helpers
// Phase 3 extraction. Classic script sharing index.html's global scope; loaded
// after the main script. Runtime-only (used by dashboard/reports/invoice/calc
// at render time), so load order is safe. Depends on globals: getProd,
// dateToYMDLocal, displayDateOnly, displayDateTime, fmt, data, getLinkedReturnRows, round2,
// getSaleReturnProfitImpact, escapeHtml, and onclick handlers (startReturnFromTx,
// editTx, deleteTx).

function txRow(t, opts = {}) {
  const suppressPartyBadge = !!opts.suppressPartyBadge;
  const suppressInvoiceButton = !!opts.suppressInvoiceButton;
  const suppressReturnMeta = !!opts.suppressReturnMeta;
  const p = getProd(t.productId);
  const txDate = displayDateTime(t.date) || '';
  const isSaleReturn     = t.type==='return' && t.returnType==='sale-return';
  const isPurchaseReturn = t.type==='return' && t.returnType==='purchase-return';
  const isLegacyReturn   = t.type==='return' && !t.returnType;
  const typeIcon  = t.type==='sale'?'🛒': isSaleReturn?'↩️': isPurchaseReturn?'🔄': isLegacyReturn?'↩️': '📦';
  const typeLabel = t.type==='sale'?'Sale': isSaleReturn?'Sale Return': isPurchaseReturn?'Purchase Return': isLegacyReturn?'Return': 'Purchase';
  const typeClass = t.type==='return'?'return':t.type;
  const party = t.type==='sale'
    ? getTxCustomerName(t)
    : t.type==='purchase'
      ? getTxSupplierName(t)
      : '';
  const billText = t.billId ? ` · Bill ${displayBillNo(t.billId)}` : '';
  // Linked original transaction info
  let linkedInfo = '';
  if(t.type==='return' && t.linkedTxId) {
    const orig = data.transactions.find(tx=>tx.id===t.linkedTxId);
    if(orig) {
      const origProd = getProd(orig.productId);
      const origDate = displayDateTime(orig.date) || dateToYMDLocal(orig.date);
      const origType = orig.type==='sale'?'Sale':'Purchase';
      linkedInfo = `<div style="font-size:0.68rem;color:var(--ink2);margin-top:3px;padding:3px 7px;background:var(--surface2);border-radius:6px;display:inline-block">🔗 ${origType} #${orig.id} · ${origDate} · ${fmt(orig.total)}</div>`;
    } else {
      linkedInfo = `<div style="font-size:0.68rem;color:var(--ink2);margin-top:3px">🔗 Linked tx #${t.linkedTxId}</div>`;
    }
  }
  if(!suppressReturnMeta && t.type === 'return' && t.returnGroupId) {
    linkedInfo += `<div style="font-size:0.68rem;color:var(--ink2);margin-top:3px;padding:3px 7px;background:var(--surface2);border-radius:6px;display:inline-block">🧾 Return ID: ${t.returnGroupId}</div>`;
  }
  if(!suppressReturnMeta && t.type === 'return' && t.sourceBillId) {
    linkedInfo += `<div style="font-size:0.68rem;color:var(--ink2);margin-top:3px;padding:3px 7px;background:var(--surface2);border-radius:6px;display:inline-block">📌 From Bill: ${t.sourceBillId}</div>`;
  }
  if(t.type==='return' && !suppressPartyBadge) {
    let partyName = '';
    if(t.returnType === 'purchase-return') {
      const orig = t.linkedTxId ? data.transactions.find(tx=>tx.id===t.linkedTxId) : null;
      partyName = (orig ? getTxSupplierName(orig) : '') || (t.supplier || '');
      if(partyName) {
        linkedInfo += `<div style="font-size:0.68rem;color:var(--ink2);margin-top:3px;padding:3px 7px;background:var(--blue-light);border-radius:6px;display:inline-block">🏪 Supplier: ${partyName}</div>`;
      }
    } else {
      const orig = t.linkedTxId ? data.transactions.find(tx=>tx.id===t.linkedTxId) : null;
      partyName = (orig ? getTxCustomerName(orig) : '') || (t.customer || '');
      if(partyName) {
        linkedInfo += `<div style="font-size:0.68rem;color:var(--ink2);margin-top:3px;padding:3px 7px;background:var(--green-light);border-radius:6px;display:inline-block">👤 Customer: ${partyName}</div>`;
      }
    }
  }
  if(!suppressPartyBadge && t.type==='sale' && party) {
    linkedInfo += `<div style="font-size:0.68rem;color:var(--ink2);margin-top:3px;padding:3px 7px;background:var(--green-light);border-radius:6px;display:inline-block">👤 Customer: ${party}</div>`;
  }
  if(!suppressPartyBadge && t.type==='purchase' && party) {
    linkedInfo += `<div style="font-size:0.68rem;color:var(--ink2);margin-top:3px;padding:3px 7px;background:var(--blue-light);border-radius:6px;display:inline-block">🏪 Supplier: ${party}</div>`;
  }
  if(t.type === 'sale' || t.type === 'purchase') {
    const returnType = t.type === 'sale' ? 'sale-return' : 'purchase-return';
    const linkedReturns = getLinkedReturnRows(t.id, returnType);
    const returnedQty = roundQuantity(linkedReturns.reduce((s, r) => s + (Number(r.qty) || 0), 0));
    if(returnedQty > 0) {
      const baseQty = roundQuantity(Number(t._baseQty !== undefined ? t._baseQty : t.qty) || 0);
      const netQty = roundQuantity(Math.max(0, baseQty - returnedQty));
      const u = p?.unit || 'units';
      linkedInfo += `<div style="font-size:0.68rem;color:var(--ink2);margin-top:3px;padding:3px 7px;background:var(--surface2);border-radius:6px;display:inline-block">${returnSummaryLabel(t, returnedQty, netQty, u)}</div>`;
    }
  }
  const purchaseCostBreakdown = (t.type === 'purchase' && (Number(t.lineExtraCost) || 0) > 0)
    ? `<div style="font-size:0.68rem;color:var(--ink2);margin-top:2px;white-space:nowrap">Product Cost ${fmt(Number(t.total)||0)} + Extra ${fmt(Number(t.lineExtraCost)||0)}</div>`
    : '';
  const editTrace = txEditNote(t);
  return `<div class="tx-item">
    <div class="tx-icon ${typeClass}">${typeIcon}</div>
    <div class="tx-body"><div class="tx-name">${p?.name||'?'}</div>
      <div class="tx-sub">${txQtyRateLabel(t, p)} · ${txDate}${billText}${t.reason?' · '+t.reason:''}</div>
      ${linkedInfo}${editTrace}</div>
    <div class="tx-right" style="display:flex;align-items:center;gap:8px">
      <div><div class="tx-amount ${typeClass}">${fmt(getDisplayLineTotal(t))}</div>
        ${purchaseCostBreakdown}
        <div class="tx-type-tag">${typeLabel}</div>
      </div>
      ${(!suppressInvoiceButton && (t.type === 'sale' || t.type === 'purchase')) ? `<button class="del-btn" style="color:var(--blue);opacity:0.75" onclick="openInvoiceFromTx('${t.id}')" title="Print invoice">Invoice</button>` : ''}
      ${t.type!=='return'?`<button class="del-btn" style="color:var(--gold);opacity:0.7" onclick="startReturnFromTx('${t.id}')" title="Return this transaction">↩️</button>`:''}
      <button class="del-btn" style="color:var(--blue);opacity:0.6" onclick="editTx('${t.id}')" title="Edit this entry">✏️</button>
      <button class="del-btn" onclick="deleteTx('${t.id}')" title="Delete this entry" style="color:var(--red);opacity:0.6">✕</button>
    </div>
  </div>`;
}

function returnSummaryLabel(tx, returnedQty, remainingQty, unit) {
  const s = tx.returnSummary;
  const valid = s && String(s.line_id) === String(tx.id) && s.kind === tx.type &&
    ['returned_qty','returned_amount','remaining_qty','remaining_amount'].every(k =>
      s[k] !== null && s[k] !== undefined && s[k] !== '' && Number.isFinite(Number(s[k])));
  const u = escapeHtml(String(unit));
  const bn = typeof currentLang !== 'undefined' && currentLang === 'bn';
  if(!valid) return bn
    ? `↩️ ফেরত ${escapeHtml(String(returnedQty))} ${u} · রইল ${escapeHtml(String(remainingQty))} ${u} · টাকার হিসাব পেতে অনলাইনে রিলোড করুন`
    : `↩️ Returned ${escapeHtml(String(returnedQty))} ${u} · Left ${escapeHtml(String(remainingQty))} ${u} · Return amounts unavailable — reload online`;
  // One short line, every figure from the database (v_return_line_summary).
  const rq = escapeHtml(String(Number(s.returned_qty))), lq = escapeHtml(String(Number(s.remaining_qty)));
  return bn
    ? `↩️ ফেরত ${rq} ${u} (${fmt(Number(s.returned_amount))}) · রইল ${lq} ${u} (${fmt(Number(s.remaining_amount))})`
    : `↩️ Returned ${rq} ${u} (${fmt(Number(s.returned_amount))}) · Left ${lq} ${u} (${fmt(Number(s.remaining_amount))})`;
}

// The bill as a whole after its returns, in one line: what was returned in all,
// and what the bill comes to now. The original bill is never changed; this only
// reads the database's per-line figures and adds them up. Empty when nothing on
// the bill has been returned, or when a figure is missing.
function billReturnFooter(lineTxs) {
  const lines = (lineTxs || []).filter(Boolean);
  const sums = lines.map(t => t.returnSummary).filter(s => s && ['eligible_amount','returned_amount'].every(k => Number.isFinite(Number(s[k]))));
  if(!lines.length || sums.length !== lines.length) return '';
  const original = sums.reduce((a, s) => a + Number(s.eligible_amount), 0);
  const returned = sums.reduce((a, s) => a + Number(s.returned_amount), 0);
  if(!(returned > 0.004)) return '';
  const now = Math.round((original - returned) * 100) / 100;
  const bn = typeof currentLang !== 'undefined' && currentLang === 'bn';
  return bn
    ? `↩️ এই বিলে মোট ফেরত ${fmt(returned)} · এখনকার বিল ${fmt(now)} (আসল ${fmt(original)})`
    : `↩️ Returned on this bill ${fmt(returned)} · Bill now ${fmt(now)} (was ${fmt(original)})`;
}

function getTxCustomerName(tx) {
  const direct = (tx?.customer || '').trim();
  if(direct) return direct;
  let credit = data.credits.find(c => String(c.txId) === String(tx?.id));
  if(!credit && tx?.billId) {
    credit = data.credits.find(c => String(c.billId || '') === String(tx.billId));
  }
  if(!credit) {
    credit = data.credits.find(c => Array.isArray(c.txIds) && c.txIds.some(id => String(id) === String(tx?.id)));
  }
  return (credit?.customerName || '').trim();
}

function getTxSupplierName(tx) {
  const direct = (tx?.supplier || '').trim();
  if(direct) return direct;
  let sc = (data.supplierCredits || []).find(s => String(s.txId) === String(tx?.id));
  if(!sc && tx?.billId) {
    sc = (data.supplierCredits || []).find(s => String(s.billId || '') === String(tx.billId));
  }
  if(!sc) {
    sc = (data.supplierCredits || []).find(s => Array.isArray(s.txIds) && s.txIds.some(id => String(id) === String(tx?.id)));
  }
  return (sc?.supplierName || '').trim();
}
function getDisplayUnitPrice(tx) {
  if(!tx) return 0;
  if(tx.type === 'purchase') {
    const extra = Number(tx.lineExtraCost) || 0;
    const landed = Number(tx.landedUnitCost);
    if(extra > 0 && Number.isFinite(landed) && landed > 0) return round2(landed);
    const totalWithExtra = round2((Number(tx.netAmount) || Number(tx.total) || 0) + extra);
    const qtyForExtra = Number(tx.qty);
    if(extra > 0 && totalWithExtra > 0 && Number.isFinite(qtyForExtra) && qtyForExtra > 0) {
      return round2(totalWithExtra / qtyForExtra);
    }
    const net = Number(tx.netUnitCost);
    if(Number.isFinite(net) && net > 0) return round2(net);
    const total = Number(tx.netAmount) || Number(tx.total);
    const qty = Number(tx.qty);
    if(Number.isFinite(total) && total > 0 && Number.isFinite(qty) && qty > 0) {
      return round2(total / qty);
    }
    return round2(Number(tx.price) || 0);
  }
  const lp = Number(tx.listPrice);
  if(Number.isFinite(lp) && lp > 0) return round2(lp);
  return round2(Number(tx.price) || 0);
}
// The pre-discount rate at FULL stored precision. getDisplayUnitPrice round2's for
// display, and multiplying that rounded rate back up by qty loses money whenever
// the rate is a derived one (1 COIL = 109 pcs at 3200 → 29.357798 → 29.36 → ×109 =
// 3200.24). Anything computing a TOTAL must use this, never the display rate.
function getGrossUnitPriceExact(tx) {
  if(!tx) return 0;
  const lp = Number(tx.listPrice);
  if(Number.isFinite(lp) && lp > 0) return lp;
  return Number(tx.price) || 0;
}
// "1 COIL (109 PCS) · ৳3,200/COIL" — show the unit actually transacted in, with a
// rate derived from the exact line total so qty × rate reconciles with the amount
// shown on the right. Falls back to the plain base-unit form for legacy rows.
function txQtyRateLabel(t, p) {
  const baseUnit = p?.unit || '';
  const baseQty = round2(Number(t.qty) || 0);
  const ef = Number(t.entryFactor);
  const eq = Number(t.entryQty);
  const uses = !!t.entryUnit && ef > 0 && eq > 0
    && String(t.entryUnit).toUpperCase() !== String(baseUnit).toUpperCase()
    && Math.abs(round2(eq * ef) - baseQty) <= 0.01;
  if(!uses) return `${baseQty} ${baseUnit} · ${fmt(getDisplayUnitPrice(t))}/unit`;
  const lineTotal = round2(getDisplayLineTotal(t));
  const rate = eq > 0 ? round2(lineTotal / eq) : 0;
  return `${eq} ${t.entryUnit} (${baseQty} ${baseUnit}) · ${fmt(rate)}/${t.entryUnit}`;
}
// The "this entry was corrected" note, printed under the row it belongs to -
// the same chip treatment as "Net after return", because it answers the same
// kind of question: why this row does not say what you remember it saying.
//
// editedAt and editSummary come from document_edits, written by the database
// when the correction was posted. A row without them was never edited, so this
// returns nothing at all rather than an empty badge.
function txEditNote(row, label = 'Edited') {
  if(!row || !row.editedAt) return '';
  const when = displayDateTime(row.editedAt) || dateToYMDLocal(row.editedAt) || '';
  const what = String(row.editSummary || '').trim();
  const text = [`${label}${when ? ' ' + when : ''}`, what].filter(Boolean).join(' · ');
  // A span, not a div: these rows are not all block containers - the payment
  // history lines put their meta inside a span, and a div in there is invalid.
  return `<span style="font-size:0.68rem;color:var(--gold);margin-top:3px;padding:3px 7px;background:var(--gold-light);border-radius:6px;display:inline-block">✏️ ${escapeHtml(text)}</span>`;
}

function getDisplayLineTotal(tx) {
  if(!tx) return 0;
  if(tx.type === 'purchase') {
    return round2((Number(tx.total) || 0) + (Number(tx.lineExtraCost) || 0));
  }
  const hasBillDiscount = !!tx.billId && Math.abs(Number(tx.lineDiscount) || 0) > 0;
  if(hasBillDiscount && tx.type !== 'return') {
    // Gross (pre-discount) total — derived at full precision, then rounded once.
    return round2((Number(tx.qty) || 0) * getGrossUnitPriceExact(tx));
  }
  return round2(Number(tx.total) || 0);
}

function groupTxnsByBill(txns, mode) {
  const groups = [];
  const map = new Map();
  txns.forEach(t => {
    const isBillableType = (mode === 'sale' && t.type === 'sale') || (mode === 'purchase' && t.type === 'purchase');
    const key = (isBillableType && t.billId) ? `bill:${t.billId}` : `tx:${t.id}`;
    if(!map.has(key)) {
      const party = mode === 'sale' ? getTxCustomerName(t) : getTxSupplierName(t);
      const g = { key, billId: t.billId || '', date: t.date, party, rows: [], mode };
      map.set(key, g);
      groups.push(g);
    }
    map.get(key).rows.push(t);
  });
  groups.forEach(g => {
    g.rows.sort((a,b)=>a.id-b.id);
    if(mode === 'purchase') {
      g.productTotal = round2(g.rows.reduce((s, t) => s + (Number(t.total) || 0), 0));
      g.extraCost = round2(g.rows.reduce((s, t) => s + (Number(t.lineExtraCost) || 0), 0));
      g.total = round2(g.productTotal + g.extraCost);
      g.grossTotal = g.total;
      g.discount = 0;
    } else {
      // A DISCOUNT GIVEN ON THE WHOLE BILL IS NOT A LINE TOTAL.
      //
      // It lives on the sale header (sales.bill_discount) and the lines know
      // nothing about it, so summing the lines gave the bill BEFORE the
      // discount and called it the total. A 100 bill with 10 off was shown as
      // 100 with 90 paid, and the missing 10 read as an unpaid balance the
      // customer did not owe - the database had already settled it in full.
      //
      // Counted once per bill: every row of a bill carries the same header
      // figure, so adding it up row by row would multiply it by the item count.
      const headerDiscount = round2(Number(g.rows[0] && g.rows[0].docBillDiscount) || 0);
      const lineSum = round2(g.rows.reduce((s, t) => s + (Number(t.total) || 0), 0));
      g.total = round2(Math.max(0, lineSum - headerDiscount));
      const recomputedGross = round2(g.rows.reduce((s, t) => s + getDisplayLineTotal(t), 0));
      g.grossTotal = recomputedGross;
      // Always derive visible discount from visible rows to avoid mismatch after returns/deletes.
      // With the header discount now inside g.total, this covers both kinds.
      g.discount = round2(Math.max(0, g.grossTotal - g.total));
    }
    if(mode === 'sale') {
      // The bill's discount comes off the profit too - it is money the shop
      // agreed not to take, so counting it as earned would be the same error
      // one line up.
      const billHeaderDiscount = round2(Number(g.rows[0] && g.rows[0].docBillDiscount) || 0);
      const grossProfit = round2(g.rows.reduce((s, t) => s + round2((Number(t.total) || 0) - (typeof getSaleCostTotal === 'function' ? getSaleCostTotal(t) : round2((Number(t.cost) || 0) * (Number(t.qty) || 0)))), 0) - billHeaderDiscount);
      const rowIds = new Set(g.rows.map(r => String(r.id)));
      const linkedReturns = (data.transactions || []).filter(t =>
        t &&
        t.type === 'return' &&
        (t.returnType === 'sale-return' || !t.returnType) &&
        rowIds.has(String(t.linkedTxId || ''))
      );
      g.returnedQty = round2(linkedReturns.reduce((s, t) => s + (Number(t.qty) || 0), 0));
      g.returnedTotal = round2(linkedReturns.reduce((s, t) => s + (Number(t.total) || 0), 0));
      g.netAfterReturn = round2(Math.max(0, g.total - g.returnedTotal));
      const returnedProfitImpact = round2(linkedReturns.reduce((s, t) => s + getSaleReturnProfitImpact(t), 0));
      g.profit = round2(grossProfit - returnedProfitImpact);
    }
  });
  return groups;
}

function groupReturnTxns(txns) {
  const groups = [];
  const map = new Map();
  (txns || []).forEach(t => {
    if(!t || t.type !== 'return') return;
    const key = t.returnGroupId ? `rg:${t.returnGroupId}` : `tx:${t.id}`;
    if(!map.has(key)) {
      const g = {
        key,
        returnGroupId: t.returnGroupId || '',
        sourceBillId: t.sourceBillId || '',
        date: t.date,
        rows: []
      };
      map.set(key, g);
      groups.push(g);
    }
    map.get(key).rows.push(t);
  });
  groups.forEach(g => {
    g.rows.sort((a,b)=>(Number(a.id)||0)-(Number(b.id)||0));
    g.total = round2(g.rows.reduce((s, t) => s + (Number(t.total) || 0), 0));
  });
  return groups.sort((a,b)=>new Date(b.date)-new Date(a.date));
}

function txReturnGroupRow(g) {
  if(g.rows.length === 1 && !g.returnGroupId) return txRow(g.rows[0]);
  const dt = displayDateTime(g.date) || dateToYMDLocal(g.date) || '-';
  const metaParts = [`${g.rows.length} item${g.rows.length>1?'s':''}`, `Date: ${dt}`];
  if(g.returnGroupId) metaParts.push(`Return ID: ${g.returnGroupId}`);
  if(g.sourceBillId) metaParts.push(`From Bill: ${displayBillNo(g.sourceBillId)}`);
  const customerNames = [...new Set(g.rows
    .map(r => {
      const orig = r.linkedTxId ? data.transactions.find(tx=>tx.id===r.linkedTxId) : null;
      return ((orig && getTxCustomerName(orig)) || r.customer || '').trim();
    })
    .filter(Boolean))];
  const supplierNames = [...new Set(g.rows
    .map(r => {
      const orig = r.linkedTxId ? data.transactions.find(tx=>tx.id===r.linkedTxId) : null;
      return ((orig && getTxSupplierName(orig)) || r.supplier || '').trim();
    })
    .filter(Boolean))];
  const customerOrSupplierBadge = customerNames.length
    ? `<div style="font-size:0.76rem;color:var(--ink2);line-height:1.2;margin-top:3px;padding:3px 7px;background:var(--green-light);border-radius:6px;display:inline-block">👤 Customer: <span style="font-weight:700;color:var(--ink)">${escapeHtml(customerNames.join(', '))}</span></div>`
    : (supplierNames.length
      ? `<div style="font-size:0.76rem;color:var(--ink2);line-height:1.2;margin-top:3px;padding:3px 7px;background:var(--blue-light);border-radius:6px;display:inline-block">🏪 Supplier: <span style="font-weight:700;color:var(--ink)">${escapeHtml(supplierNames.join(', '))}</span></div>`
      : '');
  const isPurchaseReturn = g.rows.some(r => r.returnType === 'purchase-return');
  const partyBadge = isPurchaseReturn && supplierNames.length
    ? `<div style="font-size:0.76rem;color:var(--ink2);line-height:1.2;margin-top:3px;padding:3px 7px;background:var(--blue-light);border-radius:6px;display:inline-block">&#127978; Supplier: <span style="font-weight:700;color:var(--ink)">${escapeHtml(supplierNames.join(', '))}</span></div>`
    : customerOrSupplierBadge;
  const items = g.rows.map(r => txRow(r, { suppressPartyBadge: true, suppressReturnMeta: true })).join('');
  return `<div style="border:1.5px solid var(--border);border-radius:12px;padding:10px 10px 4px;margin-bottom:10px;background:var(--surface)">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px">
      <div>
        <div style="font-size:0.82rem;font-weight:700;color:var(--ink)">↩️ ${g.rows.length>1?'Combined Return':'Return'}</div>
        ${partyBadge}
        <div style="font-size:0.72rem;color:var(--ink2)">${metaParts.join(' · ')}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:0.9rem;font-weight:700;color:var(--red)">Total Return: ${fmt(g.total)}</div>
      </div>
    </div>
    ${items}
  </div>`;
}

function txGroupRow(g, opts = {}) {
  const showBillProfit = !!opts.showBillProfit;
  if(g.rows.length === 1 && !g.billId) return txRow(g.rows[0]);
  const dt = displayDateTime(g.date) || dateToYMDLocal(g.date);
  const partyLabel = g.party ? (g.mode === 'sale' ? 'Customer' : 'Supplier') : '';
  const items = g.rows.map(r => txRow(r, { suppressPartyBadge: true, suppressInvoiceButton: true })).join('');
  const metaParts = [`${g.rows.length} item${g.rows.length>1?'s':''}`, `Date: ${dt}`];
  if(g.billId) metaParts.push(`Bill: ${displayBillNo(g.billId)}`);
  const partyTitle = g.party
    ? `<div style="font-size:0.76rem;color:var(--ink2);line-height:1.2;margin-top:3px;padding:3px 7px;background:${g.mode==='sale'?'var(--green-light)':'var(--blue-light)'};border-radius:6px;display:inline-block">${g.mode==='sale'?'👤':'🏪'} ${partyLabel}: <span style="font-weight:700;color:var(--ink)">${g.party}</span></div>`
    : '';
  const profitLine = (showBillProfit && g.mode === 'sale' && g.billId)
    ? `<div style="font-size:0.72rem;font-weight:700;color:${(Number(g.profit)||0)>=0?'var(--green)':'var(--red)'};margin-top:2px">Total Profit: ${fmt(Number(g.profit)||0)}</div>`
    : '';
  const discountLine = (g.billId && (Number(g.discount) || 0) > 0)
    ? `<div style="font-size:0.72rem;color:var(--ink2);margin-top:1px">SubTotal: ${fmt(g.grossTotal)} · Discount: -${fmt(g.discount)}</div>`
    : '';
  const purchaseExtraLine = (g.mode === 'purchase' && (Number(g.extraCost) || 0) > 0)
    ? `<div style="font-size:0.72rem;color:var(--ink2);margin-top:1px">Product: ${fmt(g.productTotal)} + Extra Costing: ${fmt(g.extraCost)}</div>`
    : '';
  const netAfterReturnLine = (g.mode === 'sale' && (Number(g.returnedQty) || 0) > 0)
    ? `<div style="font-size:0.72rem;color:var(--ink2);margin-top:1px">Net after return: ${fmt(g.netAfterReturn)} (Returned ${fmt(g.returnedTotal)})</div>`
    : '';
  return `<div style="border:1.5px solid var(--border);border-radius:12px;padding:10px 10px 4px;margin-bottom:10px;background:var(--surface)">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px">
      <div>
        <div style="font-size:0.82rem;font-weight:700;color:var(--ink)">🧾 ${g.rows.length>1?'Combined Bill':'Transaction'}</div>
        ${partyTitle}
        <div style="font-size:0.72rem;color:var(--ink2)">${metaParts.join(' · ')}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:0.9rem;font-weight:700;color:var(--gold)">${(g.billId && (Number(g.discount)||0)>0) ? 'Total after discount' : 'Total'}: ${fmt(g.total)}</div>
        ${discountLine}
        ${purchaseExtraLine}
        ${netAfterReturnLine}
        ${profitLine}
        ${g.billId ? `<button class="del-btn" style="color:var(--blue);opacity:0.75" onclick='openInvoiceFromGroup(${JSON.stringify(g.mode)}, ${JSON.stringify(g.billId)}, ${JSON.stringify(g.rows[0]?.id || '')})' title="Print invoice">Invoice</button>` : ''}
      </div>
    </div>
    ${items}
  </div>`;
}

function txGroupRowReport(g) {
  return txGroupRow(g, { showBillProfit: true });
}
