// modules/payments.js — Customer & supplier payment / credit-archive modals
// Phase 3 extraction. Classic script sharing index.html's global scope; loaded
// after the main script. Runtime-only (modal buttons), so load order is safe.
// INTEGRITY-SENSITIVE: savePayment / saveSupplierPayment / saveEditPayment /
// deletePaymentEntry mutate money records and persist via runEngineCommand.
// Depends on globals: data, isCreditArchived, getCreditCustomerKey,
// getCreditDue, getSupplierIdentityKey, getSupplierDue, getCreditTotalPaid,
// getSupplierTotalPaid, round2, fmt, todayStr, toast, getProd, dateToYMDLocal,
// makeTimeId, toIsoFromLocalDate, auditLog, runEngineCommand,
// requireMonthUnlockOverride, verifyAdminPinInput, appConfirm, and the modal
// state globals activePayCreditId, activePayCustomerKey, activeSupCreditId,
// activeSupSupplierKey (declared in index.html).

// Inline modal-error helpers — show validation messages INSIDE the pay modal
// (the toast renders behind the modal overlay, so it was invisible). Falls back
// to toast if the error element is missing.
function setPayError(elId, msg) {
  const e = document.getElementById(elId);
  if(!e) { toast(msg); return; }
  e.textContent = (typeof trPhrase === 'function') ? trPhrase(msg) : msg;
  e.style.display = 'block';
}
function clearPayError(elId) {
  const e = document.getElementById(elId);
  if(e) { e.textContent = ''; e.style.display = 'none'; }
}

function creditAuditContext(credit, extra = {}) {
  const p = credit?.productId ? getProd(credit.productId) : null;
  return cleanAuditDetails({
    creditId: credit?.id,
    txId: credit?.txId,
    billId: credit?.billId,
    customer: credit?.customerName,
    customerPhone: credit?.customerPhone,
    product: p?.name || credit?.productId,
    total: credit?.total,
    paidBefore: getCreditTotalPaid(credit),
    dueBefore: getCreditDue(credit),
    date: dateToYMDLocal(credit?.date),
    ...extra
  });
}

function supplierCreditAuditContext(sc, extra = {}) {
  const p = sc?.productId ? getProd(sc.productId) : null;
  return cleanAuditDetails({
    scId: sc?.id,
    txId: sc?.txId,
    billId: sc?.billId,
    supplier: sc?.supplierName,
    supplierPhone: sc?.supplierPhone,
    product: p?.name || sc?.productId,
    total: sc?.total,
    paidBefore: getSupplierTotalPaid(sc),
    dueBefore: getSupplierDue(sc),
    date: dateToYMDLocal(sc?.date),
    ...extra
  });
}

function getOpenCustomerCreditsByKey(customerKey) {
  return (data.credits || [])
    .filter(c => !isCreditArchived(c) && creditSideOf(c) === 'customer' && getCreditCustomerKey(c) === customerKey && getCreditDue(c) > 0.0001)
    .sort((a,b)=>new Date(a.date)-new Date(b.date));
}
function getOpenSupplierCreditsByKey(supplierKey) {
  return (data.supplierCredits || [])
    .filter(sc => !isCreditArchived(sc) && !sc.isLoan && creditSideOf(sc) === 'supplier' && getSupplierIdentityKey(sc) === supplierKey && getSupplierDue(sc) > 0.0001)
    .sort((a,b)=>new Date(a.date)-new Date(b.date));
}

