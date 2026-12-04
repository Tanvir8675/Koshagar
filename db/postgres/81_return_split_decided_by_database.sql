-- Requires 01-80. Forward-only; no historical record is rewritten.
--
-- A return is settled against what the party owes first, and only the rest
-- moves as cash (user rule, 2026-12-04). Until now the BROWSER worked out that
-- split from whatever it had last loaded and sent refund_cash; the database
-- took it on trust. A stale screen (a payment recorded elsewhere after it
-- loaded) therefore left the excess as an open credit - an advance, which the
-- shop does not allow - instead of cash. The database now decides the split at
-- save time, under the shop's finance lock, from the same bills that
-- settle_return_bill() will actually offset, so no part of a return can be left
-- unsettled. A browser-supplied refund_cash is ignored except for backend
-- sessions (import/restore), which replay recorded history as it happened.
begin;

-- How much of a return can be set against the party's open bills right now.
-- Mirrors settle_return_bill()'s target selection exactly; if the two ever
-- disagreed, a return could again leave an unsettled credit.
create or replace function return_credit_capacity(p_shop uuid, p_party uuid, p_kind text)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(greatest(0, bill_balance(b.id))), 0)::numeric(18,2)
  from party_bills b
  where p_party is not null
    and b.shop_id = p_shop
    and b.party_id = p_party
    and b.status = 'open'
    and b.direction = case when p_kind = 'purchase_return' then 'payable' else 'receivable' end
    and b.source_table = case when p_kind = 'purchase_return' then 'purchases' else 'sales' end;
$$;
revoke all on function return_credit_capacity(uuid, uuid, text) from public, anon, authenticated;

do $migration$
declare src text; old_guard text; old_check text; old_result text;
begin
  select replace(pg_get_functiondef('public._erp69_post_return(uuid,jsonb)'::regprocedure), E'\r', '') into src;
  if position('return_credit_capacity(' in src) > 0 then
    raise notice '81 already applied to post_return';
    return;
  end if;

  -- The refund cash guard ran before the amount was known; it moves below.
  old_guard := E'  if v_kind = ''sale_return'' and v_refund > 0 then\n'
            || E'    if v_account is null then v_account := default_cash_account(p_shop); end if;\n'
            || E'    if not v_allow_neg and v_refund > cash_balance_as_of(p_shop, v_account, v_date) + 0.001 then\n'
            || E'      raise exception ''INSUFFICIENT_CASH: refund exceeds available cash on %.'', v_date;\n'
            || E'    end if;\n'
            || E'  end if;\n';
  old_check := E'  if v_refund > v_total then\n'
            || E'    raise exception ''REFUND_EXCEEDS_RETURN: cash refund exceeds the historical return amount.'';\n'
            || E'  end if;\n';
  old_result := E'''total'', v_total, ''cost'', v_totcost);\n  if v_key is not null then';
  if position(old_guard in src) = 0 or position(old_check in src) = 0 or position(old_result in src) = 0 then
    raise exception 'MIGRATION_PREREQUISITE: post_return body differs from the reviewed version.';
  end if;

  src := replace(src, old_guard, E'  -- 81: the refund cash guard runs after the database has decided the refund.\n');
  src := replace(src, old_check,
       E'  -- 81: settle against what the party owes first; only the rest moves as cash.\n'
    || E'  if not is_backend_session() then\n'
    || E'    v_refund := v_total - least(v_total, return_credit_capacity(p_shop, v_party, v_kind));\n'
    || E'  end if;\n'
    || old_check
    || E'  if v_kind = ''sale_return'' and v_refund > 0 then\n'
    || E'    if v_account is null then v_account := default_cash_account(p_shop); end if;\n'
    || E'    if not v_allow_neg and v_refund > cash_balance_as_of(p_shop, v_account, v_date) + 0.001 then\n'
    || E'      raise exception ''INSUFFICIENT_CASH: refund exceeds available cash on %.'', v_date;\n'
    || E'    end if;\n'
    || E'  end if;\n');
  -- The screen reports the split the database made, not its own preview.
  src := replace(src, old_result,
    E'''total'', v_total, ''cost'', v_totcost,\n'
    || E'                                 ''refund_cash'', v_refund, ''credit'', v_total - v_refund);\n  if v_key is not null then');
  execute src;
end $migration$;

select 'returns are now split by the database: due first, the rest as cash' as note;
commit;
