// Bring the new books level with the old app, entry by entry.
//
// WHY THIS EXISTS
//
// The import ran from a snapshot taken on 5 September. The shop kept trading in
// the old app afterwards, so a handful of documents exist there and nowhere
// else. They cannot be typed into the new app from the phone, and they must not
// be inserted straight into the tables either: every guard, every FIFO lot,
// every cash row and the audit trail all live inside post_sale(),
// record_payment() and post_capital_movement(). So this calls exactly what the
// app's own buttons call, with exactly what the old app recorded.
//
// WHAT IT WILL NOT DO, AND WHY
//
//   * the five sale returns of 19 July are NOT posted. The import folded them
//     into the bill they came from - the sold quantities on INV-2026-000355 are
//     already net of them - so posting them again would take the same goods off
//     the shelf twice and refund the same money twice.
//
//   * Roni's 392.00 is NOT "corrected". The old app shows him still owing it
//     because it cut a payment of 5,521.00 down to 5,129.00, calling the
//     difference an overpayment, when the bill really was 5,521.00 (5,921.00 of
//     goods less 400.00 handed over at the counter). It says so itself in the
//     payment's own note. The new books hold the full 5,521.00 and that bill is
//     settled. Copying the old figure across would import the error.
//
//   * nothing is deleted. Every document the import wrote still exists in the
//     old app.
//
// EVERY WRITE IS IDEMPOTENT. The keys below are the same shape the import used,
// so running this twice posts nothing the second time - the database returns
// what it did the first time instead.
//
// Usage:
//   node tools/catch-up-from-old-app.mjs --shop-id <uuid>            (dry run)
//   node tools/catch-up-from-old-app.mjs --shop-id <uuid> --apply

import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const argOf = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const APPLY = args.includes('--apply');

function loadDotEnv(path) {
  try {
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* optional */ }
}
loadDotEnv('.env.local');

const SHOP = argOf('--shop-id');
const URL_BASE = process.env.SUPABASE_URL?.replace(/\/$/, '');
const SERVICE = process.env.SUPABASE_SERVICE_KEY;
if (!SHOP)     throw new Error('--shop-id is required');
if (!URL_BASE) throw new Error('SUPABASE_URL is required');
if (!SERVICE)  throw new Error('SUPABASE_SERVICE_KEY is required');