function openPayModalByCustomerKey(customerKey) {
  const credits = getOpenCustomerCreditsByKey(customerKey);
  if(!credits.length) { toast('⚠️ No unpaid bill found for this person.'); return; }
  activePayCreditId = null;
  activePayCustomerKey = customerKey;
  const total = round2(credits.reduce((s,c)=>s+(Number(c.total)||0),0));
  const paid = round2(credits.reduce((s,c)=>s+getCreditTotalPaid(c),0));
  const due = round2(credits.reduce((s,c)=>s+getCreditDue(c),0));
  const titleName = credits[0].customerName || 'Customer';
  document.getElementById('payModalSub').textContent = `Combined payment for ${titleName} (${credits.length} bill${credits.length>1?'s':''})`;
  document.getElementById('pmTotal').textContent = fmt(total);
  document.getElementById('pmPaid').textContent  = fmt(paid);
  document.getElementById('pmDue').textContent   = fmt(due);
  document.getElementById('pmAmount').value      = '';
  document.getElementById('pmAmount').max        = due;
  document.getElementById('pmNote').value        = '';
  setAppDateValue('pmDate');
  document.getElementById('pmPreview').style.display = 'none';
  document.getElementById('payModalOverlay').classList.add('active');
  document.getElementById('payModal').style.display = 'block';
  setTimeout(()=>document.getElementById('pmAmount').focus(),100);
}

function setSupplierPaymentLabels(isLoan) {
  document.getElementById('supPayModalTitle').textContent = isLoan ? '🏦 Pay Loan' : '🏪 Pay Supplier';
  document.getElementById('supPmTotalLabel').textContent = isLoan ? 'Loan Amount' : 'Total Purchase Amount';
  document.getElementById('supPmDueLabel').textContent = isLoan ? 'Loan Due' : 'Supplier Due';
}

function openSupplierPayModalByKey(supplierKey) {
  const credits = getOpenSupplierCreditsByKey(supplierKey);
  if(!credits.length) { toast('⚠️ No unpaid bill found for this person.'); return; }
  activeSupCreditId = null;
  activeSupSupplierKey = supplierKey;
  setSupplierPaymentLabels(credits.every(c => c.isLoan));
  const due = round2(credits.reduce((s,c)=>s+getSupplierDue(c),0));
  // Match the credit list: supplier returns/credits reduce the net purchase
  // total and count toward the amount settled, even though they are not cash
  // payment allocations on the payable bill.
  const total = round2(due + credits.reduce((s,c)=>s+getSupplierTotalPaid(c),0));
  const paid = round2(total - due);
  const titleName = credits[0].supplierName || 'Supplier';
  document.getElementById('supPayModalSub').textContent = `Combined payment to ${titleName} (${credits.length} bill${credits.length>1?'s':''})`;
  document.getElementById('supPmTotal').textContent = fmt(total);
  document.getElementById('supPmPaid').textContent  = fmt(paid);
  document.getElementById('supPmDue').textContent   = fmt(due);
  document.getElementById('supPmAmount').value      = '';
  document.getElementById('supPmNote').value        = '';
  setAppDateValue('supPmDate');
  document.getElementById('supPmPreview').style.display = 'none';
  document.getElementById('supPayModalOverlay').classList.add('active');
  document.getElementById('supPayModal').style.display = 'block';
  setTimeout(()=>document.getElementById('supPmAmount').focus(),100);
}

function openPayModal(creditId) {
  const credit = data.credits.find(c=>c.id===creditId);
  if(!credit) return;
  activePayCreditId = creditId;
  activePayCustomerKey = null;
  const due       = getCreditDue(credit);
  const totalPaid = getCreditTotalPaid(credit);
  document.getElementById('payModalSub').textContent = 'Payment for ' + credit.customerName + '\'s credit account';
  document.getElementById('pmTotal').textContent = fmt(credit.total);
  document.getElementById('pmPaid').textContent  = fmt(totalPaid);
  document.getElementById('pmDue').textContent   = fmt(due);
  document.getElementById('pmAmount').value      = '';
  document.getElementById('pmAmount').max        = due;
  document.getElementById('pmNote').value        = '';
  setAppDateValue('pmDate');
  document.getElementById('pmPreview').style.display = 'none';
  document.getElementById('payModalOverlay').classList.add('active');
  document.getElementById('payModal').style.display = 'block';
  setTimeout(()=>document.getElementById('pmAmount').focus(),100);
}

