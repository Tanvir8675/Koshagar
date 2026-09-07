// import-to-supabase.mjs — load the recovered KoshAgar dataset into Postgres.
//
// The import replays your history THROUGH the posting functions rather than
// inserting rows directly. That costs some speed and buys a great deal: FIFO
// lots, COGS, the stock ledger and the cash ledger are all rebuilt by exactly
// the code that will run in production. If the import reconciles, the engine
// is proven on six months of real data.
//
// RESUMABLE. Every document carries an idempotency key derived from its old id,
// so a run that stops halfway can simply be run again - already-imported
// documents return their original result instead of being written twice.
//
// Usage:
//   set SUPABASE_URL=https://xxxx.supabase.co
//   set SUPABASE_SERVICE_KEY=eyJ...            (service role - see note below)
//   node tools/import-to-supabase.mjs --file "C:\...\shop-RECOVERED-CLOUD-FULL...json"
//
//   --shop-id <uuid>   import into an existing shop instead of creating one
//   --owner <email|uuid>  make this account the owner of a NEWLY created shop
//   --dry-run          analyse and report, write nothing
//
// A shop created here is NOT created by handle_new_user(), so nothing gives the
// account a membership of it - and RLS shows a signed-in user only the shops in
// their own shop_members rows. Without --owner the import lands in a shop the
// app can never open. Import into your existing shop (--shop-id) or name the
// owner; there is no third option that ends with the data on screen.
//
// The SERVICE ROLE key is required because only it can create legacy parties
// (those without a phone). Never put this key in the frontend.

import { readFileSync } from 'node:fs';

const URL_BASE = process.env.SUPABASE_URL?.replace(/\/$/, '');
const KEY = process.env.SUPABASE_SERVICE_KEY;
const args = process.argv.slice(2);
const argOf = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const DRY = args.includes('--dry-run');
const FILE = argOf('--file');
const OWNER = argOf('--owner');
let SHOP = argOf('--shop-id');

if (!FILE) fail('--file is required');
if (!DRY && (!URL_BASE || !KEY)) fail('SUPABASE_URL and SUPABASE_SERVICE_KEY must be set');

function fail(msg) { console.error(`\n  ERROR: ${msg}\n`); process.exit(1); }
const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const q3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;

