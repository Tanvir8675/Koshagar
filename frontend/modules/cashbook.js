// modules/cashbook.js — Cash withdrawals (owner drawings)
// Phase 3 extraction. Classic script (loads over file:// and http), shares the
// global scope of index.html. Depends on globals defined there: data, round2,
// fmt, toast, todayStr, displayDateOnly, readAppDateValue, setAppDateValue, requireMonthUnlockOverride, runEngineCommand,
// buildFinancialView, showPage. Loaded after the main script, before bootstrap.

// ── CASH WITHDRAWALS (owner drawings) ────────────────────────────
// Cash taken out of the business by the owner, with a reason. Reduces
// cash-in-hand but is NOT a business expense (does not reduce profit) —
// kept as its own ledger, separate from the disabled capital-out path.
let editingWithdrawalId = null;

function getNextWithdrawalId() {
  const ids = (data.cashWithdrawals || []).map(w => Number(w.id) || 0);
  return ids.length ? Math.max(...ids) + 1 : 1;
}

function startEditWithdrawal(id) {
  const w = (data.cashWithdrawals || []).find(x => String(x.id) === String(id));
  if(!w) return;
  editingWithdrawalId = String(id);
  showPage('dashboard');
  setTimeout(() => {
    const amtEl    = document.getElementById('withdrawalAmount');
    const reasonEl = document.getElementById('withdrawalReason');
    const dateEl   = document.getElementById('withdrawalDate');
    const btn      = document.getElementById('withdrawalSaveBtn');
    const cancel   = document.getElementById('withdrawalCancelBtn');
    if(amtEl)    amtEl.value    = w.amount;
    if(reasonEl) reasonEl.value = w.reason;
    if(dateEl)   setAppDateValue(dateEl, w.date);
    if(btn)      { btn.textContent = '✔ Update'; btn.style.background = 'var(--blue)'; }
    if(cancel)   cancel.style.display = 'inline-block';
    amtEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    amtEl?.focus();
  }, 80);
}

function cancelEditWithdrawal() {
  editingWithdrawalId = null;
  const amtEl    = document.getElementById('withdrawalAmount');
  const reasonEl = document.getElementById('withdrawalReason');
  const dateEl   = document.getElementById('withdrawalDate');
  const btn      = document.getElementById('withdrawalSaveBtn');
  const cancel   = document.getElementById('withdrawalCancelBtn');
  if(amtEl)    amtEl.value    = '';
  if(reasonEl) reasonEl.value = '';
  if(dateEl)   setAppDateValue(dateEl);
  if(btn)      { btn.textContent = '+ Add'; btn.style.background = 'var(--ink)'; }
  if(cancel)   cancel.style.display = 'none';
}

async function addCashWithdrawal() {
  const amtEl    = document.getElementById('withdrawalAmount');
  const reasonEl = document.getElementById('withdrawalReason');
  const dateEl   = document.getElementById('withdrawalDate');
  const amt = parseFloat(amtEl?.value);
  if(!amt || amt <= 0) { toast('⚠️ Enter a valid amount'); return; }
  const reason = reasonEl?.value?.trim() || 'Cash withdrawal';
  const date = readAppDateValue(dateEl);
  if(!(await requireMonthUnlockOverride(date, editingWithdrawalId ? 'withdrawal edit' : 'withdrawal add'))) return;
  // The drawer cannot pay what it does not hold (the database refuses it). If it
  // is short, ask where the rest is coming from. An edit only needs the increase.
  const wdWas = editingWithdrawalId
    ? round2(Number(((data.cashWithdrawals || []).find(x => String(x.id) === String(editingWithdrawalId)) || {}).amount) || 0)
    : 0;
  const wdFunding = await readPurchaseFundingInput(date, round2(amt - wdWas), 'withdrawal');
  if(!wdFunding.ok) return;
  if(!data.cashWithdrawals) data.cashWithdrawals = [];

  if(editingWithdrawalId) {
    await runEngineCommand({
      label: 'updateCashWithdrawal',
      refresh: 'dashboard',
      keepDashboardPaging: true,
      successToast: '✅ Withdrawal updated',
      // Reversed and re-posted by the database in one transaction. The drawer
      // is recomputed from the ledger, so the corrected amount is what every
      // later day's cash balance is built on.
      server: async () => {
        await postPurchaseFunding(wdFunding, date, 'withdrawal');
        const was = (data.cashWithdrawals || []).find(x => String(x.id) === String(editingWithdrawalId)) || {};
        return KoshWrite.editWithdrawal({
          id: editingWithdrawalId, date, amount: round2(amt), reason,
          summary: describeChanges([
            ['Amount', round2(Number(was.amount) || 0), round2(amt), fmt],
            ['Reason', String(was.reason || ''), reason],
            ['Date', dateToYMDLocal(was.date) || '', date]
          ])
        });
      },
      onSuccess: () => cancelEditWithdrawal()
    });
  } else {
    await runEngineCommand({
      label: 'addCashWithdrawal',
      refresh: 'dashboard',
      keepDashboardPaging: true,
      successToast: '✅ Withdrawal recorded',
      // The database refuses a withdrawal the drawer cannot cover. The old app
      // had no such check, which is how the imported books contained days that
      // ran thousands of taka negative.
      server: async () => {
        await postPurchaseFunding(wdFunding, date, 'withdrawal');
        return KoshWrite.addWithdrawal({ date, amount: round2(amt), reason });
      },
      onSuccess: () => {
        amtEl.value    = '';
        reasonEl.value = '';
      }
    });
  }
}

async function deleteCashWithdrawal(id) {
  if(!data.cashWithdrawals) return;
  if(editingWithdrawalId === String(id)) cancelEditWithdrawal();
  const w = data.cashWithdrawals.find(x => String(x.id) === String(id));
  if(w && !(await requireMonthUnlockOverride(w.date, 'withdrawal delete'))) return;
  await runEngineCommand({
    label: 'deleteCashWithdrawal',
    refresh: 'dashboard',
    keepDashboardPaging: true,
    successToast: '🗑️ Withdrawal reversed',
    server: () => KoshWrite.deleteWithdrawal(id, 'Removed in the app')
  });
}
// ── END CASH WITHDRAWALS ─────────────────────────────────────────