function updatePayPreview() {
  clearPayError('pmError');
  let due = 0;
  if(activePayCreditId !== null) {
    const credit = data.credits.find(c=>c.id===activePayCreditId);
    if(!credit) return;
    due = getCreditDue(credit);
  } else if(activePayCustomerKey) {
    due = round2(getOpenCustomerCreditsByKey(activePayCustomerKey).reduce((s,c)=>s+getCreditDue(c),0));
  } else return;
  const paying = parseFloat(document.getElementById('pmAmount').value)||0;
  const after  = Math.max(0, due-paying);
  const prev   = document.getElementById('pmPreview');
  if(paying>0) {
    prev.style.display='block';
    document.getElementById('pmRemaining').textContent = !moneyLte(paying,due)
      ? 'Amount exceeds outstanding balance' : after<=0?'✅ Fully Settled!':fmt(after);
  } else {
    prev.style.display='none';
  }
}

function closePayModal() {
  clearPayError('pmError');
  activePayCreditId = null;
  activePayCustomerKey = null;
  document.getElementById('payModalOverlay').classList.remove('active');
  document.getElementById('payModal').style.display = 'none';
}

async function savePayment() {
  const amount = round2(parseFloat(document.getElementById('pmAmount').value));
  const date   = readAppDateValue('pmDate');
  if(!(await requireMonthUnlockOverride(date, 'customer due payment'))) return;
  const note   = document.getElementById('pmNote').value.trim();
  const due = activePayCreditId !== null
    ? getCreditDue(data.credits.find(c=>c.id===activePayCreditId))
    : round2(getOpenCustomerCreditsByKey(activePayCustomerKey).reduce((s,c)=>s+getCreditDue(c),0));
  clearPayError('pmError');
  if(!amount||amount<=0) { setPayError('pmError', '⚠️ Enter a valid amount greater than 0'); return; }
  if(!moneyLte(amount, due)) { setPayError('pmError', '⚠️ The amount cannot be more than the outstanding balance.'); return; }
  if(activePayCreditId === null && !activePayCustomerKey) { setPayError('pmError', '⚠️ No credit selected'); return; }
  await runEngineCommand({
    label: 'savePayment',
    refresh: 'tx',
    successToast: '✅ Payment recorded successfully!',
    // record_payment allocates against the party's OPEN bills oldest first and
    // refuses anything above what is owed. The old app had no such guard, which
    // is how 6,026.22 of impossible payments reached the books.
    server: () => {
      const credit = activePayCreditId !== null
        ? data.credits.find(c => c.id === activePayCreditId)
        : getOpenCustomerCreditsByKey(activePayCustomerKey)[0];
      if(!credit || !credit.partyId) throw new Error('No customer selected for this payment.');
      return KoshWrite.recordPayment({
        date, party: credit.partyId, direction: 'in', side: creditSideOf(credit), amount, note
      });
    },
    onSuccess: () => closePayModal()
  });
}

async function deleteCredit(creditId) {
  const credit = data.credits.find(c=>c.id===creditId);
  if(!credit) return;
  if(isCreditArchived(credit)) {
    toast('ℹ️ This bill is already archived.');
    return;
  }
  if(getCreditDue(credit) > 0.001) {
    toast('⚠️ Only fully-paid customer bills can be deleted.');
    return;
  }
  // One panel: the reason and the password together, verified before it closes.
  // This was three browser boxes in a row - a prompt for the PIN, a prompt for
  // the reason, then a confirm - each one outside the app and each one able to
  // be dismissed into an unexplained nothing.
  const reason = await appPromptText(
    'Archive this settled record?',
    'It stays in the history and can still be read - it only leaves the list of '
    + 'people who still owe you.',
    { placeholder: 'Why are you archiving it?', okText: 'Archive', required: true, password: true }
  );
  if(reason === null) return;
  await runEngineCommand({
    label: 'deleteCredit',
    refresh: 'tx',
    successToast: '🗂 Archived',
    // The flag lives on the bill in the database now. It used to be set on the
    // browser's copy only, so the record came straight back on the next reload
    // and the shopkeeper archived it again, and again.
    server: () => KoshWrite.archiveBill(credit.id, reason)
  });
}

