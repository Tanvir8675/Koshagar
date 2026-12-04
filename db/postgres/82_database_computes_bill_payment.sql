-- Requires 01-81. Forward-only; no historical record is rewritten.
--
-- User rule, 2026-12-04: "browser shudhu amar kach theke input nibe, then
-- database shob calculation and store korbe, and again browser database theke
-- result ke dekhabe." Three figures were still worked out by the browser:
--
--  1. A bill paid in full sent cash_paid = the BROWSER's total. A paisa of
--     rounding difference left a phantom due, or refused the save.
--     Now the screen sends pay_in_full and the database pays its own total.
--  2. A bill discount given as a percentage was turned into taka by the
--     browser (in floating point). Now the screen sends bill_discount_percent
--     and the database computes round(gross x % / 100, 2), never above gross.
--  3. Editing a bill: the browser decided how much of the old payment to keep.
--     Now the screen sends keep_payment and the database applies the same rule
--     line removal (80) uses: paid in full stays paid in full; a part payment
--     is kept, but never above the new total (the excess is refunded).
--
-- Callers that send explicit figures (imports, restores, older screens) are
-- unaffected: every new behaviour is opt-in through these payload flags.
begin;

create or replace function bill_discount_from_percent(p_gross numeric, p_percent numeric)
returns numeric language plpgsql immutable set search_path = public as $$
begin
  if p_percent is null or p_percent::text = 'NaN' or p_percent < 0 or p_percent > 100 then
    raise exception 'INVALID_DISCOUNT: a discount percentage must be between 0 and 100.';
  end if;
  return least(greatest(p_gross, 0), round(greatest(p_gross, 0) * p_percent / 100, 2));
end $$;
revoke all on function bill_discount_from_percent(numeric, numeric) from public, anon, authenticated;

do $migration$
declare src text; anchor text;
begin
  -- ---- sales --------------------------------------------------------------
  select replace(pg_get_functiondef('public._erp69_post_sale(uuid,jsonb)'::regprocedure), E'\r', '') into src;
  if position('bill_discount_percent' in src) = 0 then
    anchor := E'  v_net := v_gross - v_discount;\n';
    if position(anchor in src) = 0 or position(E'raise exception ''CASH_EXCEEDS_TOTAL: received' in src) = 0 then
      raise exception 'MIGRATION_PREREQUISITE: post_sale body differs from the reviewed version.';
    end if;
    src := replace(src, anchor,
         E'  -- 82: the database turns a percentage into taka, then settles "paid in full".\n'
      || E'  if p_payload ? ''bill_discount_percent'' then\n'
      || E'    v_discount := bill_discount_from_percent(v_gross, (p_payload->>''bill_discount_percent'')::numeric);\n'
      || E'    update sales set bill_discount = v_discount where id = v_id;\n'
      || E'  end if;\n'
      || anchor
      || E'  if coalesce((p_payload->>''pay_in_full'')::boolean, false) then\n'
      || E'    v_cash_paid := v_net;\n'
      || E'  elsif coalesce((p_payload->>''cap_cash_to_total'')::boolean, false) then\n'
      || E'    v_cash_paid := least(v_cash_paid, v_net);\n'
      || E'  end if;\n');
    execute src;
  end if;

  -- ---- purchases ----------------------------------------------------------
  select replace(pg_get_functiondef('public._erp69_post_purchase(uuid,jsonb)'::regprocedure), E'\r', '') into src;
  if position('bill_discount_percent' in src) = 0 then
    anchor := E'  v_goods := v_gross - v_discount;\n';
    if position(anchor in src) = 0 or position(E'raise exception ''CASH_EXCEEDS_TOTAL: paid % against goods' in src) = 0 then
      raise exception 'MIGRATION_PREREQUISITE: post_purchase body differs from the reviewed version.';
    end if;
    src := replace(src, anchor,
         E'  -- 82: the database turns a percentage into taka, then settles "paid in full".\n'
      || E'  if p_payload ? ''bill_discount_percent'' then\n'
      || E'    v_discount := bill_discount_from_percent(v_gross, (p_payload->>''bill_discount_percent'')::numeric);\n'
      || E'    update purchases set bill_discount = v_discount where id = v_id;\n'
      || E'  end if;\n'
      || anchor
      || E'  if coalesce((p_payload->>''pay_in_full'')::boolean, false) then\n'
      || E'    v_cash_paid := v_goods;\n'
      || E'  elsif coalesce((p_payload->>''cap_cash_to_total'')::boolean, false) then\n'
      || E'    v_cash_paid := least(v_cash_paid, v_goods);\n'
      || E'  end if;\n');
    execute src;
  end if;
end $migration$;

-- ---- editing: the database decides what payment the corrected bill keeps ----
create or replace function edit_document(p_shop uuid, p_type text, p_id uuid, p_payload jsonb, p_reason text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_payload jsonb := p_payload;
  v_cash numeric(18,2);
  v_paid numeric(18,2);
  v_old  numeric(18,2);
  v_extra numeric(18,2);
begin
  perform validate_financial_payload(p_shop, p_payload);   -- authorizes and locks first
  if p_type in ('sale', 'purchase') and coalesce((p_payload->>'keep_payment')::boolean, false) then
    select coalesce(sum(case when direction = 'in' then amount else -amount end), 0) into v_cash
    from cash_ledger where shop_id = p_shop
      and source_table = case when p_type = 'sale' then 'sales' else 'purchases' end
      and source_id = p_id;
    if p_type = 'sale' then
      select sum(l.line_total) - max(s.bill_discount) into v_old
      from sales s join sale_lines l on l.sale_id = s.id
      where s.id = p_id and s.shop_id = p_shop;
      v_paid := greatest(0, v_cash);
    else
      -- A purchase's cash row is goods + carrying; the supplier is never owed
      -- the carrying (28), so it is split back out before deciding what was paid.
      select sum(l.line_total) - max(pu.bill_discount), max(pu.extra_cost) into v_old, v_extra
      from purchases pu join purchase_lines l on l.purchase_id = pu.id
      where pu.id = p_id and pu.shop_id = p_shop;
      v_paid := greatest(0, abs(v_cash) - coalesce(v_extra, 0));
    end if;
    v_payload := v_payload - 'keep_payment' - 'cash_paid' - 'pay_in_full' - 'cap_cash_to_total';
    if v_old is not null and v_paid >= v_old - 0.001 then
      v_payload := v_payload || jsonb_build_object('pay_in_full', true);
    else
      v_payload := v_payload || jsonb_build_object('cash_paid', v_paid, 'cap_cash_to_total', true);
    end if;
  end if;
  return _erp69_edit_document(p_shop, p_type, p_id, v_payload, p_reason);
end $$;
revoke all on function edit_document(uuid, text, uuid, jsonb, text) from public, anon;
grant execute on function edit_document(uuid, text, uuid, jsonb, text) to authenticated, service_role;

select 'the database now computes paid-in-full, percentage discounts and edit carry-over' as note;
commit;
