-- Requires 01-68. Forward-only definitions; no historical data is rewritten.
-- Serialize financial writes per shop, including different document types.
-- Check caller authorization before any cached idempotency result is returned.
begin;

create or replace function assert_shop_writer(p_shop uuid)
returns void language plpgsql stable security definer set search_path=public as $$
begin
  if is_backend_session() then
    if not exists(select 1 from shops where id=p_shop) then raise exception 'SHOP_NOT_FOUND: no such shop.'; end if;
    return;
  end if;
  if not exists(select 1 from shop_members where shop_id=p_shop and user_id=auth.uid()) then
    raise exception 'NOT_A_MEMBER: you do not have access to this shop.';
  end if;
  if not has_shop_role(p_shop,'owner') then
    raise exception 'READ_ONLY_ROLE: a viewer cannot change financial records.';
  end if;
end $$;
revoke all on function assert_shop_writer(uuid) from public,anon,authenticated;

create or replace function lock_shop_finances(p_shop uuid)
returns void language plpgsql volatile security definer set search_path=public as $$
begin
  perform assert_shop_writer(p_shop);
  -- A hash collision only serializes unrelated shops; it cannot mix their data.
  perform pg_advisory_xact_lock(hashtextextended('kosh:finance:'||p_shop::text,0));
end $$;
revoke all on function lock_shop_finances(uuid) from public,anon,authenticated;

create or replace function assert_period_writable(p_shop uuid,p_date date)
returns void language plpgsql volatile security definer set search_path=public as $$
declare v_archived boolean;
begin
  perform lock_shop_finances(p_shop);
  select is_archived into v_archived from shops where id=p_shop;
  if coalesce(v_archived,false) then raise exception 'SHOP_ARCHIVED: these books are read only.'; end if;
  if p_date is null then raise exception 'INVALID_DATE: a business date is required.'; end if;
  if not period_is_writable(p_shop,p_date) then
    raise exception 'PERIOD_CLOSED: unlock the period before correcting its records.';
  end if;
end $$;

create or replace function idempotent_hit(p_shop uuid,p_key text)
returns jsonb language plpgsql volatile security definer set search_path=public as $$
declare v_result jsonb;
begin
  perform lock_shop_finances(p_shop);
  select result into v_result from idempotency_keys where shop_id=p_shop and key=p_key;
  return v_result;
end $$;
revoke all on function idempotent_hit(uuid,text) from public,anon,authenticated;

create or replace function validate_financial_payload(p_shop uuid,p_payload jsonb)
returns void language plpgsql security definer set search_path=public as $$
declare k text; n numeric; a uuid; row_data jsonb;
begin
  perform lock_shop_finances(p_shop);
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'INVALID_PAYLOAD: a document object is required.';
  end if;
  foreach k in array array['cash_paid','bill_discount','extra_cost','refund_cash','amount','principal','unit_cost','qty_entered','qty_base'] loop
    if p_payload->>k is not null then
      n:=(p_payload->>k)::numeric;
      if n::text in ('NaN','Infinity','-Infinity') or n<0 then
        raise exception 'INVALID_AMOUNT: % must be finite and nonnegative.',k;
      end if;
    end if;
  end loop;
  if p_payload ? 'lines' then
    if jsonb_typeof(p_payload->'lines') is distinct from 'array' then
      raise exception 'INVALID_LINES: lines must be an array.';
    end if;
    for row_data in select * from jsonb_array_elements(p_payload->'lines') loop
      foreach k in array array['qty_entered','qty_base','unit_price','line_discount','line_total','unit_cost'] loop
        if row_data->>k is not null then
          n:=(row_data->>k)::numeric;
          if n::text in ('NaN','Infinity','-Infinity') or n<0 then
            raise exception 'INVALID_AMOUNT: line % must be finite and nonnegative.',k;
          end if;
        end if;
      end loop;
    end loop;
  end if;
  a:=nullif(p_payload->>'cash_account_id','')::uuid;
  if a is not null and not exists(select 1 from cash_accounts where id=a and shop_id=p_shop and is_active) then
    raise exception 'CASH_ACCOUNT_NOT_FOUND: choose an active account belonging to this shop.';
  end if;