async function deleteSupplierCredit(scId) {
  const sc = (data.supplierCredits || []).find(s=>s.id===scId);
  if(!sc) return;
  if(isCreditArchived(sc)) {
    toast('ℹ️ This bill is already archived.');
    return;
  }
  if(getSupplierDue(sc) > 0.001) {
    toast('⚠️ Only fully-paid supplier bills can be deleted.');
    return;
  }
  const reason = await appPromptText(
    'Archive this settled record?',
    'It stays in the history and can still be read - it only leaves the list of '
    + 'suppliers you still owe.',
    { placeholder: 'Why are you archiving it?', okText: 'Archive', required: true, password: true }
  );
  if(reason === null) return;
  await runEngineCommand({
    label: 'deleteSupplierCredit',
    refresh: 'tx',
    successToast: '🗂 Supplier record archived',
    server: () => KoshWrite.archiveBill(sc.id, reason)
  });
}

// —— SUPPLIER PAYMENT MODAL ————————————————————————————————————————————————————

function openSupplierPayModal(scId) {
  const sc = data.supplierCredits.find(s=>s.id===scId);
  if(!sc) return;
  activeSupCreditId = scId;
  activeSupSupplierKey = null;
  const due = getSupplierDue(sc);
  const paid = getSupplierTotalPaid(sc);
  const total = Number(sc.total) || 0;
  const p    = getProd(sc.productId);
  const isMulti = Array.isArray(sc.products) && sc.products.length > 1;
  setSupplierPaymentLabels(!!sc.isLoan);
  document.getElementById('supPayModalSub').textContent = sc.isLoan
    ? `Loan repayment to ${sc.lenderName || sc.supplierName || 'lender'}`
    : `Payment to ${sc.supplierName} for ${isMulti ? 'multiple items' : (p?.name||'?')}`;
  document.getElementById('supPmTotal').textContent = fmt(total);
  document.getElementById('supPmPaid').textContent  = fmt(paid);
  document.getElementById('supPmDue').textContent   = fmt(due);
  document.getElementById('supPmAmount').value      = '';
  document.getElementById('supPmNote').value        = '';
  setAppDateValue('supPmDate');
  document.getElementById('supPmPreview').style.display = 'none';
  document.getElementById('supPayModalOverlay').classList.add('active');
  document.getElementById('supPayModal').style.display = 'block';
  setTimeout(()=>document.getElementById('supPmAmount').focus(),100);
}

function updateSupplierPayPreviewModal() {
  clearPayError('supPmError');
  let due = 0;
  if(activeSupCreditId !== null) {
    const sc = data.supplierCredits.find(s=>s.id===activeSupCreditId);
    if(!sc) return;
    due = getSupplierDue(sc);
  } else if(activeSupSupplierKey) {
    due = round2(getOpenSupplierCreditsByKey(activeSupSupplierKey).reduce((s,c)=>s+getSupplierDue(c),0));
  } else return;
  const paying = parseFloat(document.getElementById('supPmAmount').value)||0;
  const after  = Math.max(0, due-paying);
  const prev   = document.getElementById('supPmPreview');
  if(paying>0) {
    prev.style.display='block';
    document.getElementById('supPmRemaining').textContent = !moneyLte(paying,due)
      ? 'Amount exceeds outstanding balance' : after<=0?'✅ Fully Settled!':fmt(after);
  } else {
    prev.style.display='none';
  }
}

function closeSupplierPayModal() {
  clearPayError('supPmError');
  activeSupCreditId = null;
  activeSupSupplierKey = null;
  document.getElementById('supPayModalOverlay').classList.remove('active');
  document.getElementById('supPayModal').style.display = 'none';
}

