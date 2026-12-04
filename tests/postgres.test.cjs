const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const root = path.join(__dirname, '..');

test('candidate migrations and return workflows in a disposable PostgreSQL engine', { timeout: 180000 }, async (t) => {
  // No URL, credentials or data directory: this database exists only in memory.
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function auth.role() returns text language sql stable as $$
        select nullif(current_setting('request.jwt.claim.role', true), '')
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
      $$;
      grant usage on schema public, auth to anon, authenticated, service_role;
    `);
    const dir = path.join(root, 'db/postgres');
    const files = fs.readdirSync(dir).filter(name => /^\d\d_/.test(name) && Number(name.slice(0, 2)) <= 86).sort();
    let historicalRows;
    for(const name of files) {
      if(name.startsWith('66_')) {
        await db.exec(`do $$
          declare s uuid; u uuid; p uuid; party uuid; doc uuid; ln uuid; result jsonb;
          begin
            insert into shops(name) values ('Pre-migration fixture') returning id into s;
            perform seed_new_shop(s);
            select id into u from units where shop_id=s and name='PIECE';
            insert into products(shop_id,name,base_unit_id) values(s,'Existing product',u) returning id into p;
            insert into parties(shop_id,name,phone,kind) values(s,'Existing party','01700000001','supplier') returning id into party;
            result := post_purchase(s,jsonb_build_object('business_date',current_date,'party_id',party,'cash_paid',0,
              'lines',jsonb_build_array(jsonb_build_object('product_id',p,'unit_id',u,'qty_entered',2,'unit_price',7))));
            doc := (result->>'purchase_id')::uuid;
            select id into ln from purchase_lines where purchase_id=doc;
            perform post_return(s,jsonb_build_object('business_date',current_date,'party_id',party,'kind','purchase_return',
              'original_purchase_id',doc,'refund_cash',0,'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',1,'unit_price',7))));
          end $$;`);
        historicalRows = (await db.query('select * from return_lines order by id')).rows;
      }
      try { await db.exec(fs.readFileSync(path.join(dir, name), 'utf8')); }
      catch(error) { throw new Error(`Migration ${name}: ${error.message}\n${error.detail || ''}\n${error.where || ''}`); }
      if(name.startsWith('66_')) assert.deepEqual((await db.query('select * from return_lines order by id')).rows, historicalRows, 'exact amount migration preserves existing rows');
    }
    // 94–98 patch old installations; their fixes are already in this fresh
    // schema. Reapplying 95 here would undo migration 12's loan support.
    const version = await db.query('select version()');
    console.log('Disposable engine:', version.rows[0].version);
    const baseline = (await db.query('select count(*)::int as n from shops')).rows[0].n;
    await t.test('deployment inventory and reconciliation scripts run read-only', async () => {
      for(const file of ['supabase-schema-preflight.sql','supabase-financial-reconciliation.sql','supabase-negative-bills-diagnostic.sql','live-release-preflight-readonly.sql']) {
        await db.exec(fs.readFileSync(path.join(root,'docs',file),'utf8'));
      }
    });
    try { await db.exec(fs.readFileSync(path.join(__dirname, 'postgres-return-regression.sql'), 'utf8')); }
    catch(error) { throw new Error(`Regression: ${error.message}\n${error.where || ''}`); }
    const shops = await db.query('select count(*)::int as n from shops');
    assert.equal(shops.rows[0].n, baseline, 'regression fixtures rolled back');
    await t.test('authenticated callers cannot inherit the definer owner backend exemption', async () => {
      await db.exec(`set role authenticated;
        select set_config('request.jwt.claim.role', 'authenticated', false);`);
      try {
        await assert.rejects(db.query("select assert_period_writable('00000000-0000-0000-0000-000000000099'::uuid, current_date)"), /NOT_A_MEMBER/);
      } finally { await db.exec("reset role; select set_config('request.jwt.claim.role', '', false)"); }
    });
    await t.test('direct admin and service-role sessions retain their backend identity', async () => {
      assert.equal((await db.query('select is_backend_session() as allowed')).rows[0].allowed, true);
      await db.exec('set role service_role');
      try { assert.equal((await db.query('select is_backend_session() as allowed')).rows[0].allowed, true); }
      finally { await db.exec('reset role'); }
    });
    await t.test('return amount defaults preserve price-based callers and exact amounts', async () => {
      await db.exec(`create temporary table amount_fixture (qty_base numeric(18,3), unit_price numeric(18,4), line_total numeric(18,2));
        create trigger amount_default before insert or update on amount_fixture for each row execute function default_return_line_total();
        insert into amount_fixture values(2,3,null),(300,0.3333,100);`);
      assert.deepEqual((await db.query('select line_total::text as total from amount_fixture order by qty_base')).rows.map(r => r.total), ['6.00','100.00']);
      await db.exec('update amount_fixture set qty_base=3 where qty_base=2');
      assert.equal((await db.query('select line_total::text as total from amount_fixture where qty_base=3')).rows[0].total, '9.00');
    });
    await t.test('tenant views hide another shop and a legitimate member can open their own period', async () => {
      const uid = '00000000-0000-0000-0000-000000000001';
      await db.query("insert into auth.users(id,email,raw_user_meta_data) values($1,'fixture@example.invalid','{\"username\":\"fixture_user\"}')", [uid]);
      const owned = (await db.query('select shop_id from shop_members where user_id=$1', [uid])).rows[0].shop_id;
      assert.ok((await db.query('select count(*)::int n from v_return_line_summary')).rows[0].n>0,'private shop has actual summary rows');
      assert.equal((await db.query("select has_table_privilege('anon','v_return_line_summary','select') allowed")).rows[0].allowed,false);
      await db.exec('set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false)", [uid]);
      try {
        assert.equal((await db.query('select * from party_bill_offsets')).rows.length, 0);
        assert.equal((await db.query('select * from v_bill_balances')).rows.length, 0);
        assert.equal((await db.query('select * from v_return_line_summary')).rows.length,0,'another shop return quantities/amounts are hidden');
        await assert.rejects(db.query("select invoice_settlement('00000000-0000-0000-0000-000000000099','sale','INV-1')"), /NOT_A_MEMBER/);
        await assert.rejects(db.query("select purchase_report_summary('00000000-0000-0000-0000-000000000099',current_date,current_date)"), /NOT_A_MEMBER/);
        await db.query('select assert_period_writable($1,current_date)', [owned]);
      } finally { await db.exec("reset role; select set_config('request.jwt.claim.role','',false),set_config('request.jwt.claim.sub','',false)"); }
    });
    await t.test('purchase summary separates old-bill payments from new costs to the paisa', async () => {
      await db.exec(`begin; do $$
        declare s uuid;u uuid;product uuid;party uuid;doc jsonb;ln uuid;summary jsonb;breakdown jsonb;k text;
        begin
          insert into shops(name) values('Disposable purchase summary') returning id into s;
          perform seed_new_shop(s);
          select id into u from units where shop_id=s and name='PIECE';
          insert into products(shop_id,name,base_unit_id) values(s,'Item',u) returning id into product;
          insert into parties(shop_id,name,phone,kind) values(s,'Supplier','01700000001','supplier') returning id into party;
          perform set_opening_cash(s,jsonb_build_object('business_date',current_date-2,'amount',1000));
          perform post_purchase(s,jsonb_build_object('business_date',current_date-1,'party_id',party,'cash_paid',0,
            'lines',jsonb_build_array(jsonb_build_object('product_id',product,'unit_id',u,'qty_entered',10,'unit_price',10))));
          doc:=post_purchase(s,jsonb_build_object('business_date',current_date,'party_id',party,'cash_paid',0,'bill_discount',0.01,'extra_cost',0.02,
            'lines',jsonb_build_array(jsonb_build_object('product_id',product,'unit_id',u,'qty_entered',3,'unit_price',33.3333))));
          perform record_payment(s,jsonb_build_object('business_date',current_date,'party_id',party,'direction','out','party_side','supplier','amount',30));
          select id into ln from purchase_lines where purchase_id=(doc->>'purchase_id')::uuid;
          perform post_return(s,jsonb_build_object('business_date',current_date,'kind','purchase_return','refund_cash',0,
            'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',1))));
          summary:=purchase_report_summary(s,current_date,current_date);
          if not exists(select 1 from v_return_line_summary where line_id=ln and kind='purchase'
            and original_qty=3 and eligible_amount=99.99 and returned_qty=1 and returned_amount=33.33
            and remaining_qty=2 and remaining_amount=66.66) then raise exception 'RETURN_SUMMARY_DISCOUNT_FREIGHT_MISMATCH';end if;
          if (summary->>'net_purchase_cost')::numeric<>66.68 or (summary->>'net_cash_out')::numeric<>30.02
            or (summary->>'supplier_due_as_of')::numeric<>136.66 or (summary->>'net_qty')::numeric<>2
            or (summary->>'items_bought')::numeric<>1 or (summary->>'return_amount')::numeric<>33.33 then
            raise exception 'PURCHASE_REPORT_MISMATCH: %',summary;
          end if;
          breakdown:=purchase_report_breakdown(s,current_date,current_date);
          foreach k in array array['products','categories','suppliers'] loop
            if (select sum((x->>'spend')::numeric) from jsonb_array_elements(breakdown->k) x) is distinct from 66.68::numeric then
              raise exception 'BREAKDOWN_MISMATCH: % %',k,breakdown;
            end if;
          end loop;
          summary:=purchase_report_summary(s,current_date-1,current_date-1);
          if (summary->>'net_purchase_cost')::numeric<>100 or (summary->>'supplier_due_as_of')::numeric<>100 then
            raise exception 'PURCHASE_CUTOFF_MISMATCH: %',summary;
          end if;
        end $$; rollback;`);
    });
    await t.test('zero-priced goods retain their paid freight in inventory cost', async () => {
      await db.exec('begin');
      try {
        await db.exec(`create temporary table zero_freight_fixture(shop uuid);
          do $$ declare s uuid;u uuid;p uuid;begin
          insert into shops(name) values('Zero-price freight test') returning id into s;
          perform seed_new_shop(s);insert into zero_freight_fixture values(s);
          select id into u from units where shop_id=s and name='PIECE';
          insert into products(shop_id,name,base_unit_id) values(s,'Free item',u) returning id into p;
          perform set_opening_cash(s,jsonb_build_object('business_date',current_date,'amount',100));
          perform post_purchase(s,jsonb_build_object('business_date',current_date,'cash_paid',0,'extra_cost',10,
            'lines',jsonb_build_array(jsonb_build_object('product_id',p,'unit_id',u,'qty_entered',10,'unit_price',0))));
          end $$;`);
        const row=(await db.query('select sum(value)::text value from v_stock_value where shop_id=(select shop from zero_freight_fixture)')).rows[0];
        assert.equal(Number(row.value),10,'paid freight must remain in landed inventory cost');
      } finally { await db.exec('rollback'); }
    });
    await t.test('zero-price freight shares sum exactly and follow COGS through sale reversal', async () => {
      await db.exec(`begin; do $$ declare s uuid;u uuid;p uuid;q uuid;doc jsonb;purchase_id uuid;report jsonb;begin
        insert into shops(name) values('Quantity freight rounding') returning id into s;perform seed_new_shop(s);
        select id into u from units where shop_id=s and name='PIECE';
        insert into products(shop_id,name,base_unit_id) values(s,'One unit',u) returning id into p;
        insert into products(shop_id,name,base_unit_id) values(s,'Two units',u) returning id into q;
        perform set_opening_cash(s,jsonb_build_object('business_date',current_date,'amount',100));
        doc:=post_purchase(s,jsonb_build_object('business_date',current_date,'cash_paid',0,'extra_cost',10,'lines',jsonb_build_array(
          jsonb_build_object('product_id',p,'unit_id',u,'qty_entered',1,'unit_price',0),
          jsonb_build_object('product_id',q,'unit_id',u,'qty_entered',2,'unit_price',0))));
        purchase_id:=(doc->>'purchase_id')::uuid;
        if (select value from v_stock_value where shop_id=s and product_id=p)<>3.33
          or (select value from v_stock_value where shop_id=s and product_id=q)<>6.67 then raise exception 'FREIGHT_SPLIT_MISMATCH';end if;
        report:=purchase_report_breakdown(s,current_date,current_date);
        if (select (x->>'spend')::numeric from jsonb_array_elements(report->'products') x where x->>'product_id'=p::text)<>3.33
          or (select (x->>'spend')::numeric from jsonb_array_elements(report->'products') x where x->>'product_id'=q::text)<>6.67 then raise exception 'FREIGHT_REPORT_MISMATCH';end if;
        doc:=post_sale(s,jsonb_build_object('business_date',current_date,'cash_paid',20,'lines',jsonb_build_array(
          jsonb_build_object('product_id',p,'unit_id',u,'qty_entered',1,'unit_price',20))));
        if (select sum(cogs_amount) from sale_lines where sale_id=(doc->>'sale_id')::uuid)<>3.33 then raise exception 'FREIGHT_COGS_MISMATCH';end if;
        perform reverse_sale(s,(doc->>'sale_id')::uuid,'Local test');
        if (select sum(value) from v_stock_value where shop_id=s)<>10 or exists(select 1 from v_stock_reconciliation where shop_id=s) then raise exception 'FREIGHT_REVERSAL_MISMATCH';end if;
      end $$;rollback;`);
    });
    await t.test('viewer can read reports but cannot post, read cached write results or call private implementations', async () => {
      const uid='00000000-0000-0000-0000-000000000001';
      const shop=(await db.query('select shop_id from shop_members where user_id=$1',[uid])).rows[0].shop_id;
      await db.exec('begin');
      try {
        await db.query("update shop_members set role='viewer' where shop_id=$1 and user_id=$2",[shop,uid]);
        await db.query("insert into idempotency_keys(shop_id,key,operation,result) values($1,'cached-write','post_sale','{\"ok\":true}')",[shop]);
        await db.exec('set local role authenticated');
        await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)",[uid]);
        await db.query('select purchase_report_breakdown($1,current_date,current_date)',[shop]);
        for(const fn of ['post_sale','record_payment']) {
          await db.exec('savepoint denied_write');
          await assert.rejects(db.query('select '+fn+'($1,$2::jsonb)',[shop,JSON.stringify({idempotency_key:'cached-write'})]),/READ_ONLY_ROLE/);
          await db.exec('rollback to savepoint denied_write');
        }
        assert.equal((await db.query("select has_function_privilege('authenticated','_erp69_record_payment(uuid,jsonb)','EXECUTE') allowed")).rows[0].allowed,false);
        assert.equal((await db.query("select has_function_privilege('anon','post_sale(uuid,jsonb)','EXECUTE') allowed")).rows[0].allowed,false);
      } finally { await db.exec('rollback'); }
    });
    await t.test('same-key payment edit recovery produces one replacement and exact balances', async () => {
      await db.exec(`begin; do $$
        declare s uuid; u uuid; product uuid; party uuid; payment jsonb; edited jsonb; retried jsonb; payload jsonb;
        begin
          insert into shops(name) values('Disposable edit recovery') returning id into s;
          perform seed_new_shop(s);
          select id into u from units where shop_id=s and name='PIECE';
          insert into products(shop_id,name,base_unit_id) values(s,'Item',u) returning id into product;
          insert into parties(shop_id,name,phone,kind) values(s,'Party','01700000001','both') returning id into party;
          perform post_purchase(s,jsonb_build_object('business_date',current_date,'party_id',party,'cash_paid',0,
            'lines',jsonb_build_array(jsonb_build_object('product_id',product,'unit_id',u,'qty_entered',1,'unit_price',10))));
          perform post_sale(s,jsonb_build_object('business_date',current_date,'party_id',party,'cash_paid',0,
            'lines',jsonb_build_array(jsonb_build_object('product_id',product,'unit_id',u,'qty_entered',1,'unit_price',100))));
          payment:=record_payment(s,jsonb_build_object('business_date',current_date,'party_id',party,'direction','in','party_side','customer','amount',40));
          payload:=jsonb_build_object('business_date',current_date,'party_id',party,'direction','in','party_side','customer','amount',30,'idempotency_key','recover-edit-once');
          edited:=edit_document(s,'payment',(payment->>'payment_id')::uuid,payload,'Test edit');
          retried:=edit_document(s,'payment',(payment->>'payment_id')::uuid,payload,'Test edit');
          if edited->>'payment_id' is distinct from retried->>'payment_id'
             or (select count(*) from payments where shop_id=s)<>2
             or (select count(*) from payments where shop_id=s and status='posted')<>1
             or (select count(*) from document_edits where shop_id=s)<>1
             or (select sum(case when direction='in' then amount else -amount end) from cash_ledger where shop_id=s) is distinct from 30::numeric
             or (select sum(balance) from v_bill_balances where shop_id=s and direction='receivable') is distinct from 70::numeric then
            raise exception 'EDIT_RECOVERY_MISMATCH';
          end if;
        end $$; rollback;`);
    });
    await t.test('staging authenticated transaction smoke test rolls back its shop', async () => {
      const before=(await db.query('select count(*)::int n from shops')).rows[0].n;
      await db.exec(fs.readFileSync(path.join(root,'docs/staging-transaction-smoke-test.sql'),'utf8'));
      assert.equal((await db.query('select count(*)::int n from shops')).rows[0].n,before);
    });
    await t.test('distributed staging freight SQL executes whole and rolls back fixtures', async () => {
      const before=(await db.query('select count(*)::int n from shops')).rows[0].n;
      await db.exec(fs.readFileSync(path.join(root,'docs/staging-zero-price-freight-test.sql'),'utf8'));
      assert.equal((await db.query('select count(*)::int n from shops')).rows[0].n,before);
    });
    await t.test('funding lifecycle preserves opening cash and enforces loan reversal dependencies', async () => {
      const before=(await db.query('select count(*)::int n from shops')).rows[0].n;
      await db.exec(fs.readFileSync(path.join(root,'docs/staging-funding-lifecycle-test.sql'),'utf8'));
      assert.equal((await db.query('select count(*)::int n from shops')).rows[0].n,before);
    });
    await t.test('bill edits, failed replacement rollback and return cancellation lifecycle', async () => {
      const before=(await db.query('select count(*)::int n from shops')).rows[0].n;
      await db.exec(fs.readFileSync(path.join(root,'docs/staging-bill-lifecycle-test.sql'),'utf8'));
      assert.equal((await db.query('select count(*)::int n from shops')).rows[0].n,before);
    });
    await t.test('line removal preserves siblings, discounts, freight, payment guards and retry identity', async () => {
      await db.exec(fs.readFileSync(path.join(root,'docs/staging-line-removal-test.sql'),'utf8'));
    });
    await t.test('the database computes paid-in-full, percentage discounts and edit carry-over', async () => {
      await db.exec(fs.readFileSync(path.join(root,'docs/staging-bill-payment-test.sql'),'utf8'));
    });
    await t.test('new loans need a lender party, old ones stay; no payment exceeds what is owed', async () => {
      await db.exec(fs.readFileSync(path.join(root,'docs/staging-loan-party-test.sql'),'utf8'));
    });
    await t.test('the database splits a return: party due first, the rest as cash, never an advance', async () => {
      await db.exec(fs.readFileSync(path.join(root,'docs/staging-return-split-test.sql'),'utf8'));
    });
    await t.test('full database test: every write, normal/edge/invalid/critical, books agree', async () => {
      const out = await db.exec(fs.readFileSync(path.join(root,'docs/staging-full-db-test.sql'),'utf8'));
      const rows = out.find(r => r.rows && r.rows[0] && 'verdict' in r.rows[0]).rows;
      for(const r of rows) console.log(`${r.verdict.padEnd(4)} ${r.area.padEnd(10)} ${r.kind.padEnd(8)} ${r.name}${r.detail ? '  [' + r.detail + ']' : ''}`);
      const failed = rows.filter(r => r.verdict === 'FAIL');
      assert.deepEqual(failed, [], 'full database test has failures');
    });
    await t.test('real-shop test: whole history and a working day on each real shop, rolled back', async () => {
      await db.exec(`do $$ declare s uuid; u uuid; a uuid; b uuid; c uuid; sp uuid; o uuid:=gen_random_uuid(); d jsonb; ln uuid; begin
        insert into auth.users(id,email) values(o,'real-shop-owner@example.invalid');
        insert into shops(name) values('Rahim Traders') returning id into s; perform seed_new_shop(s);
        insert into shop_members(shop_id,user_id,role) values(s,o,'owner');
        select id into u from units where shop_id=s and name='PIECE';
        insert into products(shop_id,name,base_unit_id) values(s,'Bulb 12W',u) returning id into a;
        insert into products(shop_id,name,base_unit_id) values(s,'Switch',u) returning id into b;
        insert into parties(shop_id,name,phone,kind) values(s,'Karim','01711111191','customer') returning id into c;
        insert into parties(shop_id,name,phone,kind) values(s,'Dhaka Supply','01722222292','supplier') returning id into sp;
        perform set_opening_cash(s,jsonb_build_object('business_date',current_date-20,'amount',500));
        perform post_purchase(s,jsonb_build_object('business_date',current_date-20,'party_id',sp,'cash_paid',100,'extra_cost',6,'lines',jsonb_build_array(
          jsonb_build_object('product_id',a,'unit_id',u,'qty_entered',10,'unit_price',33.335),jsonb_build_object('product_id',b,'unit_id',u,'qty_entered',5,'unit_price',20))));
        perform post_purchase(s,jsonb_build_object('business_date',current_date-10,'party_id',sp,'cash_paid',0,'lines',jsonb_build_array(
          jsonb_build_object('product_id',a,'unit_id',u,'qty_entered',4,'unit_price',36))));
        perform post_sale(s,jsonb_build_object('business_date',current_date-15,'pay_in_full',true,'lines',jsonb_build_array(jsonb_build_object('product_id',a,'unit_id',u,'qty_entered',3,'unit_price',45.5))));
        d:=post_sale(s,jsonb_build_object('business_date',current_date-5,'party_id',c,'cash_paid',20,'lines',jsonb_build_array(
          jsonb_build_object('product_id',a,'unit_id',u,'qty_entered',2,'unit_price',46),jsonb_build_object('product_id',b,'unit_id',u,'qty_entered',1,'unit_price',30))));
        select id into ln from sale_lines where sale_id=(d->>'sale_id')::uuid and line_no=2;
        perform post_return(s,jsonb_build_object('business_date',current_date-4,'kind','sale_return','party_id',c,'original_sale_id',(d->>'sale_id')::uuid,'refund_cash',0,
          'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',1,'unit_price',30))));
        perform record_payment(s,jsonb_build_object('business_date',current_date-3,'party_id',c,'party_side','customer','direction','in','amount',25));
        perform post_expense(s,jsonb_build_object('business_date',current_date-2,'amount',40,'note','tea'));
      end $$;`);
      const before=(await db.query('select (select count(*) from sales) s,(select count(*) from cash_ledger) c')).rows[0];
      const out=await db.exec(fs.readFileSync(path.join(root,'docs/staging-real-shop-test.sql'),'utf8'));
      const rows=out.find(r=>r.rows&&r.rows[0]&&'verdict' in r.rows[0]).rows;
      assert.ok(rows.some(r=>r.shop.startsWith('Rahim Traders [')&&r.part==='B day'&&r.verdict==='PASS'),'the working day ran on the real-like shop');
      assert.deepEqual(rows.filter(r=>r.verdict==='FAIL'),[],'real-shop test has failures');
      assert.deepEqual((await db.query('select (select count(*) from sales) s,(select count(*) from cash_ledger) c')).rows[0],before,'nothing was kept');
    });
    await t.test('staging backup roundtrip verifies exact costs and rolls back both shops', async () => {
      const before=(await db.query('select count(*)::int n from shops')).rows[0].n;
      await db.exec(fs.readFileSync(path.join(root,'docs/staging-backup-roundtrip-test.sql'),'utf8'));
      assert.equal((await db.query('select count(*)::int n from shops')).rows[0].n,before);
    });
  } finally { await db.close(); }
});
