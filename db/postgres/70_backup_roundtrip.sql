-- Requires 69. Exact snapshot restore into empty books; no production data repair.
begin;
create table if not exists erp_restore_context(
  shop_id uuid primary key references shops(id) on delete restrict,
  transaction_id bigint not null
);
alter table erp_restore_context enable row level security;
revoke all on erp_restore_context from public,anon,authenticated;
create or replace function erp_is_restoring(p_shop uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from erp_restore_context where shop_id=p_shop and transaction_id=txid_current());
$$;
revoke all on function erp_is_restoring(uuid) from public,anon,authenticated;
-- In a trusted restore, copy recorded history without generating new offsets
-- or rejecting reversed historical allocations. Final graph checks run afterward.
do $migration$
declare fn text; src text;
begin
  foreach fn in array array['check_return_within_original','check_allocation_valid',
    'guard_allocation_after_return','settle_return_bill_after_insert'] loop
    select pg_get_functiondef(to_regprocedure('public.'||fn||'()')) into src;
    if src is null then raise exception 'MIGRATION_PREREQUISITE: missing %',fn; end if;
    if position('erp_is_restoring(new.shop_id)' in src)=0 then
      src:=replace(src,E'\r','');
      src:=regexp_replace(src,'(?im)^begin$',E'begin\n  if erp_is_restoring(new.shop_id) then return new; end if;');
      if position('erp_is_restoring(new.shop_id)' in src)=0 then
        raise exception 'MIGRATION_PREREQUISITE: cannot safely install restore guard for %',fn;
      end if;
      execute src;
    end if;
  end loop;
end $migration$;