const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
const money = (v) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function get(path) {
  const r = await fetch(`${URL_BASE}/rest/v1${path}`, { headers: H });
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${path} - ${t.slice(0, 200)}`);
  return JSON.parse(t);
}
async function rpc(fn, payload) {
  const r = await fetch(`${URL_BASE}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: H, body: JSON.stringify({ p_shop: SHOP, p_payload: payload })
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${fn}: ${t.slice(0, 400)}`);
  return t ? JSON.parse(t) : null;
}

// ---------------------------------------------------------------------------
// Look up what the payloads need: products by their old id, units, parties.
// ---------------------------------------------------------------------------
const products = await get(`/products?shop_id=eq.${SHOP}&select=id,legacy_id,name,base_unit_id`);
const byLegacy = new Map(products.map((p) => [String(p.legacy_id), p]));
const parties  = await get(`/parties?shop_id=eq.${SHOP}&select=id,name,phone`);
const byPhone  = new Map(parties.filter((p) => p.phone).map((p) => [String(p.phone), p]));
const done     = new Set((await get(
  `/idempotency_keys?shop_id=eq.${SHOP}&key=like.catchup:*&select=key`)).map((k) => k.key));

const P = (legacyId) => {
  const p = byLegacy.get(String(legacyId));
  if (!p) throw new Error(`product ${legacyId} is not in the new database`);
  return p;
};
const party = (phone) => {
  const p = byPhone.get(String(phone));
  if (!p) throw new Error(`no party carries the phone ${phone}`);
  return p;
};

// ---------------------------------------------------------------------------
// The entries, copied from the old app's own records.
// ---------------------------------------------------------------------------
const line = (legacyId, qty, price) => ({
  product_id: P(legacyId).id,
  unit_id: P(legacyId).base_unit_id,
  qty_entered: qty,
  unit_price: price,
  line_discount: 0
});

const jobs = [
  { key: 'catchup:bill:1200000260:sale', fn: 'post_sale',
    what: 'Sale 1,130.00 cash — 4 items',
    payload: () => ({
      business_date: '2026-09-05', occurred_at: '2026-09-05T11:23:12.005Z',
      party_id: null, cash_paid: 1130, note: '',
      lines: [ line('P-295', 1, 130), line('P-190', 1, 50),
               line('P-381', 1, 150), line('P-235', 1, 800) ]
    }) },

  { key: 'catchup:bill:1200000261:sale', fn: 'post_sale',
    what: 'Sale 265.00 on credit — shakil vai',
    payload: () => ({
      business_date: '2026-09-06', occurred_at: '2026-09-06T11:56:30.992Z',
      party_id: party('01959598537').id, cash_paid: 0, note: '',
      lines: [ line('P-304', 9, 25), line('P-264', 1, 40) ]
    }) },

  // Entered in the old app while this catch-up was being prepared, which is why
  // it is a single line with no bill number: the old app writes one of those for
  // a one-item counter sale.
  { key: 'catchup:single:1100001289', fn: 'post_sale',
    what: 'Sale 200.00 cash — NI 20 W LED 6 Month x 1',
    payload: () => ({
      business_date: '2026-09-06', occurred_at: '2026-09-06T04:27:39.473Z',
      party_id: null, cash_paid: 200, note: '',
      lines: [ line('P-296', 1, 200) ]
    }) },

  { key: 'catchup:capital:1100001286', fn: 'post_capital_movement',
    what: 'Capital in 2,500.00',
    payload: () => ({
      business_date: '2026-09-06', occurred_at: '2026-09-06T11:25:34.209Z',
      kind: 'in', amount: 2500, note: ''
    }) },

  // Posted after the sale above, so the bill it settles already exists.
  { key: 'catchup:pay:1778907002005736', fn: 'record_payment',
    what: 'Payment in 265.00 — shakil vai',
    payload: () => ({
      business_date: '2026-09-06', occurred_at: '2026-09-06T12:00:00.000Z',
      party_id: party('01959598537').id, direction: 'in', amount: 265
    }) },

  { key: 'catchup:pay:1778907002005737', fn: 'record_payment',
    what: 'Payment in 810.00 — জোয়াদ্দার ইলেকট্রনিক',
    payload: () => ({
      business_date: '2026-09-07', occurred_at: '2026-09-07T04:00:00.000Z',
      party_id: party('01712277340').id, direction: 'in', amount: 810
    }) },

  { key: 'catchup:pay:1778907002005738', fn: 'record_payment',
    what: 'Payment in 1,190.00 — জোয়াদ্দার ইলেকট্রনিক',
    payload: () => ({
      business_date: '2026-09-07', occurred_at: '2026-09-07T04:05:00.000Z',
      party_id: party('01712277340').id, direction: 'in', amount: 1190
    }) },

  // Entered alongside the 200.00 sale above, in the same hour.
  { key: 'catchup:wd:49', fn: 'post_cash_withdrawal',
    what: 'Withdrawal 800.00 — Wifi bill',
    payload: () => ({
      business_date: '2026-09-07', occurred_at: '2026-09-07T04:30:00.000Z',
      amount: 800, reason: 'Wifi bill'
    }) }
];

// ---------------------------------------------------------------------------
// Say what will happen, then do it only when asked.
// ---------------------------------------------------------------------------
const before = (await get(`/v_due_totals?shop_id=eq.${SHOP}&select=*`))[0];
const cashBefore = (await get(`/v_cash_balance?shop_id=eq.${SHOP}&select=balance`))[0];
console.log('\n=========== BEFORE ===========');
console.log(`  cash in hand   ${money(cashBefore.balance)}`);
console.log(`  customer due   ${money(before.total_customer_receivable)}`);
console.log(`  supplier due   ${money(before.total_supplier_payable)}`);
console.log(`  loan due       ${money(before.total_loan_payable)}`);

console.log('\n=========== WOULD POST ===========');
for (const jb of jobs) {
  console.log(`  ${done.has(jb.key) ? 'already done ' : 'to post     '} ${jb.what}`);
}

if (!APPLY) {
  console.log('\nDry run - nothing written. Re-run with --apply.\n');
  process.exit(0);
}

for (const jb of jobs) {
  if (done.has(jb.key)) { console.log(`  skipped (already posted): ${jb.what}`); continue; }
  const payload = { ...jb.payload(), idempotency_key: jb.key };
  const res = await rpc(jb.fn, payload);
  console.log(`  posted: ${jb.what}  ->  ${JSON.stringify(res).slice(0, 160)}`);
}

const after = (await get(`/v_due_totals?shop_id=eq.${SHOP}&select=*`))[0];
const cashAfter = (await get(`/v_cash_balance?shop_id=eq.${SHOP}&select=balance`))[0];
console.log('\n=========== AFTER ===========');
console.log(`  cash in hand   ${money(cashBefore.balance)}  ->  ${money(cashAfter.balance)}`);
console.log(`  customer due   ${money(before.total_customer_receivable)}  ->  ${money(after.total_customer_receivable)}`);
console.log(`  supplier due   ${money(before.total_supplier_payable)}  ->  ${money(after.total_supplier_payable)}`);
console.log(`  loan due       ${money(before.total_loan_payable)}  ->  ${money(after.total_loan_payable)}`);
console.log('\nThe old app should now read the same, except for Roni\'s 392.00 -');
console.log('which the old app is wrong about. See the note at the top of this file.\n');
