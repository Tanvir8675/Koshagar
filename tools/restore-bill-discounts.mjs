// Put the discount back on the historical bills — without moving a single taka.
//
// THE PROBLEM
//
// The old app spread a bill's discount across its lines and stored the REDUCED
// rate on each one, keeping the reduction beside it as lineDiscount:
//
//     listPrice 45.00   lineDiscount 1.12   price 43.88   total = qty x 43.88
//
// The import took `price` and `total` and set line_discount to 0, which was the
// right call for the money - the line totals already add up to what the customer
// was charged, and subtracting the discount again would have charged it twice
// (see the long note in import-to-supabase.mjs). But it lost the discount as a
// FACT. A customer holding a slip that reads
//
//     Sub Total 6,071.00   Discount 151.00   Total 5,920.00
//
// gets a reprint that reads only 5,920.00, with no discount line at all, and no
// way to see the 151 they were given.
//
// THE FIX
//
// sale_lines.line_total is a generated column:
//
//     round(qty_base * unit_price, 2) - line_discount
//
// So the list price goes in unit_price and the reduction goes in line_discount,
// and line_total comes out at exactly the figure it already holds. This is not
// a new convention: write-shop.js already writes purchases this way, for the
// same reason and using the same column.
//
// NOTHING THAT IS MONEY MOVES, and that is checked rather than asserted:
//   * line_total is what every view and function reads - v_sale_totals,
//     profit_summary, party_bills, cash_ledger, FIFO cost. unit_price is read
//     by no money view or function in the whole schema; only two inspection
//     scripts print it.
//   * a refund is priced from total / qty, not from unit_price. index.html says
//     so where it builds the return: "THE RATE THE SCREEN SHOWED, NOT THE ONE ON
//     THE ORIGINAL BILL." So restoring the list price cannot inflate a refund.
//   * every proposed row is rejected unless round(qty x list) - discount equals
//     the stored line_total to the paisa.
//
// WHAT IS DELIBERATELY LEFT ALONE
//   * sales.bill_discount stays 0. The discount is IN the lines; putting it in
//     the header too would subtract it a second time from revenue.
//   * lines the old app sold below list WITHOUT recording a discount (4 of
//     them). The old app did not call that a discount and neither will this.
//   * any document where even one line fails the arithmetic. A bill whose
//     Sub Total is only half restated is worse than one not restated at all.
//     One document is in this state - bill 1200000133, whose lines were edited
//     after saving.
//
// Usage:
//   node tools/restore-bill-discounts.mjs --file "import-data/shop-backup.json" --shop-id <uuid>
//   node tools/restore-bill-discounts.mjs --file "..." --shop-id <uuid> --apply
//
// Without --apply it writes nothing and prints what it would do.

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

const FILE = argOf('--file');
const SHOP = argOf('--shop-id');
const URL_BASE = process.env.SUPABASE_URL?.replace(/\/$/, '');
const SERVICE = process.env.SUPABASE_SERVICE_KEY;
if (!FILE)     throw new Error('--file is required');
if (!SHOP)     throw new Error('--shop-id is required');
if (!URL_BASE) throw new Error('SUPABASE_URL is required');
if (!SERVICE)  throw new Error('SUPABASE_SERVICE_KEY is required (only it may write history)');

const n  = (v) => Number(v || 0);
const r2 = (v) => Math.round(n(v) * 100) / 100;
const q3 = (v) => Math.round(n(v) * 1000) / 1000;
const money = (v) => r2(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };

async function selectAll(path) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${URL_BASE}/rest/v1${path}`, {
      headers: { ...H, Range: `${from}-${from + 999}`, Prefer: 'count=exact' }
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${path} - ${text.slice(0, 200)}`);
    const rows = JSON.parse(text);
    out.push(...rows);
    const total = Number((String(res.headers.get('content-range')).match(/\/(\d+)$/) || [])[1]);
    if (rows.length < 1000 || (Number.isFinite(total) && out.length >= total)) break;
  }
  return out;
}