let activeEditPaymentId = null;
let activeEditPaymentType = null;

function paymentRowsForType(type) {
  return type === 'supplier'
    ? [...(data.supplierPayments || []), ...(data.loanPayments || [])]
    : (data.payments || []);
}

function paymentDocumentAmount(row, type) {
  if(Number.isFinite(Number(row.paymentTotal))) return round2(Number(row.paymentTotal));
  const docId = String(row.paymentId || row.id).split(':')[0];
  return round2(paymentRowsForType(type)
    .filter(p => String(p.paymentId || p.id).split(':')[0] === docId)
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0));
}

function editPaymentEntry(paymentId, type) {
  const arr = paymentRowsForType(type);
  const p = arr.find(x => String(x.id) === String(paymentId));
  if(!p) { toast('❌ This payment could not be found.'); return; }
  activeEditPaymentId = paymentId;
  activeEditPaymentType = type;
  document.getElementById('editPayModalTitle').textContent = type === 'supplier' ? '✏️ Edit Supplier Payment' : '✏️ Edit Customer Payment';
  const parentName = type === 'supplier'
    ? ((data.supplierCredits||[]).find(sc => String(sc.id) === String(p.scId))?.supplierName || 'Supplier')
    : ((data.credits||[]).find(c => String(c.id) === String(p.creditId))?.customerName || 'Customer');
  document.getElementById('editPayModalSub').textContent = `${parentName} — whole payment, including all bill allocations`;
  document.getElementById('editPmAmount').value = paymentDocumentAmount(p, type);
  setAppDateValue('editPmDate', p.date);
  document.getElementById('editPmNote').value = p.note || '';
  document.getElementById('editPayModalOverlay').classList.add('active');
  document.getElementById('editPayModal').style.display = 'block';
  setTimeout(()=>document.getElementById('editPmAmount').focus(),100);
}

function closeEditPayModal() {
  activeEditPaymentId = null;
  activeEditPaymentType = null;
  document.getElementById('editPayModalOverlay').classList.remove('active');
  document.getElementById('editPayModal').style.display = 'none';
}

async function saveEditPayment() {
  const amount = round2(parseFloat(document.getElementById('editPmAmount').value)||0);
  const date = readAppDateValue('editPmDate');
  const note = document.getElementById('editPmNote').value.trim();
  if(amount <= 0) { toast('⚠️ Enter a valid amount.'); return; }
  if(!activeEditPaymentId || !activeEditPaymentType) return;
  const paymentId = activeEditPaymentId;
  const type = activeEditPaymentType;

  // The server edits and reallocates the entire document atomically. A slice's
  // bill balance cannot validate that document (which may include an advance).

  // Raising a payment OUT spends more of the drawer; only the increase is new.
  let editFunding = { ok: true, amount: 0, source: '' };
  if(type === 'supplier') {
    const was = paymentRowsForType(type).find(x => String(x.id) === String(paymentId));
    const wasAmount = was ? round2(Number(paymentDocumentAmount(was, type)) || 0) : 0;
    editFunding = await readPurchaseFundingInput(date, round2(amount - wasAmount), 'supplier payment');
    if(!editFunding.ok) return;
  }

  await runEngineCommand({
    label: type === 'supplier' ? 'editSupplierPayment' : 'editCustomerPayment',
    refresh: 'tx',
    successToast: '✅ Payment updated',
    // The database reverses the payment and takes the corrected one in the same
    // transaction, then allocates it across the open bills again from scratch.
    // The party's due, the drawer and the bill's paid/unpaid state are all read
    // back from those allocations, so none of them can be left behind.
    server: async () => {
      await postPurchaseFunding(editFunding, date, 'supplier payment');
      const arr = paymentRowsForType(type);
      const row = arr.find(x => String(x.id) === String(paymentId));
      if(!row) throw new Error('Payment not found');
      if(!row.partyId) throw new Error('This payment is not linked to a customer or supplier.');
      return KoshWrite.editPayment({
        id: row.paymentId || row.id,
        date,
        party: row.partyId,
        direction: type === 'supplier' ? 'out' : 'in',
        side: row.paymentSide || undefined,
        amount,
        method: row.method || 'cash',
        note,
        summary: describeChanges([
          ['Amount', paymentDocumentAmount(row, type), amount, fmt],
          ['Date', dateToYMDLocal(row.date) || '', date],
          ['Note', String(row.note || ''), note]
        ])
      });
    },
    onSuccess: () => closeEditPayModal()
  });
}

