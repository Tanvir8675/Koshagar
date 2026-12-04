// Audit artifact only. No network, credentials, production data or persistent DB.
// Run: node qa_output/erp-audit-2026-10-26.cjs
// Expected amounts below are independent paper-ledger arithmetic, not app helpers.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const testRequire = require('node:module').createRequire(path.resolve(__dirname,'../tests/package.json'));
const { PGlite } = testRequire('@electric-sql/pglite');
const { pgcrypto } = testRequire('@electric-sql/pglite/contrib/pgcrypto');
const root = path.resolve(__dirname, '..');
const date = '2026-10-26', prior = '2026-10-25'; // Stable fixture dates, not wall clock.
const owner = '10000000-0000-0000-0000-000000000001';
const viewer = '10000000-0000-0000-0000-000000000002';
const results = [];
let db;
const q = async (sql, args=[]) => (await db.query(sql,args)).rows;
// Six-decimal fixed-point comparison. Fixture monetary expectations are literal
// cents; quantities are thousandths. Do not use app rounding as the oracle.
const fixed = value => {
  const text=String(value), negative=text.startsWith('-');
  const [whole,fraction='']=text.replace(/^-/,'').split('.');
  return (negative?-1n:1n)*(BigInt(whole)*1000000n+BigInt(fraction.padEnd(6,'0').slice(0,6)));
};
function check(id, description, expected, actual, context={}) {
  const differences = {};
  for (const [key, value] of Object.entries(expected)) {
    if (typeof value === 'number') {
      if (!Number.isFinite(Number(actual[key])) || fixed(actual[key])!==fixed(value))
        differences[key] = { expected:value, actual:actual[key], difference:Number.isFinite(Number(actual[key]))?Number(fixed(actual[key])-fixed(value))/1000000:null };
    } else if (actual[key] !== value) differences[key] = {expected:value,actual:actual[key]};
  }
  results.push(structuredClone({id,description,status:Object.keys(differences).length?'FAIL':'PASS',...context,expected,actual,differences}));
}
async function asUser(uid, fn) {
  await db.exec('set role authenticated');
  await q("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false)",[uid]);
  try { return await fn(); }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','',false)"); }
}
async function rpc(fn, s, payload, uid=owner) {
  return asUser(uid,async()=> (await q(`select ${fn}($1::uuid,$2::jsonb) as result`,[s.id,JSON.stringify({business_date:date,...payload})]))[0].result);
}
async function reverse(s,type,id) {
  return asUser(owner,()=>q('select reverse_document($1,$2,$3,$4)',[s.id,type,id,'Disposable audit reversal']));
}
async function edit(s,type,id,payload) {
  return asUser(owner,async()=> (await q('select edit_document($1,$2,$3,$4::jsonb,$5) as result',
    [s.id,type,id,JSON.stringify({business_date:date,...payload}),'Disposable audit correction']))[0].result);
}
async function shop(name,{stock=20,cash=1000}={}) {
  const id = (await q('insert into shops(name) values($1) returning id',['AUDIT '+name]))[0].id;
  await q('select seed_new_shop($1)',[id]);
  await q("insert into shop_members(shop_id,user_id,role) values($1,$2,'owner')",[id,owner]);
  const unit = (await q("select id from units where shop_id=$1 and name='PIECE'",[id]))[0].id;
  const product = (await q("insert into products(shop_id,name,base_unit_id) values($1,'Audit product',$2) returning id",[id,unit]))[0].id;
  const party = (await q("insert into parties(shop_id,name,phone,kind) values($1,'Audit party','01700000001','both') returning id",[id]))[0].id;
  const account = (await q('select id from cash_accounts where shop_id=$1 and is_default',[id]))[0].id;
  await q('insert into opening_cash(shop_id,cash_account_id,business_date,amount) values($1,$2,$3,$4)',[id,account,prior,cash]);
  const s={id,unit,product,party,account};
  if(stock) await rpc('post_adjustment',s,{kind:'opening',product_id:product,qty_entered:stock,unit_cost:10,business_date:prior});
  return s;
}
const line=(s,qty,price,extra={})=>({product_id:s.product,unit_id:s.unit,qty_entered:qty,unit_price:price,...extra});
const sale=(s,qty,price,paid=0,extra={})=>rpc('post_sale',s,{party_id:s.party,lines:[line(s,qty,price)],cash_paid:paid,...extra});
const purchase=(s,qty,price,paid=0,extra={})=>rpc('post_purchase',s,{party_id:s.party,lines:[line(s,qty,price)],cash_paid:paid,...extra});
const payment=(s,amount,direction,extra={})=>rpc('record_payment',s,{party_id:s.party,amount,direction,party_side:direction==='in'?'customer':'supplier',...extra});
async function ret(s,kind,doc,qty,refund=0) {
  const table=kind==='sale_return'?'sale_lines':'purchase_lines', key=kind==='sale_return'?'sale_id':'purchase_id';
  const ln=(await q(`select id from ${table} where ${key}=$1 order by line_no`,[doc]))[0].id;
  return rpc('post_return',s,{kind,refund_cash:refund,lines:[{original_line_id:ln,qty_base:qty}]});
}
async function state(s,day=date) {
  const rows=await q(`select
    (select coalesce(sum(qty),0) from v_product_stock where shop_id=$1) as qty,
    (select coalesce(sum(stock_value),0) from v_product_stock where shop_id=$1) as value,
    cash_balance_as_of($1,$2,$3) as cash,
    d.customer_receivable as customer_due,d.supplier_payable as supplier_due,
    d.owed_to_customers as customer_refund,d.owed_by_suppliers as supplier_credit,
    p.net_revenue as revenue,p.net_cost as cogs,p.profit,
    p.profit-(select coalesce(sum(amount),0) from expenses where shop_id=$1 and status='posted' and business_date between $4 and $3) as net_profit
    from dues_on($1,$3) d cross join profit_summary($1,$4,$3) p`,[s.id,s.account,day,prior]);
  return Object.fromEntries(Object.entries(rows[0]).map(([k,v])=>[k,Number(v)]));
}
const expected=(changes={})=>({qty:20,value:200,cash:1000,customer_due:0,supplier_due:0,customer_refund:0,supplier_credit:0,revenue:0,cogs:0,profit:0,net_profit:0,...changes});
async function recordCounts(s) {
  const tables=['sales','sale_lines','purchases','purchase_lines','returns','return_lines','payments','payment_allocations','party_bills','party_bill_offsets','cash_ledger','inventory_movements','stock_lots','stock_lot_consumption','document_edits','document_reversals','audit_log'];
  return q(tables.map(t=>`select '${t}' as table_name,count(*)::int as count from ${t} where shop_id=$1`).join(' union all '),[s.id]);
}
async function rejected(id,description,s,operation,pattern) {
  const before=await state(s), countsBefore=await recordCounts(s); let error='';
  try { await operation(); } catch(e) { error=e.message; }
  const after=await state(s);
  const countsAfter=await recordCounts(s);
  check(id,description,{rejected:true,unchanged:true,unchanged_records:true},{rejected:!!error&&(!pattern||pattern.test(error)),unchanged:JSON.stringify(before)===JSON.stringify(after),unchanged_records:JSON.stringify(countsBefore)===JSON.stringify(countsAfter),error},{before,after,countsBefore,countsAfter});
}
async function scenario(name,fn) {
  try { await fn(); }
  catch(e) { results.push({id:name,status:'ERROR',error:e.message,where:e.where||'',stack:e.stack}); }
}
async function main() {
  db=new PGlite({extensions:{pgcrypto}});
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role',true),'') $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;
    grant usage on schema public,auth to anon,authenticated,service_role;`);
  const migrationDir=path.join(root,'db/postgres');
  const migrations=fs.readdirSync(migrationDir).filter(f=>/^\d\d_/.test(f)&&Number(f.slice(0,2))<=79).sort();
  for(const f of migrations) await db.exec(fs.readFileSync(path.join(migrationDir,f),'utf8'));
  await q("insert into auth.users(id,email,raw_user_meta_data) values($1,'audit-owner@example.invalid','{\"username\":\"audit_owner\"}'),($2,'audit-viewer@example.invalid','{\"username\":\"audit_viewer\"}')",[owner,viewer]);
  await scenario('S01',async()=>{
    const s=await shop('cash sale'); const a=await sale(s,5,20,100);
    check('S01','Full cash sale: 5×20=100, COGS 5×10=50',expected({qty:15,value:150,cash:1100,revenue:100,cogs:50,profit:50,net_profit:50}),await state(s),{invoice:a});
    await ret(s,'sale_return',a.sale_id,2,40);
    check('S02','Paid sale then refund 2×20=40; stock +2, COGS -20',expected({qty:17,value:170,cash:1060,revenue:60,cogs:30,profit:30,net_profit:30}),await state(s));
  });
  await scenario('S03',async()=>{
    const s=await shop('credit sale'); const a=await sale(s,5,20);
    check('S03','Credit sale 100; no cash receipt',expected({qty:15,value:150,customer_due:100,revenue:100,cogs:50,profit:50,net_profit:50}),await state(s));
    await payment(s,40,'in'); const p=await payment(s,20,'in');
    check('S04','100 - 40 - 20 = 40 receivable',expected({qty:15,value:150,cash:1060,customer_due:40,revenue:100,cogs:50,profit:50,net_profit:50}),await state(s));
    await rejected('S05','Editing a sale after multiple receipts must preserve dependency guard',s,()=>edit(s,'sale',a.sale_id,{party_id:s.party,lines:[line(s,4,20)],cash_paid:0}),/HAS_PAYMENTS/);
    await rejected('S06','Cancel a bill with posted allocations: reject atomically',s,()=>reverse(s,'sale',a.sale_id),/PAYMENT|SETTLED/);
    await reverse(s,'payment',p.payment_id);
    check('S07','Reverse receipt 20: cash -20, due +20',expected({qty:15,value:150,cash:1040,customer_due:60,revenue:100,cogs:50,profit:50,net_profit:50}),await state(s));
    await ret(s,'sale_return',a.sale_id,1);
    check('S08','Return credit 20 after receipt 40: 100 - 40 - 20 = 40 due',expected({qty:16,value:160,cash:1040,customer_due:40,revenue:80,cogs:40,profit:40,net_profit:40}),await state(s));
  });
  await scenario('S09',async()=>{
    const s=await shop('credit purchase',{stock:0}); const p=await purchase(s,10,10);
    check('S09','Credit purchase 10×10=100',expected({qty:10,value:100,supplier_due:100}),await state(s));
    await ret(s,'purchase_return',p.purchase_id,2);
    check('S10','Purchase return before payment: 100 - 20 = 80 payable',expected({qty:8,value:80,supplier_due:80}),await state(s));
  });
  await scenario('S11',async()=>{
    const s=await shop('partial purchase',{stock:0,cash:20000}); const p=await purchase(s,100,100,6000);
    check('S11','10000 purchase; pay 6000: due 4000',expected({qty:100,value:10000,cash:14000,supplier_due:4000}),await state(s));
    await payment(s,2000,'out');
    check('S12','10000 - 6000 - 2000 = 2000 payable',expected({qty:100,value:10000,cash:12000,supplier_due:2000}),await state(s));
    await rejected('S13','Editing purchase after supplier payment rejects without changing records',s,()=>edit(s,'purchase',p.purchase_id,{party_id:s.party,lines:[line(s,90,100)],cash_paid:6000}),/HAS_PAYMENTS/);
    await ret(s,'purchase_return',p.purchase_id,10);
    check('S14','Partial-paid purchase return 1000: remaining due 1000',expected({qty:90,value:9000,cash:12000,supplier_due:1000}),await state(s));
    await rejected('S15','Correcting bill with both return and payment rejects atomically',s,()=>edit(s,'purchase',p.purchase_id,{party_id:s.party,lines:[line(s,90,100)],cash_paid:6000}),/HAS_RETURNS/);
  });
  await scenario('S16',async()=>{
    const s=await shop('edit lifecycle'); const a=await sale(s,5,20);
    const edited=await edit(s,'sale',a.sale_id,{party_id:s.party,lines:[line(s,4,25)],cash_paid:0});
    check('S16','Edit posted sale 5×20 to 4×25: revenue100, COGS40',expected({qty:16,value:160,customer_due:100,revenue:100,cogs:40,profit:60,net_profit:60}),await state(s));
    await reverse(s,'sale',edited.sale_id);
    check('S17','Cancel replacement sale: restore full stock and balance',expected(),await state(s));
  });
  await scenario('S18',async()=>{
    const s=await shop('atomic failure');
    await rejected('S18','Second line exceeds stock after first consumes 2 units; entire sale rolls back',s,()=>rpc('post_sale',s,{party_id:s.party,lines:[line(s,2,20),line(s,100,20)]}),/INSUFFICIENT_STOCK/);
    await rejected('S19','Hard delete parent with line children must reject',s,async()=>{
      // Create in a subtransaction and roll it all back so the before-state is retained.
      await db.exec('begin');
      try { const a=await sale(s,1,20); await q('delete from sales where id=$1',[a.sale_id]); }
      finally { await db.exec('rollback'); }
    });
    const a=await sale(s,2,20,0,{idempotency_key:'audit-sequential-retry'});
    const b=await sale(s,2,20,0,{idempotency_key:'audit-sequential-retry'});
    check('S20','Sequential retry with same key creates one document',{same_document:true,qty:18,customer_due:40},{same_document:a.sale_id===b.sale_id,...await state(s)});
  });
  await scenario('S21',async()=>{
    const s=await shop('expense and damage'); await sale(s,5,20,100);
    await rpc('post_expense',s,{amount:7,note:'Audit expense'});
    await rpc('post_adjustment',s,{kind:'damage',product_id:s.product,qty_entered:2});
    check('S21','Sale profit50 - damage20 - expense7 = net23',expected({qty:13,value:130,cash:1093,revenue:100,cogs:50,profit:30,net_profit:23}),await state(s));
  });
  await scenario('S22',async()=>{
    const s=await shop('multiple returns');const a=await sale(s,5,20);
    await ret(s,'sale_return',a.sale_id,2);const b=await ret(s,'sale_return',a.sale_id,1);
    check('S22','Multiple returns:5 sold - 2 - 1 =2 retained; receivable40',expected({qty:18,value:180,customer_due:40,revenue:40,cogs:20,profit:20,net_profit:20}),await state(s));
    await reverse(s,'return',b.return_id);
    check('S23','Reverse last return: stock -1, receivable +20',expected({qty:17,value:170,customer_due:60,revenue:60,cogs:30,profit:30,net_profit:30}),await state(s));
    await rejected('S24','Cumulative return may not exceed original quantity5',s,()=>ret(s,'sale_return',a.sale_id,4),/RETURN|QUANTITY/);
  });
  await scenario('S25',async()=>{
    const s=await shop('remove invoice line');
    const a=await rpc('post_sale',s,{party_id:s.party,lines:[line(s,2,20),line(s,3,30)]});
    await edit(s,'sale',a.sale_id,{party_id:s.party,lines:[line(s,2,20)],cash_paid:0});
    check('S25','Remove 3×30 line from posted invoice; keep 2×20',expected({qty:18,value:180,customer_due:40,revenue:40,cogs:20,profit:20,net_profit:20}),await state(s));
  });
  await scenario('S26',async()=>{
    const s=await shop('multiple discounts');
    const a=await rpc('post_sale',s,{party_id:s.party,lines:[line(s,5,20,{line_discount:10})],bill_discount:5});
    check('S26','5×20 - line discount10 - bill discount5 =85',expected({qty:15,value:150,customer_due:85,revenue:85,cogs:50,profit:35,net_profit:35}),await state(s));
    await ret(s,'sale_return',a.sale_id,5);
    check('S27','Full return credits exactly85 after both discounts',expected(),await state(s));
  });
  await scenario('S28',async()=>{
    const s=await shop('freight',{stock:0});await purchase(s,10,10,40,{bill_discount:10,extra_cost:20});
    check('S28','Goods100-discount10=90; freight20; cash40+20; supplier due50; stock cost110',expected({qty:10,value:110,cash:940,supplier_due:50}),await state(s));
  });
  await scenario('S29',async()=>{
    const s=await shop('FIFO');await purchase(s,10,30);await sale(s,25,40,1000);
    check('S29','FIFO:20×10 + 5×30 =COGS350; 5×30 stock remains',expected({qty:5,value:150,cash:2000,supplier_due:300,revenue:1000,cogs:350,profit:650,net_profit:650}),await state(s));
  });
  await scenario('S30',async()=>{
    const s=await shop('historical return',{stock:0});const p=await purchase(s,10,10,0,{business_date:prior});await ret(s,'purchase_return',p.purchase_id,2);
    const historical=(await q('select supplier_payable as due,stock_value_on($1,$2) as value from dues_on($1,$2)',[s.id,prior]))[0];
    check('S30','26th return must not reduce payable or inventory on25th',{due:100,value:100},historical);
  });
  await scenario('S31',async()=>{
    const s=await shop('fractional API');const a=await sale(s,0.125,20);
    check('S31','API quantity0.125: revenue2.50, COGS1.25',expected({qty:19.875,value:198.75,customer_due:2.5,revenue:2.5,cogs:1.25,profit:1.25,net_profit:1.25}),await state(s));
    await ret(s,'sale_return',a.sale_id,0.125);
    check('S32','Fractional full return restores all balances',expected(),await state(s));
  });
  await scenario('S33',async()=>{
    const s=await shop('allocation across invoices');await sale(s,2,20);await sale(s,3,20);const p=await payment(s,70,'in');
    const allocations=await q('select amount from payment_allocations where payment_id=$1 order by amount',[p.payment_id]);
    check('S33','One receipt70 settles invoice40 plus30 of invoice60',{due:30,allocations:'30.00,40.00'},
      {due:(await state(s)).customer_due,allocations:allocations.map(x=>Number(x.amount).toFixed(2)).join(',')});
    await edit(s,'payment',p.payment_id,{party_id:s.party,amount:50,direction:'in',party_side:'customer'});
    check('S34','Correct receipt70 to50: due50, cash1050',expected({qty:15,value:150,cash:1050,customer_due:50,revenue:100,cogs:50,profit:50,net_profit:50}),await state(s));
  });
  await scenario('S35',async()=>{
    const s=await shop('refund excess',{cash:1000});const a=await sale(s,2,20,40);
    await rejected('S35','Refund30 on a20 return must reject atomically',s,()=>ret(s,'sale_return',a.sale_id,1,30),/REFUND|TOTAL/);
  });
  await scenario('G01',async()=>{
    const s=await shop('negative sale cash');
    await rejected('G01','Negative cash_paid must reject, not inflate customer debt',s,()=>sale(s,5,20,-10));
  });
  await scenario('G02',async()=>{
    const s=await shop('negative purchase cash',{stock:0});
    await rejected('G02','Negative cash_paid must reject, not inflate supplier debt',s,()=>purchase(s,10,10,-10));
  });
  await scenario('G03',async()=>{
    const s=await shop('viewer role'); await q("insert into shop_members(shop_id,user_id,role) values($1,$2,'viewer')",[s.id,viewer]);
    await rejected('G03','Viewer must not post a financial transaction',s,()=>rpc('post_sale',s,{party_id:s.party,lines:[line(s,1,20)],cash_paid:20},viewer));
  });
  await scenario('G04',async()=>{
    const s=await shop('foreign cash source'); const other=await shop('foreign cash target');
    // The caller is removed from the target shop before exercising the source RPC.
    await q('delete from shop_members where shop_id=$1 and user_id=$2',[other.id,owner]);
    await rejected('G04','Cash account from an inaccessible shop must reject',s,()=>sale(s,1,20,20,{cash_account_id:other.account}));
    const crossed=(await q('select count(*)::int as n from cash_ledger c join cash_accounts a on a.id=c.cash_account_id where c.shop_id<>a.shop_id and c.shop_id=$1',[s.id]))[0].n;
    check('G04b','No cross-shop cash ledger/account relation',{crossed:0},{crossed});
  });
  await scenario('G05',async()=>{
    const s=await shop('discount allocation');
    await rpc('post_sale',s,{party_id:s.party,lines:[line(s,1,1),line(s,1,1),line(s,1,1)],bill_discount:0.01});
    const totals=(await q('select sum(revenue)::numeric as product_revenue from product_sales_summary($1,$2,$3)',[s.id,prior,date]))[0];
    check('G05','Three 1.00 sale lines less 0.01 header discount: item revenues must total 2.99',{product_revenue:2.99,invoice_revenue:2.99},{product_revenue:Number(totals.product_revenue),invoice_revenue:(await state(s)).revenue});
  });
  await scenario('G06',async()=>{
    const s=await shop('purchase discount allocation',{stock:0});
    await rpc('post_purchase',s,{party_id:s.party,lines:[line(s,1,1),line(s,1,1),line(s,1,1)],bill_discount:0.01});
    check('G06','Three 1.00 purchase lines less 0.01 discount: lot value2.99',expected({qty:3,value:2.99,supplier_due:2.99}),await state(s));
  });
  await scenario('G07',async()=>{
    const s=await shop('lot price precision',{stock:0}); await purchase(s,300,1,0,{bill_discount:200});
    check('G07','300×1 - 200 discount = inventory cost100',expected({qty:300,value:100,supplier_due:100}),await state(s));
  });
  await scenario('G08',async()=>{
    const s=await shop('advance',{stock:0});
    await rejected('G08','Confirmed policy 2026-10-27: reject a new advance with no outstanding bill',s,()=>payment(s,50,'in'),/OVERPAYMENT/);
  });
  await scenario('G09',async()=>{
    const s=await shop('backup source',{stock:0}); const p=await purchase(s,10,10); await ret(s,'purchase_return',p.purchase_id,2);
    const backup=await asUser(owner,async()=>(await q('select export_shop_data($1) as data',[s.id]))[0].data);
    const offsets=(await q('select count(*)::int as n from party_bill_offsets where shop_id=$1',[s.id]))[0].n;
    check('G09','Backup must retain return settlement relationship',{exported_offsets:offsets},{source_offsets:offsets,exported_offsets:(backup.party_bill_offsets||[]).length});
    const target=(await q("insert into shops(name) values('AUDIT empty restore target') returning id"))[0].id;
    await q('select seed_new_shop($1)',[target]); await q("insert into shop_members(shop_id,user_id,role) values($1,$2,'owner')",[target,owner]);
    let error='',restored=false;
    try { await asUser(owner,()=>q('select restore_shop_data($1,$2::jsonb)',[target,JSON.stringify(backup)])); restored=true; } catch(e){error=e.message;}
    check('G10','An exported ordinary trading backup must restore into an empty shop',{restored:true},{restored,error});
  });
  await scenario('UI01',async()=>{
    const source=fs.readFileSync(path.join(root,'frontend/calc/financial.js'),'utf8');
    const from=source.indexOf('function allocateBillDiscounts('), to=source.indexOf('// ===== Register remaining',from);
    if(from<0||to<0)throw new Error('Purchase report source boundary changed');
    const c={round2:n=>Math.round(n*100)/100,isLinkedReturnTx:t=>!!t.linkedTxId,getProd:()=>({category:'Audit'}),groupTxnsByBill:x=>x,groupReturnTxns:x=>x};
    vm.createContext(c); vm.runInContext(source.slice(from,to),c);
    const input={txns:[{id:'p',productId:'item',type:'purchase',qty:10,total:100,grossAmount:100,billId:'b',docBillDiscount:0}],
      purchRetTxnsAll:[{id:'r',productId:'item',type:'return',returnType:'purchase-return',qty:2,total:20,linkedTxId:'p'}],purchTxQ:''};
    const actual=c.buildPurchaseReportAggregates(input);
    check('UI01','Purchase report:10 received - 2 returned = 8 units, 100 - 20 =80',{qty:8,spend:80,net_total:80},{qty:actual.sorted[0][1].qty,spend:actual.sorted[0][1].spend,net_total:actual.netPurchaseTotal},{input});
    input.purchRetTxnsAll=[];input.txns[0].docBillDiscount=10;
    const discounted=c.buildPurchaseReportAggregates(input);
    check('UI02','Purchase report header discount:100 - 10 =90',{net_total:90},{net_total:discounted.netPurchaseTotal},{input});
  });
  await scenario('UI03',async()=>{
    const source=fs.readFileSync(path.join(root,'frontend/modules/backup.js'),'utf8');let captured=null,route='';
    const c={isLoggedIn:true,shouldAutoBackupNow:()=>true,data:{products:[],transactions:[]},
      nextPid:1,nextTid:1,nextCid:1,nextScid:1,nextBillId:1,nextReturnGroupId:1,nextPayId:1,nextSupPayId:1,nextAuditId:1,
      setAutoBackupLastDate(){},getAutoBackupFreq:()=> 'daily',toast(){},console,
      importIsServerSide:()=>true,openRestoreModal:()=>{route='server_restore';},explainOldFormatImport:()=>{route='legacy_rejected';},
      KoshWrite:{exportShop:async()=>({format_version:2,products:[],sales:[],party_bill_offsets:[]})},
      MyShopNative:{autoBackup:async text=>{captured=JSON.parse(text);return {ok:true};}}};c.window=c;
    vm.createContext(c);
    const extract=(start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a);if(a<0||b<0)throw new Error('Backup source boundary changed');return source.slice(a,b);};
    vm.runInContext(extract('function buildBackupPayload(', 'function idbGetValue('),c);
    vm.runInContext(extract('async function runAutoBackupIfNeeded()', '// —— EXPORT / IMPORT'),c);
    vm.runInContext(extract('function openImportModalFromParsed(', '\nfunction ',),c);
    await c.runAutoBackupIfNeeded();c.openImportModalFromParsed(captured);
    check('UI03','Scheduled online backup must use a format accepted by its own restore',{route:'server_restore'},
      {route,version:captured.version,format_version:captured.format_version||null});
  });
  await scenario('G11',async()=>{
    const s=await shop('two cash accounts',{stock:0});
    const bank=(await q("insert into cash_accounts(shop_id,name,kind) values($1,'Audit Bank','bank') returning id",[s.id]))[0].id;
    await q('insert into opening_cash(shop_id,cash_account_id,business_date,amount) values($1,$2,$3,500)',[s.id,bank,prior]);
    const balances=(await q('select sum(cash_balance_as_of(shop_id,id,$2)) as n from cash_accounts where shop_id=$1',[s.id,date]))[0].n;
    const snapshot=(await q('select cash_in_hand from business_snapshot($1,$2)',[s.id,date]))[0].cash_in_hand;
    check('G11','Account sum1000 cash +500 bank =1500; shop snapshot must retain both openings',{account_sum:1500,snapshot:1500},{account_sum:Number(balances),snapshot:Number(snapshot)});
  });
  await scenario('G12',async()=>{
    const s=await shop('idempotency authorization');
    await sale(s,1,20,20,{idempotency_key:'audit-private-owner-key'});
    let refused=false,leaked=null;
    try { leaked=await rpc('post_sale',s,{idempotency_key:'audit-private-owner-key'},viewer); }
    catch(e) { refused=/NOT_A_MEMBER|PERMISSION|FORBIDDEN/i.test(e.message); }
    check('G12','A nonmember retry must not receive another shop cached transaction result',{refused:true},{refused,leaked});
  });
  await scenario('C01',async()=>{
    const s=await shop('exact cost exhaustion',{stock:0});await purchase(s,300,1,0,{bill_discount:200});
    const a=await sale(s,150,1);await sale(s,150,1);
    check('C01','Two150-unit sales consume exact100 cost, no stock residual',expected({qty:0,value:0,supplier_due:100,customer_due:300,revenue:300,cogs:100,profit:200,net_profit:200}),await state(s));
    await reverse(s,'sale',a.sale_id);
    check('C02','Reversing first split sale restores exactly50 cost',expected({qty:150,value:50,supplier_due:100,customer_due:150,revenue:150,cogs:50,profit:100,net_profit:100}),await state(s));
    check('C03','Current and dated exact stock value agree',{value:50},(await q('select stock_value_on($1,$2) as value',[s.id,date]))[0]);
  });
  await scenario('C04',async()=>{
    const s=await shop('split return cost',{stock:0});await purchase(s,3,1,0,{bill_discount:2});const a=await sale(s,3,1);
    await ret(s,'sale_return',a.sale_id,1);const mid=await ret(s,'sale_return',a.sale_id,1);await ret(s,'sale_return',a.sale_id,1);
    check('C04','Three partial returns restore exact original COGS1',expected({qty:3,value:1,supplier_due:1}),await state(s));
    await reverse(s,'return',mid.return_id);
    check('C05','Undo middle return restores its exact0.34 COGS',expected({qty:2,value:0.66,supplier_due:1,customer_due:1,revenue:1,cogs:0.34,profit:0.66,net_profit:0.66}),await state(s));
  });
  await scenario('C06',async()=>{
    const s=await shop('exact damage reversal',{stock:0});await purchase(s,300,1,0,{bill_discount:200});
    const a=await rpc('post_adjustment',s,{kind:'damage',product_id:s.product,qty_entered:300});
    check('C06','Damage removes exact100 cost',expected({qty:0,value:0,supplier_due:100,profit:-100,net_profit:-100}),await state(s));
    await reverse(s,'adjustment',a.adjustment_id);
    check('C07','Damage reversal restores exact100 stock cost',expected({qty:300,value:100,supplier_due:100}),await state(s));
    check('C08','Reversed damage current/dated valuation agree',{value:100},(await q('select stock_value_on($1,$2) as value',[s.id,date]))[0]);
  });
  await scenario('C09',async()=>{
    const s=await shop('opening reversal dependency');const opening=(await q("select id from adjustments where shop_id=$1 and kind='opening'",[s.id]))[0].id;
    await sale(s,10,20);await purchase(s,10,30);
    await rejected('C09','Consumed opening lot cannot be canceled using stock from another purchase',s,()=>reverse(s,'adjustment',opening),/STOCK|SOLD|CONSUM/);
  });
  await scenario('C10',async()=>{
    const s=await shop('overpayment policy');await sale(s,5,20);
    await rejected('C10','Partial payments retained;120 on100 receivable is rejected atomically',s,()=>payment(s,120,'in'),/OVERPAYMENT/);
    await payment(s,40,'in');
    check('C11','Partial receipt40 on100 remains supported',expected({qty:15,value:150,cash:1040,customer_due:60,revenue:100,cogs:50,profit:50,net_profit:50}),await state(s));
  });
    await scenario('C15',async()=>{
      const s=await shop('invoice settlement');
      const a=await sale(s,5,20);
      await payment(s,40,'in');
      await ret(s,'sale_return',a.sale_id,1);
      const number=(await q('select invoice_no from sales where id=$1',[a.sale_id]))[0].invoice_no;
      const settlement=()=>asUser(owner,async()=>(await q('select invoice_settlement($1,$2,$3) as result',[s.id,'sale',number]))[0].result);
      check('C15','Invoice reads payment40 plus return20 against total100',{total:100,paid_at_posting:0,later_payments:40,return_adjustment:20,due:40},await settlement());
      await payment(s,40,'in');
      check('C16','Settled invoice retains payment and return breakdown',{later_payments:80,return_adjustment:20,due:0},await settlement());
      const p=await purchase(s,5,20);
      await payment(s,30,'out');
      await ret(s,'purchase_return',p.purchase_id,1);
      const pn=(await q('select bill_no from purchases where id=$1',[p.purchase_id]))[0].bill_no;
      const ps=await asUser(owner,async()=>(await q('select invoice_settlement($1,$2,$3) as result',[s.id,'purchase',pn]))[0].result);
      check('C17','Supplier invoice uses database payment and return balance',{total:100,paid_at_posting:0,later_payments:30,return_adjustment:20,due:50},ps);
    });
    await scenario('C12',async()=>{
    const s=await shop('complete backup',{stock:0});await purchase(s,300,1,0,{bill_discount:200});const a=await sale(s,150,1);
    const p=await payment(s,40,'in');await reverse(s,'payment',p.payment_id);await payment(s,30,'in');await ret(s,'sale_return',a.sale_id,15);
    const backup=await asUser(owner,async()=>(await q('select export_shop_data($1) as data',[s.id]))[0].data);
    const target=(await q("insert into shops(name) values('AUDIT complete restore target') returning id"))[0].id;
    await q('select seed_new_shop($1)',[target]);await q("insert into shop_members(shop_id,user_id,role) values($1,$2,'owner')",[target,owner]);
    const before=await state(s);
    await asUser(owner,()=>q('select restore_shop_data($1,$2::jsonb)',[target,JSON.stringify(backup)]));
    const account=(await q('select id from cash_accounts where shop_id=$1 and is_default',[target]))[0].id;
    check('C12','Full backup preserves posted/reversed allocations, exact cost and return offsets',before,await state({id:target,account}));
    const offsets=(await q('select sum(amount) as amount from party_bill_offsets where shop_id=$1',[target]))[0];
    check('C13','Return offset15 survives restore exactly once',{amount:15},offsets);
    check('C14','Trusted restore context never remains committed',{count:0},(await q('select count(*)::int as count from erp_restore_context'))[0]);
    const restoredBackup=await asUser(owner,async()=>(await q('select export_shop_data($1) as data',[target]))[0].data);
    // UUIDs intentionally change. Compare every exported business row's values,
    // and separately exercise restored links through reversal below.
    const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const businessTables=Object.keys(backup).filter(k=>Array.isArray(backup[k])&&k!=='audit_log');
    const canonical=rows=>rows.map(row=>JSON.stringify(Object.fromEntries(Object.entries(row)
      .filter(([k,v])=>!uuid.test(String(v))&&k!=='id'&&k!=='lot_seq')
      .sort(([a],[b])=>a.localeCompare(b))))).sort();
    const differences=businessTables.filter(k=>JSON.stringify(canonical(backup[k]))!==JSON.stringify(canonical(restoredBackup[k])));
    check('B01','Every exported business table preserves non-ID fields after restore',{matching:true},{matching:differences.length===0,differences});
    const empty=(await q("insert into shops(name) values('AUDIT failed restore target') returning id"))[0].id;
    await q('select seed_new_shop($1)',[empty]);await q("insert into shop_members(shop_id,user_id,role) values($1,$2,'owner')",[empty,owner]);
    const snapshot=async id=>JSON.stringify(await q(businessTables.map(t=>`select '${t}' as name,coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text),'[]') as rows from ${t} x where shop_id=$1`).join(' union all '),[id]));
    async function refused(id,description,destination,payload,pattern,user=owner){
      const previous=await snapshot(destination);let error='';
      try{await asUser(user,()=>q('select restore_shop_data($1,$2::jsonb)',[destination,JSON.stringify(payload)]));}catch(e){error=e.message;}
      check(id,description,{refused:true,rows_unchanged:true,context_empty:true},{refused:pattern.test(error),rows_unchanged:previous===await snapshot(destination),context_empty:(await q('select count(*)::int n from erp_restore_context'))[0].n===0,error});
    }
    const badChecksum=structuredClone(backup);badChecksum.checksums.stock_value=999999;
    await refused('B02','Checksum mismatch rolls back seeded masters and every inserted record',empty,badChecksum,/RESTORE_CHECKSUM_MISMATCH/);
    const badStock=structuredClone(backup);badStock.stock_lots[0].qty_remaining=1;
    await refused('B03','Inconsistent stock rolls back the complete restore',empty,badStock,/RESTORE_STOCK_MISMATCH/);
    await refused('B04','Non-owner cannot restore another shop',empty,backup,/NOT_OWNER/,viewer);
    await refused('B05','A populated shop cannot be overwritten',target,backup,/SHOP_NOT_EMPTY/);
    const missingOffsets=structuredClone(backup);delete missingOffsets.party_bill_offsets;
    await refused('B06','Return backup missing settlement relationships is refused',empty,missingOffsets,/BACKUP_VERSION_INCOMPLETE/);
    const mappedReturn=(await q('select id from returns where shop_id=$1 and return_no=$2',[target,backup.returns[0].return_no]))[0].id;
    await reverse({id:target},'return',mappedReturn);
    await reverse(s,'return',backup.returns[0].id);
    check('B07','Restored return reverses linked lots and offsets like the source',await state(s),await state({id:target,account}));
    const restoredProduct=(await q('select id from products where shop_id=$1',[target]))[0].id;
    const restoredParty=(await q('select id from parties where shop_id=$1',[target]))[0].id;
    const restoredUnit=(await q("select id from units where shop_id=$1 and name='PIECE'",[target]))[0].id;
    const next=await sale({id:target,product:restoredProduct,party:restoredParty,unit:restoredUnit},1,2);
    const newNumber=(await q('select invoice_no from sales where id=$1',[next.sale_id]))[0].invoice_no;
    check('B08','New sale after restore uses a fresh invoice number',{fresh:true,stock_consistent:true},{fresh:!backup.sales.some(x=>x.invoice_no===newNumber),stock_consistent:(await q('select count(*)::int n from v_stock_reconciliation where shop_id=$1',[target]))[0].n===0,newNumber});
  });
  const summary=results.reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{});
  const crypto=require('node:crypto');
  const tracked=[...migrations.map(f=>'db/postgres/'+f),'frontend/index.html','frontend/calc/financial.js',
    ...['data','modules','ui'].flatMap(dir=>fs.readdirSync(path.join(root,'frontend',dir)).filter(f=>f.endsWith('.js')).map(f=>'frontend/'+dir+'/'+f)),
    'tests/postgres.test.cjs','tests/postgres-return-regression.sql','tests/stability.test.cjs'];
  const fingerprints=Object.fromEntries(tracked.map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex')]));
  const output={date,scope:'Disposable PGlite, authenticated synthetic RPCs and extracted actual report function; no production access',
    notes:['FAIL means an independently expected result disagreed; FAIL/ERROR sets a nonzero process exit code.',
      'net_profit is an audit query: actual profit_summary.profit minus posted expenses; full browser display not exercised.',
      'G08 enforces the approved policy: no new advances/overpayments; G11 exercises schema-supported multiple accounts, not a new bank UI.',
      'Default fixture:20 opening units at10, opening cash1000 on25October; no dues. S09/S10 stock0; S11-S15 stock0 cash20000; S28 stock0.'],
    migrations,fingerprints,summary,results};
  fs.writeFileSync(path.join(root,'qa_output','erp-acceptance-2026-10-27-results.json'),JSON.stringify(output,null,2)+'\n');
  const sheet=['# স্বাধীন হিসাব ও actual result — ২৬ অক্টোবর ২০২৬','',
    'Production data নয়। Expected ফল application calculator থেকে নেওয়া হয়নি। প্রত্যেক case-এর actual ফল JSON-এ সংরক্ষিত আছে।',
    'Default initial state: stock ২০ unit @ ৳১০ = ৳২০০; opening cash ৳১০০০; customer/supplier due ০। Opening date ২৫ অক্টোবর, operation date ২৬ অক্টোবর।',
    'একই shop-এর ধারাবাহিক case group: S01–S02, S03–S08, S09–S10, S11–S15, S16–S17, S18–S20, S22–S24, S26–S27, S31–S32, S33–S34। অন্য group নতুন fixture দিয়ে শুরু।',
    'S09–S10 ও S28-এ opening stock ০। S11–S15-এ opening stock ০, cash ৳২০০০০। S30-এ opening stock ০, purchase ২৫ তারিখে। G02/G06/G07/G08/G09/G11-এ opening stock ০। UI cases-এর synthetic input JSON-এ আছে।',
    'qty = বর্তমান stock; value = বর্তমান lot value; cash = default account balance; customer_due/supplier_due = পাওনা/দেনা; customer_refund/supplier_credit = বিপরীত দিকের return balance; revenue/cogs/profit = database summary। net_profit audit query-তে profit থেকে expense বিয়োগ; পুরো browser display নয়।',
    'Expected monetary values পয়সা/টাকার independent literal arithmetic; comparison fixed-point। G08 advance policy এবং G11 account-report scope সিদ্ধান্তের সঙ্গে যুক্ত। FAIL মানে পরিমাপ করা mismatch; severity ও ব্যাখ্যা মূল Bangla report-এ।','',
    `ফল: ${summary.PASS||0} PASS; ${summary.FAIL||0} mismatch; ${summary.ERROR||0} harness ERROR।`,''];
  const cell=v=>String(typeof v==='object'?JSON.stringify(v):v??'—').replaceAll('|','\\|').replaceAll('\n',' ');
  for(const r of results){
    sheet.push(`## ${r.id} — ${r.status}`,'',r.description||r.error,'');
    if(r.before)sheet.push('Operation-এর আগের actual state: `'+JSON.stringify(r.before)+'`','');
    if(r.input)sheet.push('Input: `'+JSON.stringify(r.input)+'`','');
    sheet.push('| ক্ষেত্র | স্বাধীন expected | actual | পার্থক্য |','|---|---:|---:|---:|');
    for(const [key,value] of Object.entries(r.expected||{}))sheet.push(`| ${key} | ${cell(value)} | ${cell(r.actual[key])} | ${cell(r.differences[key]?.difference??(r.differences[key]?'অমিল':0))} |`);
    sheet.push('');
    if(r.actual?.error)sheet.push('Actual error: `'+r.actual.error+'`','');
    if(r.after)sheet.push('Operation-এর পরের actual state: `'+JSON.stringify(r.after)+'`','');
  }
  fs.writeFileSync(path.join(root,'qa_output','erp-acceptance-2026-10-27-calculations.md'),sheet.join('\n')+'\n');
  if(summary.FAIL||summary.ERROR) process.exitCode=1;
  console.log(JSON.stringify({summary,failures:results.filter(r=>r.status!=='PASS').map(({id,status,differences,error})=>({id,status,differences,error}))},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(db)await db.close();});