// ---------------------------------------------------------------------------
// REST helpers
// ---------------------------------------------------------------------------
async function api(path, { method = 'GET', body, prefer } = {}) {
  const res = await fetch(`${URL_BASE}/rest/v1${path}`, {
    method,
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const detail = data?.message || data?.hint || text || res.statusText;
    throw new Error(`${res.status} ${path} — ${detail}`);
  }
  return data;
}

const insert = (table, rows) =>
  api(`/${table}`, { method: 'POST', body: rows, prefer: 'return=representation' });
const select = (table, query) => api(`/${table}?${query}`);
const rpc = (fn, payload) =>
  api(`/rpc/${fn}`, { method: 'POST', body: payload });

// auth.users is not reachable through PostgREST, so an email is resolved with
// the admin API instead. A uuid is taken as given.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function resolveOwner(who) {
  if (UUID.test(who)) return who;
  const res = await fetch(`${URL_BASE}/auth/v1/admin/users?per_page=200`, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}` }
  });
  if (!res.ok) fail(`could not look up "${who}": ${res.status} ${await res.text()}`);
  const { users = [] } = await res.json();
  const hit = users.find((u) => String(u.email || '').toLowerCase() === who.toLowerCase());
  if (!hit) fail(`no account with the email "${who}". Sign up in the app first, then re-run.`);
  return hit.id;
}

// ---------------------------------------------------------------------------
// Load and shape the source data
// ---------------------------------------------------------------------------
const raw = JSON.parse(readFileSync(FILE, 'utf8'));
const data = raw.data || raw;
const PHONE = /^01[3-9][0-9]{8}$/;
const norm = (s) => String(s ?? '').trim();
const upper = (s) => norm(s).toUpperCase();

const txs = [...(data.transactions || [])].sort((a, b) =>
  String(a.date).localeCompare(String(b.date)) || Number(a.id) - Number(b.id));

console.log(`\nSource: ${data.products?.length || 0} products, ${txs.length} transactions\n`);

// Group transaction lines into documents, exactly as they were entered.
const docs = new Map();
for (const t of txs) {
  // Type is part of the key: bills 1200000028 and 1200000145 each contain a
  // sale AND a return, and they are different documents.
  const key = t.billId ? `bill:${t.billId}:${t.type}` : `single:${t.id}`;
  if (!docs.has(key)) docs.set(key, []);
  docs.get(key).push(t);
}
const ordered = [...docs.entries()].sort((a, b) =>
  String(a[1][0].date).localeCompare(String(b[1][0].date)) ||
  Number(a[1][0].id) - Number(b[1][0].id));

console.log(`Grouped into ${ordered.length} documents.`);

if (DRY) {
  const kinds = {};
  for (const [, lines] of ordered) kinds[lines[0].type] = (kinds[lines[0].type] || 0) + 1;
  console.log('By type:', kinds);
  console.log('\nDry run — nothing written.\n');
  process.exit(0);
}

// ---------------------------------------------------------------------------
// 1. Shop
// ---------------------------------------------------------------------------
if (!SHOP) {
  if (!OWNER) {
    fail('--owner <email|uuid> is required when creating a shop, or the imported ' +
         'shop will belong to nobody and cannot be opened in the app. ' +
         'Use --shop-id to import into a shop you already own.');
  }
  const ownerId = await resolveOwner(OWNER);
  const [shop] = await insert('shops', [{ name: norm(data.shopName) || 'KoshAgar' }]);
  SHOP = shop.id;
  // The membership IS the access. handle_new_user() writes one for a shop it
  // creates at signup; an insert from here does not fire that trigger, so it is
  // written explicitly - otherwise current_shop_ids() returns nothing for this
  // shop and every screen in the app comes back empty.
  await insert('shop_members', [{ shop_id: SHOP, user_id: ownerId, role: 'owner' }]);
  console.log(`Created shop ${SHOP}, owned by ${OWNER}`);
} else {
  console.log(`Importing into existing shop ${SHOP}`);
  const members = await select('shop_members', `shop_id=eq.${SHOP}&select=user_id,role`);
  if (!members.length) {
    console.log('  WARNING: this shop has no members - nobody can open it in the app.');
  }
}

// A shop created by an ordinary insert does NOT go through handle_new_user() -
// that trigger fires on auth.users, not on shops - so seed_new_shop() never
// ran and there is no cash drawer. Every money movement needs one.
const accounts = await select('cash_accounts', `shop_id=eq.${SHOP}&select=id,is_default`);
if (!accounts.some((a) => a.is_default)) {
  await insert('cash_accounts', [{ shop_id: SHOP, name: 'Main Counter', kind: 'cash', is_default: true }]);
  console.log('Created default cash account');
}

// Opening cash: the balance the drawer started with. cash_balance_as_of()
// anchors on the most recent opening figure on or before a date, so this must
// exist before any withdrawal is posted.
const openingCash = data.openingCashByDate || {};
for (const [date, amount] of Object.entries(openingCash)) {
  if (!(Number(amount) >= 0)) continue;
  await rpc('set_opening_cash', { p_shop: SHOP, p_payload: {
    business_date: date, amount: Number(amount)
  }});
}
console.log(`Opening cash entries: ${Object.keys(openingCash).length}`);

// ---------------------------------------------------------------------------
// 2. Units — every unit named by a product or used on a line
// ---------------------------------------------------------------------------
const unitNames = new Set();
for (const p of data.products || []) if (upper(p.unit)) unitNames.add(upper(p.unit));
for (const t of txs) if (upper(t.entryUnit)) unitNames.add(upper(t.entryUnit));
for (const u of data.units || []) if (upper(u)) unitNames.add(upper(u));
if (unitNames.size === 0) unitNames.add('PIECE');

const existingUnits = await select('units', `shop_id=eq.${SHOP}&select=id,name`);
const unitId = new Map(existingUnits.map((u) => [u.name, u.id]));
const newUnits = [...unitNames].filter((n) => !unitId.has(n));
if (newUnits.length) {
  const rows = await insert('units', newUnits.map((name) => ({ shop_id: SHOP, name })));
  for (const u of rows) unitId.set(u.name, u.id);
}
console.log(`Units: ${unitId.size}`);

// ---------------------------------------------------------------------------
// 3. Products (skipping the __CAPITAL__ pseudo-product, which is a financial
//    event and now lives in capital_movements)
// ---------------------------------------------------------------------------
const products = (data.products || []).filter((p) => String(p.id) !== '__CAPITAL__');
const existingProducts = await select('products', `shop_id=eq.${SHOP}&select=id,legacy_id,base_unit_id`);
const prodId = new Map(existingProducts.map((p) => [p.legacy_id, p.id]));
const prodBaseUnit = new Map(existingProducts.map((p) => [p.legacy_id, p.base_unit_id]));

const toInsert = products.filter((p) => !prodId.has(String(p.id)));
for (let i = 0; i < toInsert.length; i += 200) {
  const batch = toInsert.slice(i, i + 200).map((p) => {
    const unit = unitId.get(upper(p.unit)) || unitId.get('PIECE') || [...unitId.values()][0];
    return {
      shop_id: SHOP, legacy_id: String(p.id), name: norm(p.name) || String(p.id),
      category: norm(p.category), base_unit_id: unit
    };
  });
  const rows = await insert('products', batch);
  for (const r of rows) { prodId.set(r.legacy_id, r.id); prodBaseUnit.set(r.legacy_id, r.base_unit_id); }
}
console.log(`Products: ${prodId.size}`);

// ---------------------------------------------------------------------------
// 4. Unit conversions actually used by the history.
//    Conversions are master data now, so every (product, unit) a line refers to
//    must exist before that line can be posted.
// ---------------------------------------------------------------------------
const baseUnitNameEarly = (legacyProductId) => {
  const p = (data.products || []).find((x) => String(x.id) === String(legacyProductId));
  return upper(p?.unit);
};
const convSeen = new Map();
for (const t of txs) {
  if (!upper(t.entryUnit) || !t.entryFactor) continue;
  if (upper(t.entryUnit) === baseUnitNameEarly(t.productId)) continue;   // see lineFor()
  const pid = prodId.get(String(t.productId));
  const uid = unitId.get(upper(t.entryUnit));
  if (!pid || !uid) continue;
  const key = `${pid}|${uid}`;
  if (!convSeen.has(key)) convSeen.set(key, { shop_id: SHOP, product_id: pid, unit_id: uid, factor: Number(t.entryFactor) });
}
const existingConv = await select('product_units', `shop_id=eq.${SHOP}&select=product_id,unit_id`);
const haveConv = new Set(existingConv.map((c) => `${c.product_id}|${c.unit_id}`));
const convRows = [...convSeen.entries()].filter(([k]) => !haveConv.has(k)).map(([, v]) => v);
for (let i = 0; i < convRows.length; i += 200) {
  await insert('product_units', convRows.slice(i, i + 200));
}
console.log(`Unit conversions: ${convSeen.size} used by history, ${convRows.length} added`);

// ---------------------------------------------------------------------------
// 5. Parties. A phone makes them identifiable; those without one are flagged
//    is_legacy, which only this service-role import may set.
// ---------------------------------------------------------------------------
const partySeed = new Map();   // key -> {name, phone, kinds:Set}
function noteParty(name, phone, kind) {
  name = norm(name); phone = norm(phone);
  if (!name && !PHONE.test(phone)) return null;
  const key = PHONE.test(phone) ? `p:${phone}` : `n:${name.toLowerCase()}`;
  if (!partySeed.has(key)) partySeed.set(key, { name: name || phone, phone: PHONE.test(phone) ? phone : null, kinds: new Set() });
  partySeed.get(key).kinds.add(kind);
  if (name && !partySeed.get(key).name) partySeed.get(key).name = name;
  return key;
}
for (const t of txs) {
  if (t.type === 'sale')     noteParty(t.customer, t.customerPhone, 'customer');
  if (t.type === 'purchase') noteParty(t.supplier, t.supplierPhone, 'supplier');
}
for (const c of data.credits || [])         noteParty(c.customerName, c.customerPhone, 'customer');
for (const s of data.supplierCredits || []) noteParty(s.supplierName, s.supplierPhone, 'supplier');
// A LENDER IS A PARTY, OR THE DEBT BELONGS TO NOBODY.
// post_loan raises the payable only when it has a party to raise it against -
// "without a party the debt cannot be tracked to anyone" (12_loans.sql). The
// lender is filed as a supplier because that is what the shop owes money to;
// there is no third kind, and the payable behaves the same either way.
for (const t of txs) {
  if (t.type === 'capital-in' && norm(t.capitalSource) === 'loan') {
    noteParty(t.loanName, t.loanPhone, 'supplier');
  }
}

const existingParties = await select('parties', `shop_id=eq.${SHOP}&select=id,phone,name`);
const partyId = new Map();
for (const p of existingParties) {
  partyId.set(p.phone ? `p:${p.phone}` : `n:${String(p.name).toLowerCase()}`, p.id);
}
const partyRows = [...partySeed.entries()].filter(([k]) => !partyId.has(k)).map(([, v]) => ({
  shop_id: SHOP, name: v.name, phone: v.phone,
  kind: v.kinds.size > 1 ? 'both' : [...v.kinds][0],
  is_legacy: true
}));
for (let i = 0; i < partyRows.length; i += 200) {
  const rows = await insert('parties', partyRows.slice(i, i + 200));
  for (const r of rows) partyId.set(r.phone ? `p:${r.phone}` : `n:${String(r.name).toLowerCase()}`, r.id);
}
const noPhone = partyRows.filter((p) => !p.phone).length;
console.log(`Parties: ${partyId.size} (${noPhone} without a phone, flagged legacy)`);

// ---------------------------------------------------------------------------
// 5b. Map each document to the credit record the old system raised for it.
//
// Deriving the credit as (total - cash paid) was wrong: the old system kept a
// separate credits / supplierCredits row carrying its OWN party and amount, and
// payments were recorded against that row. Reconstructing it arithmetically
// produced bills against the wrong party, so payments could not allocate and
// the payable stayed high. Those records link back by billId or txId, so the
// authoritative amount and party are used instead.
// ---------------------------------------------------------------------------
const creditForDoc = new Map();
function indexCredits(list, kind) {
  for (const c of list || []) {
    const amount = Number(c.total || 0);
    const entry = { kind, amount, initialPaid: Number(c.paid || 0),
                    name: norm(c.customerName || c.supplierName),
                    phone: norm(c.customerPhone || c.supplierPhone),
                    date: c.date, id: String(c.id) };
    const docType = kind === 'customer' ? 'sale' : 'purchase';
    if (c.billId) creditForDoc.set(`bill:${c.billId}:${docType}`, entry);
    for (const tid of (c.txIds || [c.txId])) if (tid) creditForDoc.set(`single:${tid}`, entry);
  }
}
indexCredits(data.credits, 'customer');
indexCredits(data.supplierCredits, 'supplier');
console.log(`Credit records linked to documents: ${creditForDoc.size}`);

const overpaid = [];
const unattributed = [];
let unknownPartyId = null;

// ---------------------------------------------------------------------------
// 5c. Historical sale returns that were not paid back in cash.
//
// THESE USED TO BE FOLDED INTO THE BILL THEY CAME FROM. THEY ARE NOT ANY MORE.
//
// The old app settled such a return by shrinking the original bill - the sold
// quantities came down and so did the total. This file copied that, because
// replaying them as standalone credit notes left Monir Uncle's bill 1,602.00
// higher than the old book showed while the same 1,602.00 also sat there as
// money to refund. Counted separately, he appeared to owe more and be owed
// more than he was.
//
// TWO THINGS HAVE CHANGED SINCE, AND BETWEEN THEM THE REASON IS GONE:
//
//   * the bill is no longer taken from the old credit record. It is derived as
//     total - cash (see "The RECORDED CASH is authoritative" below), so a full
//     sale raises a full receivable and nothing is pre-reduced.
//   * 58_due_is_netted_per_party.sql nets a party's two sides into one balance.
//     The receivable and the credit note no longer stand side by side being
//     added up; they cancel, which is what the old book was doing by hand.
//
// So the arithmetic now lands in the same place either way:
//
//     full sale 6,262.59 - cash 2,950.00 = receivable 3,312.59
//     credit note                        =    payable 1,598.51
//     netted per party                   =            1,714.08
//
// and 1,714.08 is exactly what folding produced. Same balance, and the history
// survives: the bill still says what was sold on the 9th, and the return still
// exists on the 19th instead of vanishing into the document it reversed.
//
// Cash refunds always went through post_return() and are unaffected.
// ---------------------------------------------------------------------------
const foldedSaleReturns = new Map();   // kept empty: nothing is folded any more
const foldedReturnIds = new Set();

// ---------------------------------------------------------------------------
// 6. Replay every document in date order
// ---------------------------------------------------------------------------
const lineIdCache = new Map();     // old tx id -> new sale_line id
let posted = 0, skipped = 0, loanCount = 0;
const failures = [];

function baseUnitName(legacyProductId) {
  const p = (data.products || []).find((x) => String(x.id) === String(legacyProductId));
  return upper(p?.unit);
}
function lineFor(t) {
  const foldedQty = t.type === 'sale' ? Number(foldedSaleReturns.get(String(t.id)) || 0) : 0;
  const pid = prodId.get(String(t.productId));
  const entryUnit = upper(t.entryUnit);
  const isRealConversion = entryUnit && entryUnit !== baseUnitName(t.productId);
  const uid = isRealConversion ? unitId.get(entryUnit) : prodBaseUnit.get(String(t.productId));
  const qtyBase = Math.max(0, q3(Number(t.qty) - foldedQty));
  const qtyEntered = isRealConversion && t.entryQty != null
    ? Math.max(0, q3(Number(t.entryQty) - (foldedQty / Number(t.entryFactor || 1))))
    : qtyBase;
  return {
    product_id: pid, unit_id: uid,
    qty_entered: qtyEntered,
    unit_price: Number(t.price || 0),
    // lineDiscount is NOT subtracted: in the old data `price` is already the net
    // unit price and `total` == qty x price. lineDiscount records how much was
    // taken off the LIST price, so applying it here would discount twice.
    line_discount: 0
  };
}

// HISTORY IS REPLAYED, NOT RE-JUDGED.
//
// 45-49 gave purchases, expenses, payments out, capital withdrawal and cash
// refunds the same insufficient-cash refusal withdrawals have always had. The
// old app had no such rule, so the real books contain days where the drawer
// went below zero - and those days must import exactly as they stand. 50 gives
// all five the allow_negative flag 23 gave withdrawals; it is honoured only for
// service_role, so the guard stays fully in force for anyone typing into the
// app.
for (const [key, lines] of ordered) {
  const head = lines[0];
  const type = head.type;
  const date = String(head.date).slice(0, 10);
  const idem = `import:${key}`;

  try {
    if (type === 'capital-in' || type === 'capital-out') {
      for (const l of lines) {
        // financial.js line 112 filters these out: capitalInRaw excludes
        // t.seedOpening. They are the money the opening-cash figure already
        // stands for, so posting them would count it twice.
        if (l.seedOpening) { skipped++; continue; }

        // A LOAN IS BORROWED, NOT INVESTED, AND THE DIFFERENCE IS A DEBT.
        //
        // The old app records both as a capital-in row and tells them apart by
        // capitalSource. This import read only the cash and posted every one of
        // them as an owner investment, so the money arrived and the obligation
        // did not: the loans table stayed empty and the Loan Due card had
        // nothing to show. A shopkeeper who owes 20,061 to Abbu was being shown
        // a clean slate, which is the most expensive kind of wrong.
        //
        // post_loan writes the cash itself and raises the payable, so it
        // REPLACES the capital movement rather than joining it - posting both
        // would count the money twice.
        if (type === 'capital-in' && norm(l.capitalSource) === 'loan') {
          const lname  = norm(l.loanName);
          const lphone = norm(l.loanPhone);
          const lender = partyId.get(PHONE.test(lphone) ? `p:${lphone}` : `n:${lname.toLowerCase()}`);
          if (!lender) {
            // Loudly, not quietly: a loan with nobody to owe it to is worse
            // than a loan that failed to import.
            failures.push({ key: `loan:${l.id}`, why: `lender "${lname || lphone}" has no party` });
            continue;
          }
          await rpc('post_loan', { p_shop: SHOP, p_payload: {
            idempotency_key: `import:loan:${l.id}`,
            business_date: date, occurred_at: l.date,
            party_id: lender,
            lender_name: lname || lphone,
            lender_phone: PHONE.test(lphone) ? lphone : null,
            principal: Number(l.total || l.cashPaid || 0),
            due_date: norm(l.loanDueDate) || null,
            purpose: norm(l.reason)
          }});
          loanCount++;
          continue;
        }

        await rpc('post_capital_movement', { p_shop: SHOP, p_payload: {
          allow_negative: true,
          idempotency_key: `import:capital:${l.id}`,
          business_date: date, occurred_at: l.date,
          kind: type === 'capital-in' ? 'in' : 'out',
          amount: Number(l.total || l.cashPaid || 0),
          note: norm(l.reason) || norm(l.capitalSource)
        }});
      }
    } else if (type === 'adjustment') {
      for (const l of lines) {
        await rpc('post_adjustment', { p_shop: SHOP, p_payload: {
          idempotency_key: `import:adj:${l.id}`,
          business_date: date, occurred_at: l.date,
          kind: norm(l.adjustmentType) === 'damage' ? 'damage' : 'correction_out',
          product_id: prodId.get(String(l.productId)),
          qty_entered: Number(l.qty), note: norm(l.reason)
        }});
      }
    } else if (type === 'return') {
      // Returns need the new sale/purchase line they reverse. Resolved lazily
      // because only a handful of documents have any.
      for (const l of lines) {
        if (foldedReturnIds.has(String(l.id))) { skipped++; continue; }
        const origId = String(l.linkedTxId || '');
        const origLine = lineIdCache.get(origId);
        if (!origLine) { skipped++; failures.push({ key, why: `return ${l.id} has no resolvable original line (${origId})` }); continue; }
        await rpc('post_return', { p_shop: SHOP, p_payload: {
          allow_negative: true,
          idempotency_key: `import:ret:${l.id}`,
          business_date: date, occurred_at: l.date,
          kind: l.returnType === 'purchase-return' ? 'purchase_return' : 'sale_return',
          party_id: partyId.get(`p:${norm(l.customerPhone)}`) ?? partyId.get(`n:${norm(l.customer).toLowerCase()}`) ?? null,
          ...(l.returnType === 'purchase-return'
              ? { original_purchase_id: origLine.docId }
              : { original_sale_id: origLine.docId }),
          refund_cash: Number(l.cashPaid || 0),
          // GIVE BACK WHAT WAS CHARGED, NOT WHAT WAS ASKED.
          //
          // A return row carries both: `price` is the list price the item was
          // advertised at, `total` is what this customer was actually billed for
          // those units after the bill's discount was spread across the lines.
          // Refunding at the list price hands back money that was never taken -
          // 3.49 across four lines of one bill here, which is small only because
          // the discounts were. On a bill discounted by a thousand it would be a
          // thousand.
          //
          // post_return multiplies qty by unit_price to get the credit note, so
          // the charged RATE is what belongs here. `price` remains the fallback
          // for the rows that carry no total.
          lines: [{
            original_line_id: origLine.lineId,
            qty_base: Number(l.qty),
            unit_price: Number(l.qty) > 0 && l.total != null
              ? Number(l.total) / Number(l.qty)
              : Number(l.price || 0)
          }]
        }});
      }
    } else if (type === 'sale' || type === 'purchase') {
      // Compute the document total exactly as the database will. In the old
      // data, this is already the charged amount: bill-level discounts were
      // spread into each line's stored price before the transaction was saved.
      const gross = lines.reduce((s, l) => {
        const foldedQty = type === 'sale' ? Number(foldedSaleReturns.get(String(l.id)) || 0) : 0;
        const qty = Math.max(0, q3(Number(l.qty || 0) - foldedQty));
        const price4 = Math.round(Number(l.price || 0) * 10000) / 10000;   // numeric(18,4)
        return s + Math.round(qty * price4 * 100) / 100;
      }, 0);
      // A STALE HEADER IS NOT A DISCOUNT, AND NOT A PAYMENT EITHER.
      //
      // The old app writes billGrossTotal / billNetTotal / billPaidTotal onto
      // every line of a bill and then never touches them again. Edit a line
      // afterwards - change a quantity, delete one - and those three figures
      // still describe the bill as it was first saved. Eleven documents in the
      // first real shop were in exactly that state.
      //
      // The cash comes from the lines for the same reason. billPaidTotal counts
      // money against lines that may since have been deleted; the surviving
      // lines carry what was actually paid against what actually remains.
      // THE DISCOUNT IS ALREADY IN THE PRICES. TAKING IT OFF AGAIN TAKES IT TWICE.
      //
      // The old app does not hold a bill discount to one side; it spreads it
      // across the lines and stores the reduced rate on each one. A line that
      // lists at 45 and was discounted to 43.88 is written down as 43.88, with
      // the 1.12 recorded beside it as lineDiscount. So the line totals ALREADY
      // add up to what the customer was charged.
      //
      // Counted across the shop's whole history: of the 26 bills carrying a
      // discount, 23 have line prices that add up to billNetTotal and NOT ONE
      // adds up to billGrossTotal. The remaining three have headers that no
      // longer match their own lines at all - bills edited after saving, which
      // leaves all three header figures describing a document that no longer
      // exists.
      //
      // Subtracting billNetTotal on top of that charged a discount twice. It
      // only ever bit on one bill, by 2.59 - because on the 23 honest ones the
      // subtraction came to nothing - and on that one it was not a discount at
      // all but a stale header, and it left a customer owing 180.90 where his
      // shopkeeper's book says 183.49.
      const paid = Math.round(lines.reduce((s, l) => s + Number(l.cashPaid || 0), 0) * 100) / 100;
      const discount = 0;
      const net = gross;

      // The credit record, when one exists, is authoritative for both the party
      // and the amount owed.
      const credit = creditForDoc.get(key);
      const partyOf = (name, phone) => partyId.get(
        PHONE.test(norm(phone)) ? `p:${norm(phone)}` : `n:${norm(name).toLowerCase()}`) ?? null;

      const party = credit
        ? partyOf(credit.name, credit.phone)
        : (type === 'sale' ? partyOf(head.customer, head.customerPhone)
                           : partyOf(head.supplier, head.supplierPhone));

      // The RECORDED CASH is authoritative (your decision): money counted at the
      // counter is a hard fact, whereas the old app let the "due" figure drift
      // independently of it - in 40 of 68 credit sales the two did not add up to
      // the bill total. The amount owed is therefore derived as total - cash,
      // which is what the schema requires and what actually happened.
      //
      // The credit record is still used, but only for WHO the party is: that is
      // what fixed the supplier payable mapping.
      // Freight and labour on a purchase. Every line carries its OWN share in
      // both lineExtraCost and invoiceExtraCost - the second name is misleading,
      // it is not the document total - so the document figure is the sum. Taking
      // head.invoiceExtraCost read only the first line's share and lost the rest.
      const extraCost = type === 'purchase'
        ? Math.round(lines.reduce((s, l) =>
            s + Number(l.lineExtraCost ?? l.invoiceExtraCost ?? 0), 0) * 100) / 100
        : 0;
      // THE FREIGHT IS SENT ONCE, NOT ADDED TO THE CASH FIRST.
      //
      // Carrying and unloading are paid at the gate rather than put on the
      // supplier's account, and post_purchase already knows that: it writes
      // cash_paid + extra_cost to the ledger and owes the supplier for the
      // goods alone (28_extra_cost_is_cash.sql). Adding the freight into
      // cash_paid here as well made the database add it a second time - and
      // the cap it checks is against the GOODS, so a bill whose cash already
      // covered the goods was refused outright:
      //
      //   CASH_EXCEEDS_TOTAL: paid 22850.00 against goods of 22660.00
      //
      // Both bills carrying freight in this file failed that way, so nothing
      // was imported with the doubled figure - the guard caught it rather than
      // letting it through quietly, which is the whole reason it exists.
      //
      // cash_paid is now the money against the GOODS. extra_cost travels on its
      // own in the payload and the database adds it to the cash exactly once.
      let cash = Math.round(paid * 100) / 100;
      if (cash > net + 0.001) {
        overpaid.push({ key, date, type, recorded: cash, bill: net });
        cash = net;
      }
      cash = Math.min(cash, net);
      const stillOwed = Math.round((net - cash) * 100) / 100;

      let partyFinal = party;
      if (stillOwed > 0.01 && !partyFinal) {
        // The old app allowed an unpaid sale with no customer at all. Dropping
        // the debt would lose real money, so it is parked against a clearly
        // named legacy party for the owner to reassign.
        if (!unknownPartyId) {
          const [row] = await insert('parties', [{
            shop_id: SHOP, name: 'Unknown (pre-migration)', phone: null,
            kind: 'both', is_legacy: true }]);
          unknownPartyId = row.id;
          console.log('Created "Unknown (pre-migration)" party for unattributed debts');
        }
        partyFinal = unknownPartyId;
        unattributed.push({ key, date, type, amount: stillOwed });
      }

      const payload = {
        idempotency_key: idem,
        business_date: date, occurred_at: head.date,
        party_id: partyFinal,
        bill_discount: discount,
        cash_paid: cash,
        note: norm(head.reason),
        lines: lines.map(lineFor).filter((l) => Number(l.qty_entered) > 0)
      };
      if (type === 'purchase') {
        payload.extra_cost = extraCost;
        payload.allow_negative = true;
      }

      const res = await rpc(type === 'sale' ? 'post_sale' : 'post_purchase', { p_shop: SHOP, p_payload: payload });
      const docId = res.sale_id || res.purchase_id;

      // Remember line ids only when a later return refers to this document.
      if (txs.some((t) => t.type === 'return' && lines.some((l) => String(l.id) === String(t.linkedTxId)))) {
        const tbl = type === 'sale' ? 'sale_lines' : 'purchase_lines';
        const col = type === 'sale' ? 'sale_id' : 'purchase_id';
        const got = await select(tbl, `${col}=eq.${docId}&select=id,line_no&order=line_no`);
        got.forEach((row, i) => { if (lines[i]) lineIdCache.set(String(lines[i].id), { docId, lineId: row.id }); });
      }
    }
    posted++;
    if (posted % 100 === 0) console.log(`  … ${posted}/${ordered.length} documents`);
  } catch (e) {
    failures.push({ key, date, type, why: e.message });
    if (failures.length > 20) {
      console.error('\nToo many failures — stopping so the cause can be fixed.\n');
      break;
    }
  }
}

console.log(`\nDocuments posted: ${posted}, skipped: ${skipped}, failed: ${failures.length}`);
for (const f of failures.slice(0, 20)) console.log(`  ! ${f.date || ''} ${f.type || ''} ${f.key} — ${f.why}`);

// ---------------------------------------------------------------------------
// 7. Expenses and withdrawals
// ---------------------------------------------------------------------------
const byDate = (a, b) => String(a.date).localeCompare(String(b.date));
for (const e of [...(data.extraExpenses || [])].sort(byDate)) {
  try {
    await rpc('post_expense', { p_shop: SHOP, p_payload: {
      allow_negative: true,
      idempotency_key: `import:exp:${e.id}`,
      business_date: String(e.date).slice(0, 10), occurred_at: e.date,
      amount: Number(e.amount), note: norm(e.note)
    }});
  } catch (err) { failures.push({ key: `expense:${e.id}`, why: err.message }); }
}
// The old app let the drawer go negative, and some real withdrawals in the
// books are larger than the cash recorded that day. History is the fact, so it
// is imported exactly as it stands: allow_negative tells the database to skip
// the insufficient-cash guard for this replay only. The guard stays fully in
// force for anyone entering a withdrawal in the app.
for (const w of [...(data.cashWithdrawals || [])].sort(byDate)) {
  try {
    await rpc('post_cash_withdrawal', { p_shop: SHOP, p_payload: {
      idempotency_key: `import:wd:${w.id}`,
      business_date: String(w.date).slice(0, 10), occurred_at: w.date,
      amount: Number(w.amount), reason: norm(w.reason),
      allow_negative: true
    }});
  } catch (err) { failures.push({ key: `withdrawal:${w.id}`, why: err.message }); }
}
console.log(`Expenses: ${(data.extraExpenses || []).length}, withdrawals: ${(data.cashWithdrawals || []).length}`);

// ---------------------------------------------------------------------------
// NOT imported: credits.paid / supplierCredits.paid
//
// That figure is the cash taken at the counter, and it is ALREADY on the sale
// or purchase line as cashPaid - identical on all 38 credits that carry one.
// Recording it again as a payment booked the same money twice (BDT 46,605) and
// wrongly settled bills it had already been counted against.
//
// The app agrees: netCashDelta in calc/financial.js counts
// periodPaymentsReceived, which is the payments array only. The outstanding
// bill is total - paid, which is exactly what post_sale derives from
// net - cash_paid.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 8. Payments against credit. Allocation is done by record_payment,
//    oldest bill first.
// ---------------------------------------------------------------------------
const creditById = new Map((data.credits || []).map((c) => [String(c.id), c]));
const scById = new Map((data.supplierCredits || []).map((s) => [String(s.id), s]));
let payCount = 0;

// =========================================================================
// MONEY THE OLD APP STOPPED COUNTING
//
// The old app settles a return by shrinking the bill it came from. A customer
// who had already paid that bill in full was then, by its arithmetic,
// overpaying - so it quietly cut the payment down to fit and wrote what it had
// done in the payment's own note:
//
//     "Import adjusted overpayment from 350 to 221.36"
//
// The money did not stop existing. Here the bill is NOT shrunk - the return
// raises its own credit note, or is refunded in cash - so the full payment has
// somewhere to go again, and cutting it leaves the customer looking like a
// debtor for money they handed over. One customer was carrying 128.64 of debt
// for exactly that reason, on a bill his shopkeeper knows is settled.
//
// RESTORED ONLY AS FAR AS THE BILL HAS ROOM. The other clipped payment belongs
// to a customer who noticed and simply entered the missing amount again;
// restoring the original on top of that would have him paying 392 twice. So the
// room is worked out first - what the bill really needs, less what is already
// recorded against it - and the payment grows into that and no further.
//
// What the bill really needs is its own imported total plus any return that was
// handed back in CASH: cash out of the drawer settles nothing on the bill, so
// the customer still owes the whole of it. Non-cash historical returns have
// already been folded into that imported total above.
// =========================================================================
const CLIPPED = /adjusted overpayment from [^0-9]*([\d,]+(?:\.\d+)?) to /i;

const cashBackOnCredit = new Map();   // creditId -> cash handed back on its bill
{
  const creditOfBill = new Map(), creditOfTx = new Map();
  for (const c of data.credits || []) {
    if (c.billId != null && c.billId !== '') creditOfBill.set(String(c.billId), String(c.id));
    for (const t of (c.txIds || [c.txId])) if (t != null) creditOfTx.set(String(t), String(c.id));
  }
  for (const t of txs) {
    if (t.type !== 'return' || t.returnType === 'purchase-return') continue;
    const cash = Number(t.cashPaid || 0);
    if (!(cash > 0)) continue;
    const cid = creditOfBill.get(String(t.sourceBillId)) ?? creditOfTx.get(String(t.linkedTxId));
    if (!cid) continue;
    cashBackOnCredit.set(cid, r2((cashBackOnCredit.get(cid) || 0) + cash));
  }
}

const paidOnCredit = new Map();       // creditId -> everything already recorded
for (const c of data.credits || []) paidOnCredit.set(String(c.id), r2(Number(c.paid || 0)));
for (const p of data.payments || []) {
  const k = String(p.creditId);
  paidOnCredit.set(k, r2((paidOnCredit.get(k) || 0) + Number(p.amount || 0)));
}

let restoredCount = 0, restoredAmount = 0;

for (const p of data.payments || []) {
  const c = creditById.get(String(p.creditId));
  if (!c) continue;
  const key = PHONE.test(norm(c.customerPhone)) ? `p:${norm(c.customerPhone)}` : `n:${norm(c.customerName).toLowerCase()}`;
  const party = partyId.get(key);
  if (!party) { failures.push({ key: `payment:${p.id}`, why: 'no party' }); continue; }

  let amount = Number(p.amount);
  const clip = CLIPPED.exec(String(p.note || ''));
  if (clip) {
    const was    = Number(clip[1].replace(/,/g, ''));
    const needs  = r2(Number(c.total || 0) + (cashBackOnCredit.get(String(c.id)) || 0));
    const room   = r2(needs - (paidOnCredit.get(String(c.id)) || 0));
    const restored = Math.min(was, r2(amount + Math.max(0, room)));
    if (restored > amount + 0.004) {
      restoredCount++;
      restoredAmount = r2(restoredAmount + (restored - amount));
      amount = restored;
    }
  }

  try {
    await rpc('record_payment', { p_shop: SHOP, p_payload: {
      idempotency_key: `import:pay:${p.id}`,
      business_date: String(p.date).slice(0, 10), occurred_at: p.date,
      party_id: party, direction: 'in', amount
    }});
    payCount++;
  } catch (err) { failures.push({ key: `payment:${p.id}`, why: err.message }); }
}
if (restoredCount) {
  console.log(`Payments the old app had cut back, restored: ${restoredCount} (${restoredAmount.toFixed(2)})`);
}
for (const p of data.supplierPayments || []) {
  const s = scById.get(String(p.scId));
  if (!s) continue;
  const key = PHONE.test(norm(s.supplierPhone)) ? `p:${norm(s.supplierPhone)}` : `n:${norm(s.supplierName).toLowerCase()}`;
  const party = partyId.get(key);
  if (!party) { failures.push({ key: `spayment:${p.id}`, why: 'no party' }); continue; }
  try {
    await rpc('record_payment', { p_shop: SHOP, p_payload: {
      allow_negative: true,
      idempotency_key: `import:spay:${p.id}`,
      business_date: String(p.date).slice(0, 10), occurred_at: p.date,
      party_id: party, direction: 'out', amount: Number(p.amount)
    }});
    payCount++;
  } catch (err) { failures.push({ key: `spayment:${p.id}`, why: err.message }); }
}
// A REPAYMENT IS A PAYMENT TO THE LENDER.
// post_loan raised a payable against the lender's party, so record_payment
// allocates against it exactly as it does for a supplier bill - there is no
// separate repayment call and none is needed. loanTxId names the capital-in row
// the money was borrowed on, which is how the lender is found.
const lenderOfLoanTx = new Map();
for (const t of txs) {
  if (t.type === 'capital-in' && norm(t.capitalSource) === 'loan') {
    const lname = norm(t.loanName), lphone = norm(t.loanPhone);
    lenderOfLoanTx.set(String(t.id),
      partyId.get(PHONE.test(lphone) ? `p:${lphone}` : `n:${lname.toLowerCase()}`) ?? null);
  }
}
for (const p of data.loanPayments || []) {
  const party = lenderOfLoanTx.get(String(p.loanTxId));
  if (!party) { failures.push({ key: `loanpay:${p.id}`, why: 'no lender for loanTxId ' + p.loanTxId }); continue; }
  try {
    await rpc('record_payment', { p_shop: SHOP, p_payload: {
      allow_negative: true,
      idempotency_key: `import:loanpay:${p.id}`,
      business_date: String(p.date).slice(0, 10), occurred_at: p.date,
      party_id: party, direction: 'out', amount: Number(p.amount)
    }});
    payCount++;
  } catch (err) { failures.push({ key: `loanpay:${p.id}`, why: err.message }); }
}

console.log(`Payments recorded: ${payCount}`);
console.log(`Loans recorded: ${loanCount}`);

if (unattributed.length) {
  console.log(`
${unattributed.length} unpaid bill(s) had no customer recorded - parked on "Unknown (pre-migration)":`);
  for (const u of unattributed) console.log(`  ${u.date} ${u.type} ${money(u.amount)}`);
}

if (overpaid.length) {
  console.log(`
${overpaid.length} bill(s) recorded MORE money than was owed - capped at the bill total:`);
  let lost = 0;
  for (const o of overpaid) {
    lost += o.recorded - o.bill;
    console.log(`  ${o.date} ${o.type.padEnd(8)} recorded ${money(o.recorded)} against ${money(o.bill)}  (+${money(o.recorded - o.bill)})`);
  }
  console.log(`  total excess excluded: ${money(lost)} - these were data-entry errors in the old app, which had no constraint.`);
}

// ---------------------------------------------------------------------------
// 9. Reconciliation against the baseline
// ---------------------------------------------------------------------------
console.log('\n============================ RECONCILIATION ============================');
const due    = await select('v_due_totals',  `shop_id=eq.${SHOP}&select=*`);
const stock  = await select('v_product_stock', `shop_id=eq.${SHOP}&select=qty,stock_value`);
const recon  = await select('v_stock_reconciliation', `shop_id=eq.${SHOP}&select=product_id`);
const months = await select('v_monthly_trading', `shop_id=eq.${SHOP}&select=*&order=month`);

const withStock = stock.filter((s) => Math.abs(Number(s.qty)) > 0.001).length;
const negative  = stock.filter((s) => Number(s.qty) < -0.001).length;
const stockValue = stock.reduce((s, r) => s + Number(r.stock_value || 0), 0);

const row = (label, actual, expected) => {
  const ok = expected == null || Math.abs(Number(actual) - Number(expected)) < 0.5;
  console.log(`  ${ok ? 'ok  ' : 'DIFF'} ${label.padEnd(26)} ${String(money(actual)).padStart(14)}` +
              (expected != null ? `   expected ${money(expected)}` : ''));
};
const sumOf = (list, f) => (list || []).reduce((s, x) => s + Number(f(x) || 0), 0);
const expCustomer = sumOf(data.credits, (c) => c.total)
                  - sumOf(data.credits, (c) => c.paid)
                  - sumOf(data.payments, (p) => p.amount);
const expSupplier = sumOf(data.supplierCredits, (c) => c.total)
                  - sumOf(data.supplierCredits, (c) => c.paid)
                  - sumOf(data.supplierPayments, (p) => p.amount);
// Not compared against the old stored figures: those are what we decided NOT to
// trust. Due is now derived as bill total minus cash actually received.
row('customer due (derived)', due[0]?.total_receivable ?? 0, null);
row('supplier due (derived)', due[0]?.total_payable ?? 0, null);
console.log(`       old app reported            ${String(money(Math.round(expCustomer * 100) / 100)).padStart(14)} / ${money(Math.round(expSupplier * 100) / 100)}`);
console.log(`  ${withStock === 288 ? 'ok  ' : 'DIFF'} products holding stock    ${String(withStock).padStart(14)}   expected 288`);
console.log(`  ${negative === 0 ? 'ok  ' : 'DIFF'} negative stock            ${String(negative).padStart(14)}   expected 0`);
console.log(`  ${recon.length === 0 ? 'ok  ' : 'DIFF'} ledger vs lots mismatch   ${String(recon.length).padStart(14)}   expected 0`);
console.log(`       stock value (FIFO)         ${String(money(stockValue)).padStart(14)}`);

console.log('\n  month      net revenue         cogs   gross profit');
for (const m of months) {
  console.log(`  ${String(m.month).slice(0, 7)}  ${money(m.net_revenue).padStart(12)} ${money(m.cogs).padStart(12)} ${money(m.gross_profit).padStart(14)}`);
}
console.log(`\n  shop id: ${SHOP}`);
if (failures.length) {
  console.log('\n  failures:');
  for (const f of failures) console.log(`    ! ${f.key} — ${f.why}`);
}
console.log(failures.length
  ? `\n  ${failures.length} item(s) failed — fix and re-run; imported documents are skipped automatically.\n`
  : '\n  No failures.\n');