async function deletePaymentEntry(paymentId, type) {
  if(!(await appConfirm(
    'Remove this payment?',
    'The bill goes back to owing what this payment had settled.',
    { okText: 'Remove' }
  ))) return;
  await runEngineCommand({
    label: type === 'supplier' ? 'deleteSupplierPayment' : 'deleteCustomerPayment',
    refresh: 'tx',
    successToast: 'Payment reversed',
    // Reversed, not deleted: the money is put back on the party's account and
    // taken out of the drawer again, and both halves stay readable.
    server: () => {
      const arr = paymentRowsForType(type);
      const row = arr.find(p => String(p.id) === String(paymentId));
      if(!row) throw new Error('Payment not found');
      return KoshWrite.deletePayment(row.paymentId || row.id, 'Removed in the app');
    }
  });
}

async function saveSupplierPayment() {
  const selectedCredit = activeSupCreditId !== null
    ? data.supplierCredits.find(s => s.id === activeSupCreditId)
    : getOpenSupplierCreditsByKey(activeSupSupplierKey)[0];
  const isLoan = !!selectedCredit?.isLoan;
  const amount = round2(parseFloat(document.getElementById('supPmAmount').value));
  const date   = readAppDateValue('supPmDate');
  if(!(await requireMonthUnlockOverride(date, isLoan ? 'loan repayment' : 'supplier due payment'))) return;
  const note   = document.getElementById('supPmNote').value.trim();
  const due = activeSupCreditId !== null
    ? getSupplierDue(data.supplierCredits.find(s=>s.id===activeSupCreditId))
    : round2(getOpenSupplierCreditsByKey(activeSupSupplierKey).reduce((s,c)=>s+getSupplierDue(c),0));
  clearPayError('supPmError');
  if(!amount||amount<=0) { setPayError('supPmError', '⚠️ Enter a valid amount greater than 0'); return; }
  if(!moneyLte(amount, due)) { setPayError('supPmError', isLoan ? '⚠️ The amount cannot be more than the loan due.' : '⚠️ The amount cannot be more than the supplier due.'); return; }
  if(activeSupCreditId === null && !activeSupSupplierKey) { setPayError('supPmError', '⚠️ No supplier credit selected'); return; }
  // Paying out of an empty drawer is refused by the database. If the drawer is
  // short, ask where the rest is coming from - investment or loan - first.
  const payFunding = await readPurchaseFundingInput(date, amount, isLoan ? 'loan repayment' : 'supplier payment');
  if(!payFunding.ok) return;
  await runEngineCommand({
    label: 'saveSupplierPayment',
    refresh: 'tx',
    successToast: isLoan ? '✅ Loan payment recorded!' : '✅ Supplier payment recorded!',
    server: async () => {
      await postPurchaseFunding(payFunding, date, isLoan ? 'loan repayment' : 'supplier payment');
      const sc = activeSupCreditId !== null
        ? data.supplierCredits.find(x => x.id === activeSupCreditId)
        : getOpenSupplierCreditsByKey(activeSupSupplierKey)[0];
      if(!sc || !sc.partyId) throw new Error('No supplier selected for this payment.');
      return KoshWrite.recordPayment({
        date, party: sc.partyId, direction: 'out', side: sc.isLoan ? 'loan' : creditSideOf(sc), amount, note
      });
    },
    onSuccess: () => closeSupplierPayModal()
  });
}