end $$;
revoke all on function validate_financial_payload(uuid,jsonb) from public,anon,authenticated;

-- Preserve the existing posting implementations and their policy/rollback
-- behavior. Only the public entry point gains validation and a transaction lock.
do $migration$
declare name text; impl text;
begin
  foreach name in array array['post_sale','post_purchase','post_return','record_payment',
    'post_expense','post_cash_withdrawal','post_capital_movement','post_adjustment',
    'post_loan','set_opening_cash','post_cash_adjustment'] loop
    impl:='_erp69_'||name;
    if to_regprocedure(format('public.%I(uuid,jsonb)',impl)) is null then
      if to_regprocedure(format('public.%I(uuid,jsonb)',name)) is null then
        raise exception 'MIGRATION_PREREQUISITE: missing %(uuid,jsonb)',name;
      end if;
      execute format('alter function %I(uuid,jsonb) rename to %I',name,impl);
    end if;
    execute format('revoke all on function %I(uuid,jsonb) from public,anon,authenticated',impl);
    execute format($ddl$
      create or replace function %I(p_shop uuid,p_payload jsonb)
      returns jsonb language plpgsql security definer set search_path=public as $body$
      begin
        perform validate_financial_payload(p_shop,p_payload);
        return %I(p_shop,p_payload);
      end $body$
    $ddl$,name,impl);
    execute format('revoke all on function %I(uuid,jsonb) from public,anon',name);
    execute format('grant execute on function %I(uuid,jsonb) to authenticated,service_role',name);
  end loop;
end $migration$;

-- Business policy confirmed 2026-10-27: partial payments are supported;
-- new advances/overpayments are refused. Existing payment history is untouched.
create or replace function record_payment(p_shop uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_result jsonb;
begin
  perform validate_financial_payload(p_shop,p_payload);
  v_result:=_erp69_record_payment(p_shop,p_payload);
  if coalesce((v_result->>'unallocated')::numeric,0)>0 then
    raise exception 'OVERPAYMENT: payment exceeds the outstanding balance on the selected account.';
  end if;
  return v_result;
end $$;

-- Lock before edit dependency checks, not merely in its later posting half.
do $migration$
begin
  if to_regprocedure('public._erp69_edit_document(uuid,text,uuid,jsonb,text)') is null then
    alter function edit_document(uuid,text,uuid,jsonb,text) rename to _erp69_edit_document;
  end if;
end $migration$;
revoke all on function _erp69_edit_document(uuid,text,uuid,jsonb,text) from public,anon,authenticated;
create or replace function edit_document(p_shop uuid,p_type text,p_id uuid,p_payload jsonb,p_reason text default '')
returns jsonb language plpgsql security definer set search_path=public as $$
begin
  perform validate_financial_payload(p_shop,p_payload);
  return _erp69_edit_document(p_shop,p_type,p_id,p_payload,p_reason);
end $$;
revoke all on function edit_document(uuid,text,uuid,jsonb,text) from public,anon;
grant execute on function edit_document(uuid,text,uuid,jsonb,text) to authenticated,service_role;

create or replace function guard_cash_account_shop()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from cash_accounts a where a.id=new.cash_account_id and a.shop_id=new.shop_id) then
    raise exception 'CASH_ACCOUNT_SHOP_MISMATCH: the account and financial record must belong to the same shop.';
  end if;
  return new;
end $$;
revoke all on function guard_cash_account_shop() from public,anon,authenticated;
do $$ declare t text; begin
  foreach t in array array['cash_ledger','payments','opening_cash'] loop
    execute format('drop trigger if exists cash_account_shop_guard on %I',t);
    execute format('create trigger cash_account_shop_guard before insert or update on %I for each row execute function guard_cash_account_shop()',t);
  end loop;
end $$;
commit;