create or replace function export_shop_data(p_shop uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_out jsonb;
begin
  -- Membership check: security definer bypasses RLS, so the caller's right to
  -- this shop has to be proven explicitly.
  if not exists (select 1 from shop_members
                  where shop_id = p_shop and user_id = auth.uid()) then
    raise exception 'NOT_A_MEMBER: you do not have access to this shop.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('kosh:finance:'||p_shop::text,0));

  select jsonb_build_object(
    'format_version', 2,
    'exported_at',    now(),
    'shop',           (select to_jsonb(s) from shops s where s.id = p_shop),

    -- Master data
    'units',          coalesce((select jsonb_agg(to_jsonb(u)) from units u where u.shop_id = p_shop), '[]'::jsonb),
    'products',       coalesce((select jsonb_agg(to_jsonb(p)) from products p where p.shop_id = p_shop), '[]'::jsonb),
    'product_units',  coalesce((select jsonb_agg(to_jsonb(pu)) from product_units pu where pu.shop_id = p_shop), '[]'::jsonb),
    'parties',        coalesce((select jsonb_agg(to_jsonb(pt)) from parties pt where pt.shop_id = p_shop), '[]'::jsonb),
    'cash_accounts',  coalesce((select jsonb_agg(to_jsonb(ca)) from cash_accounts ca where ca.shop_id = p_shop), '[]'::jsonb),

    -- Trading documents
    'sales',          coalesce((select jsonb_agg(to_jsonb(x)) from sales x where x.shop_id = p_shop), '[]'::jsonb),
    'sale_lines',     coalesce((select jsonb_agg(to_jsonb(x)) from sale_lines x where x.shop_id = p_shop), '[]'::jsonb),
    'purchases',      coalesce((select jsonb_agg(to_jsonb(x)) from purchases x where x.shop_id = p_shop), '[]'::jsonb),
    'purchase_lines', coalesce((select jsonb_agg(to_jsonb(x)) from purchase_lines x where x.shop_id = p_shop), '[]'::jsonb),
    'returns',        coalesce((select jsonb_agg(to_jsonb(x)) from returns x where x.shop_id = p_shop), '[]'::jsonb),
    'return_lines',   coalesce((select jsonb_agg(to_jsonb(x)) from return_lines x where x.shop_id = p_shop), '[]'::jsonb),
    'adjustments',    coalesce((select jsonb_agg(to_jsonb(x)) from adjustments x where x.shop_id = p_shop), '[]'::jsonb),

    -- Inventory. The lots and their consumption are included so a restored copy
    -- can explain its own COGS, not merely state it.
    'inventory_movements',   coalesce((select jsonb_agg(to_jsonb(x)) from inventory_movements x where x.shop_id = p_shop), '[]'::jsonb),
    'stock_lots',            coalesce((select jsonb_agg(to_jsonb(x)) from stock_lots x where x.shop_id = p_shop), '[]'::jsonb),
    'stock_lot_consumption', coalesce((select jsonb_agg(to_jsonb(x)) from stock_lot_consumption x where x.shop_id = p_shop), '[]'::jsonb),

    -- Money
    'party_bills',         coalesce((select jsonb_agg(to_jsonb(x)) from party_bills x where x.shop_id = p_shop), '[]'::jsonb),
    'party_bill_offsets', coalesce((select jsonb_agg(to_jsonb(x)) from party_bill_offsets x where x.shop_id = p_shop), '[]'::jsonb),
    'payments',            coalesce((select jsonb_agg(to_jsonb(x)) from payments x where x.shop_id = p_shop), '[]'::jsonb),
    'payment_allocations', coalesce((select jsonb_agg(to_jsonb(x)) from payment_allocations x where x.shop_id = p_shop), '[]'::jsonb),
    'cash_ledger',         coalesce((select jsonb_agg(to_jsonb(x)) from cash_ledger x where x.shop_id = p_shop), '[]'::jsonb),
    'expenses',            coalesce((select jsonb_agg(to_jsonb(x)) from expenses x where x.shop_id = p_shop), '[]'::jsonb),
    'capital_movements',   coalesce((select jsonb_agg(to_jsonb(x)) from capital_movements x where x.shop_id = p_shop), '[]'::jsonb),
    'cash_withdrawals',    coalesce((select jsonb_agg(to_jsonb(x)) from cash_withdrawals x where x.shop_id = p_shop), '[]'::jsonb),
    'cash_adjustments',    coalesce((select jsonb_agg(to_jsonb(x)) from cash_adjustments x where x.shop_id = p_shop), '[]'::jsonb),
    'opening_cash',        coalesce((select jsonb_agg(to_jsonb(x)) from opening_cash x where x.shop_id = p_shop), '[]'::jsonb),
    'loans',               coalesce((select jsonb_agg(to_jsonb(x)) from loans x where x.shop_id = p_shop), '[]'::jsonb),

    -- Why things were changed. document_reversals holds the reason a document
    -- was undone; document_edits holds the plain-language note of what a
    -- correction altered ("Price: 85 -> 90"), which the entry screens print
    -- beside the corrected row. Without these a restored copy still has the
    -- right numbers and no account of how it arrived at them.
    'document_reversals', coalesce((select jsonb_agg(to_jsonb(x)) from document_reversals x where x.shop_id = p_shop), '[]'::jsonb),
    'document_edits',     coalesce((select jsonb_agg(to_jsonb(x)) from document_edits x where x.shop_id = p_shop), '[]'::jsonb),

    -- Control
    'accounting_periods', coalesce((select jsonb_agg(to_jsonb(x)) from accounting_periods x where x.shop_id = p_shop), '[]'::jsonb),
    'audit_log',          coalesce((select jsonb_agg(to_jsonb(x)) from audit_log x where x.shop_id = p_shop), '[]'::jsonb),

    -- Figures the file can be checked against without replaying anything.
    -- If a restore does not reproduce these, something was lost in transit.
    'checksums', jsonb_build_object(
      'sales',        (select count(*) from sales where shop_id = p_shop),
      'sale_lines',   (select count(*) from sale_lines where shop_id = p_shop),
      'purchases',    (select count(*) from purchases where shop_id = p_shop),
      'payments',     (select count(*) from payments where shop_id = p_shop),
      'products',     (select count(*) from products where shop_id = p_shop),
      'stock_value',  (select coalesce(sum(round(qty_remaining * unit_cost, 2)), 0)
                         from stock_lots where shop_id = p_shop and qty_remaining > 0),
      'receivable',   (select coalesce(sum(balance), 0) from v_bill_balances
                         where shop_id = p_shop and direction = 'receivable' and balance > 0),
      'payable',      (select coalesce(sum(balance), 0) from v_bill_balances
                         where shop_id = p_shop and direction = 'payable' and balance > 0)
    )
  ) into v_out;

  perform write_audit(p_shop, 'data_exported', 'shops', p_shop, null,
                      v_out->'checksums');

  return v_out;
end $$;

comment on function export_shop_data is
  'Full shop backup as one JSON document: every row, plus the reversal reasons and correction notes that explain them, plus checksums so a restore can be verified rather than assumed. VOLATILE because it records every export in audit_log.';

grant execute on function export_shop_data(uuid) to authenticated;


create or replace function restore_shop_data(p_shop uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  -- Parents before children. stock_lot_consumption points at stock_lots, which
  -- point at purchase_lines, and so on down the list.
  v_tables text[] := array[
    'units', 'products', 'product_units', 'parties', 'cash_accounts',
    'opening_cash',
    'sales', 'sale_lines', 'purchases', 'purchase_lines',
    'returns', 'return_lines', 'adjustments',
    'stock_lots', 'stock_lot_consumption', 'inventory_movements',
    'party_bills', 'payments', 'party_bill_offsets', 'payment_allocations', 'cash_ledger',
    'expenses', 'capital_movements', 'cash_withdrawals', 'cash_adjustments',
    'loans',
    -- Last of the documents: these two only point BACK at rows already
    -- restored, so their references resolve however the list above is ordered.
    'document_reversals', 'document_edits',
    'accounting_periods', 'audit_log'
  ];
  v_table   text;
  v_rows    jsonb;
  v_cols    text;
  v_count   int;
  v_total   int := 0;
  v_report  jsonb := '{}'::jsonb;
  v_verified jsonb;
  v_key text;
  v_default text;
begin
  if not has_shop_role(p_shop, 'owner') then
    raise exception 'NOT_OWNER: only the owner can restore into a set of books.';
  end if;
  perform lock_shop_finances(p_shop);
  if exists(select 1 from shops where id=p_shop and is_archived) then
    raise exception 'SHOP_ARCHIVED: restore into active empty books.';
  end if;
  if coalesce(p_payload->>'format_version', '') <> '2' then
    raise exception
      'WRONG_FILE: this is not a KoshAgar backup file. Choose the .json file the app exported.';
  end if;
  -- shop_is_empty() asks about sales, purchases and payments. A restore also
  -- REPLACES the master data, so anything already pointing at a product would
  -- block that with a foreign key error halfway through - opening stock, for
  -- instance, which is an adjustment and leaves a lot behind. Checked here
  -- rather than widening shop_is_empty(), which other screens rely on.
  if exists(select 1 from cash_ledger where shop_id=p_shop)
     or exists(select 1 from party_bills where shop_id=p_shop)
     or exists(select 1 from opening_cash where shop_id=p_shop and amount<>0)
     or not shop_is_empty(p_shop)
     or exists (select 1 from adjustments        where shop_id = p_shop)
     or exists (select 1 from stock_lots         where shop_id = p_shop)
     or exists (select 1 from returns            where shop_id = p_shop)
     or exists (select 1 from expenses           where shop_id = p_shop)
     or exists (select 1 from cash_withdrawals   where shop_id = p_shop)
     or exists (select 1 from capital_movements  where shop_id = p_shop)
     or exists (select 1 from loans              where shop_id = p_shop) then
    raise exception
      'SHOP_NOT_EMPTY: these books already have entries in them. A restore fills an EMPTY set of books - reset first, then restore into the fresh ones.';
  end if;

  -- ---------------------------------------------------------------------
  -- 1. New id for every row in the file.
  -- ---------------------------------------------------------------------
  -- Qualified pg_temp throughout: this function fixes search_path to public
  -- (as every security definer function here does), so an unqualified temp
  -- table would not be found by its own queries.
  if exists(select 1 from jsonb_array_elements(coalesce(p_payload->'returns','[]'::jsonb)) r where r->>'status'='posted')
     and not (p_payload ? 'party_bill_offsets') then
    raise exception 'BACKUP_VERSION_INCOMPLETE: this older return backup lacks settlement offsets. Re-export from its source before restoring.';
  end if;
  insert into erp_restore_context(shop_id,transaction_id) values(p_shop,txid_current());
  create temporary table _restore_map (
    old_id uuid primary key,
    new_id uuid not null default gen_random_uuid()
  ) on commit drop;

  foreach v_table in array v_tables loop
    if not exists(select 1 from information_schema.columns where table_schema='public' and table_name=v_table and column_name='id' and udt_name='uuid') then continue; end if;
    v_rows := coalesce(p_payload->v_table, '[]'::jsonb);
    insert into pg_temp._restore_map (old_id)
    select distinct (e->>'id')::uuid
      from jsonb_array_elements(v_rows) e
     where e ? 'id' and (e->>'id') is not null
    on conflict (old_id) do nothing;
  end loop;

  -- ---------------------------------------------------------------------
  -- 2. Clear what seed_new_shop() put in the empty shop.
  --
  -- A new shop is created with default units and a cash drawer. The file has
  -- its own, and units are unique per (shop, name), so the seeded PCS would
  -- collide with the restored PCS - and the restored products point at the
  -- file's unit ids, not the seeded ones. The shop is empty, so nothing refers
  -- to these yet. None of these tables carry the no-delete trigger; the
  -- document tables that do are untouched here.
  -- ---------------------------------------------------------------------
  delete from product_units      where shop_id = p_shop;
  delete from products           where shop_id = p_shop;
  delete from units              where shop_id = p_shop;
  delete from opening_cash       where shop_id = p_shop;
  delete from cash_accounts      where shop_id = p_shop;
  delete from parties            where shop_id = p_shop;
  delete from opening_cash       where shop_id = p_shop;
  delete from accounting_periods where shop_id = p_shop;
  delete from document_sequences where shop_id = p_shop;

  -- ---------------------------------------------------------------------
  -- 3. Copy the rows.
  --
  -- The column list comes from the catalogue and skips generated columns:
  -- line_total is computed by the database from qty and price, and cannot be
  -- written to. Everything else is inserted exactly as exported.
  -- ---------------------------------------------------------------------
  foreach v_table in array v_tables loop
    v_rows := coalesce(p_payload->v_table, '[]'::jsonb);
    -- Product insertion seeds a base conversion; replace those seeds with the
    -- exact exported conversions, including their IDs and default flags.
    if v_table='product_units' then delete from product_units where shop_id=p_shop; end if;
    if jsonb_array_length(v_rows) = 0 then continue; end if;

    select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
      into v_cols
      from information_schema.columns
     where table_schema = 'public'
       and table_name = v_table
       and is_generated = 'NEVER'
       -- audit_log.id is a bigserial shared with every other shop's history,
       -- so the copy takes a fresh one rather than the number it had.
       and not (column_name='id' and udt_name in ('int8','int4','int2'));

    -- Serial identities are regenerated; UUID references are remapped below.

    -- Rewrite every row: this shop's id, new ids, references followed through.
    execute format($sql$
      insert into %I (%s)
      select %s
      from jsonb_populate_recordset(null::%I, (
        select coalesce(jsonb_agg(
          (select jsonb_object_agg(k,
             case
               when k = 'shop_id' then to_jsonb($2::text)
               when jsonb_typeof(v) = 'string' and m.new_id is not null
                 then to_jsonb(m.new_id::text)
               else v
             end)
           from jsonb_each(e) kv(k, v)
           left join pg_temp._restore_map m
             on jsonb_typeof(v) = 'string' and m.old_id::text = (v #>> '{}'))
        ), '[]'::jsonb)
        from jsonb_array_elements($1) e
      ))
    $sql$, v_table, v_cols, v_cols, v_table)
    using v_rows, p_shop::text;

    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    v_report := v_report || jsonb_build_object(v_table, v_count);
  end loop;

  -- Validate final relationships and quantities after copying the complete graph.
  if exists(select 1 from v_stock_reconciliation where shop_id=p_shop) then
    raise exception 'RESTORE_STOCK_MISMATCH: ledger quantities do not match lots.';
  end if;
  if exists(select 1 from payment_allocations a join payments p on p.id=a.payment_id join party_bills b on b.id=a.bill_id where a.shop_id=p_shop and (p.shop_id<>p_shop or b.shop_id<>p_shop or p.party_id<>b.party_id))
     or exists(select 1 from party_bill_offsets o join party_bills s on s.id=o.source_bill_id join party_bills t on t.id=o.target_bill_id where o.shop_id=p_shop and (s.shop_id<>p_shop or t.shop_id<>p_shop or s.party_id<>t.party_id or s.direction=t.direction)) then
    raise exception 'RESTORE_RELATIONSHIP_MISMATCH: a settlement references another shop or party.';
  end if;
  if exists(select 1 from v_bill_balances where shop_id=p_shop and balance < -0.001)
     or exists(select 1 from payments p where p.shop_id=p_shop and p.status='posted' and payment_unallocated(p.id)<-0.001) then
    raise exception 'RESTORE_OVERALLOCATION: a bill or payment is over-settled.';
  end if;

  -- ---------------------------------------------------------------------
  -- 4. Restart document numbering above what was restored.
  --
  -- document_sequences is not in the export - it is machinery, not history -
  -- so without this the next sale would be numbered INV-2026-000001 again and
  -- collide with the one that came back from the file.
  -- ---------------------------------------------------------------------
  insert into document_sequences (shop_id, doc_type, year, prefix, last_value)
  select p_shop, d.doc_type, d.yr, d.prefix, max(d.seq)
  from (
    select 'sale' as doc_type, 'INV' as prefix,
           extract(year from business_date)::int as yr,
           coalesce(nullif(regexp_replace(invoice_no, '^.*-', ''), '')::bigint, 0) as seq
      from sales where shop_id = p_shop and invoice_no ~ '-[0-9]+$'
    union all
    select 'purchase', 'PUR', extract(year from business_date)::int,
           coalesce(nullif(regexp_replace(bill_no, '^.*-', ''), '')::bigint, 0)
      from purchases where shop_id = p_shop and bill_no ~ '-[0-9]+$'
    union all
    select case when kind = 'sale_return' then 'sale_return' else 'purchase_return' end,
           case when kind = 'sale_return' then 'SRT' else 'PRT' end,
           extract(year from business_date)::int,
           coalesce(nullif(regexp_replace(return_no, '^.*-', ''), '')::bigint, 0)
      from returns where shop_id = p_shop and return_no ~ '-[0-9]+$'
    union all
    select 'payment', 'PAY', extract(year from business_date)::int,
           coalesce(nullif(regexp_replace(payment_no, '^.*-', ''), '')::bigint, 0)
      from payments where shop_id = p_shop and payment_no ~ '-[0-9]+$'
    union all
    select 'adjustment', 'ADJ', extract(year from business_date)::int,
           coalesce(nullif(regexp_replace(adjustment_no, '^.*-', ''), '')::bigint, 0)
      from adjustments where shop_id = p_shop and adjustment_no ~ '-[0-9]+$'
  ) d
  group by d.doc_type, d.yr, d.prefix
  on conflict (shop_id, doc_type, year)
  do update set last_value = greatest(document_sequences.last_value, excluded.last_value);

  -- The shop's own name, address and phone are in the file too. They are on the
  -- invoice, so a restored set of books that calls itself something else is
  -- wrong in a way the shopkeeper notices immediately.
  update shops
     set name    = coalesce(nullif(trim(p_payload->'shop'->>'name'), ''), name),
         address = coalesce(p_payload->'shop'->>'address', address),
         phone   = coalesce(p_payload->'shop'->>'phone', phone)
   where id = p_shop;

  v_verified:=jsonb_build_object(
    'sales',(select count(*) from sales where shop_id=p_shop),
    'sale_lines',(select count(*) from sale_lines where shop_id=p_shop),
    'purchases',(select count(*) from purchases where shop_id=p_shop),
    'payments',(select count(*) from payments where shop_id=p_shop),
    'products',(select count(*) from products where shop_id=p_shop),
    'stock_value',(select coalesce(sum(value),0) from v_stock_value where shop_id=p_shop),
    'receivable',(select coalesce(sum(balance),0) from v_bill_balances where shop_id=p_shop and direction='receivable' and balance>0),
    'payable',(select coalesce(sum(balance),0) from v_bill_balances where shop_id=p_shop and direction='payable' and balance>0));
  for v_key in select jsonb_object_keys(v_verified) loop
    if p_payload->'checksums' ? v_key and (v_verified->>v_key)::numeric is distinct from (p_payload->'checksums'->>v_key)::numeric then
      raise exception 'RESTORE_CHECKSUM_MISMATCH: % differs from the backup.',v_key;
    end if;
  end loop;
  delete from erp_restore_context where shop_id=p_shop and transaction_id=txid_current();
  perform write_audit(p_shop, 'data_restored', 'shops', p_shop, null,
                      jsonb_build_object('rows', v_total,
                                         'from_export', p_payload->>'exported_at',
                                         'tables', v_report));

  return jsonb_build_object('ok', true, 'shop_id', p_shop, 'rows_restored', v_total,
                            'tables', v_report,
                            'checksums', v_verified);
end $fn$;

grant execute on function restore_shop_data(uuid, jsonb) to authenticated;

comment on function restore_shop_data is
  'Copies an export_shop_data() snapshot into an empty shop, reissuing every id so the original books can still exist beside it. Refuses a non-empty shop, a shop you do not own, and anything that is not a format_version 2 export.';


commit;