async function patch(table, filter, body) {
  const res = await fetch(`${URL_BASE}/rest/v1/${table}?${filter}`, {
    method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify(body)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${table} - ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

// ---------------------------------------------------------------------------
// The old data, grouped into documents exactly as the import grouped it
// ---------------------------------------------------------------------------
const raw = JSON.parse(readFileSync(FILE, 'utf8'));
const old = raw.data || raw;
const txs = [...(old.transactions || [])].sort((a, b) =>
  String(a.date).localeCompare(String(b.date)) || n(a.id) - n(b.id));

const oldDocs = new Map();              // doc key -> old lines, in import order
for (const t of txs) {
  if (t.type !== 'sale') continue;
  const key = t.billId ? `bill:${t.billId}:sale` : `single:${t.id}`;
  if (!oldDocs.has(key)) oldDocs.set(key, []);
  oldDocs.get(key).push(t);
}

// ---------------------------------------------------------------------------
// The database: which sale is which old document, and what its lines hold now
// ---------------------------------------------------------------------------
const keys = await selectAll(
  `/idempotency_keys?shop_id=eq.${SHOP}&operation=eq.post_sale&key=like.import:*&select=key,result`);
const saleIdByDocKey = new Map();
for (const k of keys) {
  const docKey = String(k.key).replace(/^import:/, '');
  const saleId = k.result && k.result.sale_id;
  if (saleId) saleIdByDocKey.set(docKey, saleId);
}

const lines = await selectAll(
  `/sale_lines?shop_id=eq.${SHOP}&select=id,sale_id,line_no,product_id,qty_base,unit_price,line_discount,line_total&order=sale_id.asc,line_no.asc`);
const linesBySale = new Map();
for (const l of lines) {
  if (!linesBySale.has(l.sale_id)) linesBySale.set(l.sale_id, []);
  linesBySale.get(l.sale_id).push(l);
}
for (const [, ls] of linesBySale) ls.sort((a, b) => a.line_no - b.line_no);

const products = await selectAll(`/products?shop_id=eq.${SHOP}&select=id,legacy_id`);
const legacyOfProduct = new Map(products.map((p) => [String(p.id), String(p.legacy_id || '')]));

// ---------------------------------------------------------------------------
// Work out every change, and refuse anything that does not reconcile
// ---------------------------------------------------------------------------
const updates = [];
const skipped = [];
let docsTouched = 0, discountTotal = 0;

for (const [docKey, oldLines] of oldDocs) {
  if (!oldLines.some((t) => n(t.lineDiscount) > 0)) continue;   // nothing to restore

  const saleId = saleIdByDocKey.get(docKey);
  if (!saleId) { skipped.push({ docKey, why: 'this document was never imported' }); continue; }
  const newLines = linesBySale.get(saleId) || [];
  if (newLines.length !== oldLines.length) {
    skipped.push({ docKey, why: `line count differs (old ${oldLines.length}, new ${newLines.length})` });
    continue;
  }

  // Pair them up in order, then prove each pair really is the same line before
  // trusting the pairing at all.
  const proposed = [];
  let bad = null;
  for (let i = 0; i < oldLines.length; i++) {
    const o = oldLines[i], nw = newLines[i];
    if (legacyOfProduct.get(String(nw.product_id)) !== String(o.productId)) {
      bad = `line ${i + 1}: different product`; break;
    }
    if (Math.abs(q3(nw.qty_base) - q3(o.qty)) > 0.001) { bad = `line ${i + 1}: different quantity`; break; }
    if (Math.abs(r2(nw.line_total) - r2(o.total)) > 0.005) { bad = `line ${i + 1}: different total`; break; }

    const disc = r2(o.lineDiscount);
    if (!(disc > 0)) continue;                       // this line carries no discount
    const list = r2(o.listPrice || o.price);
    // The one rule that matters: the generated column must land on the number
    // it already holds.
    const rebuilt = r2(r2(q3(nw.qty_base) * list) - disc);
    if (Math.abs(rebuilt - r2(nw.line_total)) > 0.005) {
      bad = `line ${i + 1}: ${money(list)} x ${q3(nw.qty_base)} - ${money(disc)} = ${money(rebuilt)}, but the bill says ${money(nw.line_total)}`;
      break;
    }
    if (r2(nw.line_discount) === disc && r2(nw.unit_price) === list) continue;  // already done
    proposed.push({ id: nw.id, unit_price: list, line_discount: disc, was: r2(nw.unit_price), lineTotal: r2(nw.line_total) });
  }

  if (bad) { skipped.push({ docKey, why: bad }); continue; }
  if (!proposed.length) continue;
  docsTouched++;
  for (const p of proposed) { updates.push(p); discountTotal = r2(discountTotal + p.line_discount); }
}

// ---------------------------------------------------------------------------
// The same thing on the buying side.
//
// A purchase carries no lineDiscount in the old data; the distributor's discount
// shows as a `price` lower than `listPrice`. The old app's purchase report adds
// those gaps up and prints "Distributor Discount ... List 875,593 → Net
// 874,913.72". The new report shows nothing, because purchase_lines.line_discount
// is zero on every imported row.
//
// write-shop.js already writes new purchases the other way - list price in
// unit_price, the reduction in line_discount - and says why: "The shop still
// SELLS at 100 ... a sale screen quoting 85 invites a second 15% off". So this
// is not a new convention, it is the history catching up with the present.
//
// Only a price BELOW list counts. Three of the seven lines that differ were
// bought ABOVE list, which is not a discount and is left alone, and the total
// therefore comes out near the old app's figure without copying it: the old one
// added the negative gaps in too.
// ---------------------------------------------------------------------------
const pKeys = await selectAll(
  `/idempotency_keys?shop_id=eq.${SHOP}&operation=eq.post_purchase&key=like.import:*&select=key,result`);
const purchaseIdByDocKey = new Map();
for (const k of pKeys) {
  const docKey = String(k.key).replace(/^import:/, '');
  if (k.result && k.result.purchase_id) purchaseIdByDocKey.set(docKey, k.result.purchase_id);
}
const pLines = await selectAll(
  `/purchase_lines?shop_id=eq.${SHOP}&select=id,purchase_id,line_no,product_id,qty_base,unit_price,line_discount,line_total&order=purchase_id.asc,line_no.asc`);
const pLinesBy = new Map();
for (const l of pLines) {
  if (!pLinesBy.has(l.purchase_id)) pLinesBy.set(l.purchase_id, []);
  pLinesBy.get(l.purchase_id).push(l);
}
for (const [, ls] of pLinesBy) ls.sort((a, b) => a.line_no - b.line_no);

const oldPurchaseDocs = new Map();
for (const t of txs) {
  if (t.type !== 'purchase') continue;
  const key = t.billId ? `bill:${t.billId}:purchase` : `single:${t.id}`;
  if (!oldPurchaseDocs.has(key)) oldPurchaseDocs.set(key, []);
  oldPurchaseDocs.get(key).push(t);
}

const pUpdates = [];
let pDocs = 0, pTotal = 0;
for (const [docKey, oldLines] of oldPurchaseDocs) {
  if (!oldLines.some((t) => r2(t.listPrice) > r2(t.price))) continue;
  const id = purchaseIdByDocKey.get(docKey);
  if (!id) { skipped.push({ docKey, why: 'this purchase was never imported' }); continue; }
  const newLines = pLinesBy.get(id) || [];
  if (newLines.length !== oldLines.length) {
    skipped.push({ docKey, why: `line count differs (old ${oldLines.length}, new ${newLines.length})` });
    continue;
  }
  const proposed = [];
  let bad = null;
  for (let i = 0; i < oldLines.length; i++) {
    const o = oldLines[i], nw = newLines[i];
    if (legacyOfProduct.get(String(nw.product_id)) !== String(o.productId)) { bad = `line ${i + 1}: different product`; break; }
    if (Math.abs(q3(nw.qty_base) - q3(o.qty)) > 0.001)   { bad = `line ${i + 1}: different quantity`; break; }
    if (Math.abs(r2(nw.line_total) - r2(o.total)) > 0.005) { bad = `line ${i + 1}: different total`; break; }
    const list = r2(o.listPrice);
    if (!(list > r2(o.price))) continue;                 // bought at or above list
    const disc = r2(r2(q3(nw.qty_base) * list) - r2(nw.line_total));
    if (!(disc > 0)) continue;
    // The generated column must land back on the number it already holds.
    const rebuilt = r2(r2(q3(nw.qty_base) * list) - disc);
    if (Math.abs(rebuilt - r2(nw.line_total)) > 0.005) { bad = `line ${i + 1}: ${money(list)} x ${q3(nw.qty_base)} - ${money(disc)} does not return ${money(nw.line_total)}`; break; }
    if (r2(nw.line_discount) === disc && r2(nw.unit_price) === list) continue;
    proposed.push({ id: nw.id, table: 'purchase_lines', unit_price: list, line_discount: disc,
                    was: r2(nw.unit_price), lineTotal: r2(nw.line_total) });
  }
  if (bad) { skipped.push({ docKey, why: bad }); continue; }
  if (!proposed.length) continue;
  pDocs++;
  for (const p of proposed) { pUpdates.push(p); pTotal = r2(pTotal + p.line_discount); }
}

console.log('\n=========== DISCOUNTS TO RESTORE ===========');
console.log(`Sales     — documents ${docsTouched}, lines ${updates.length}, discount ${money(discountTotal)}`);
console.log(`Purchases — documents ${pDocs}, lines ${pUpdates.length}, discount ${money(pTotal)}`);
console.log(`Line totals that would move: 0 (every row is checked before it is listed)`);

if (skipped.length) {
  console.log('\nSkipped, and why:');
  for (const s of skipped) console.log(`  ${s.docKey}\n     ${s.why}`);
}

console.log('\nFirst rows:');
for (const u of updates.slice(0, 8)) {
  console.log(`  unit_price ${money(u.was)} -> ${money(u.unit_price)}   discount ${money(u.line_discount)}   line_total stays ${money(u.lineTotal)}`);
}

if (!APPLY) {
  console.log('\nDry run - nothing written. Re-run with --apply to write it.\n');
  process.exit(0);
}

let done = 0;
for (const u of [...updates, ...pUpdates]) {
  const rows = await patch(u.table || 'sale_lines', `id=eq.${u.id}&shop_id=eq.${SHOP}`,
    { unit_price: u.unit_price, line_discount: u.line_discount });
  const after = rows && rows[0];
  // The generated column is recomputed by the database, so this is the real
  // proof rather than the prediction: read back what it landed on.
  if (!after || Math.abs(r2(after.line_total) - u.lineTotal) > 0.005) {
    throw new Error(`STOPPED at line ${u.id}: line_total became ${money(after && after.line_total)} instead of ${money(u.lineTotal)}`);
  }
  done++;
}
console.log(`\nWritten: ${done} lines. Every line_total read back unchanged.\n`);
