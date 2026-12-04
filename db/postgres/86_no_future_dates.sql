-- Requires 01-85. Forward-only; no historical record is rewritten.
--
-- User rule, 2026-12-04: an entry cannot be dated after today. A typing slip -
-- 2062 for 2026 - would otherwise put a sale, a payment or a loan years ahead,
-- where it stays out of every report until that day arrives.
--
-- "Today" is the shop's own calendar day (shops.timezone, Asia/Dhaka by
-- default), not the server's. Every financial write - post_*, record_payment,
-- edit_document, remove_document_line - passes through
-- validate_financial_payload, so the rule is said once, there. Backend sessions
-- (import, restore, the SQL editor) are left alone: they replay history.
begin;

do $migration$
declare src text; anchor text := E'    raise exception ''INVALID_PAYLOAD: a document object is required.'';\n  end if;\n';
begin
  select replace(pg_get_functiondef('public.validate_financial_payload(uuid,jsonb)'::regprocedure), E'\r', '') into src;
  if position('FUTURE_DATE' in src) > 0 then return; end if;   -- already applied
  if position(anchor in src) = 0 then
    raise exception 'MIGRATION_PREREQUISITE: validate_financial_payload body differs from the reviewed version.';
  end if;
  src := replace(src, anchor, anchor
    || E'  -- 86: never after the shop''s today.\n'
    || E'  if nullif(p_payload->>''business_date'', '''') is not null and not is_backend_session()\n'
    || E'     and (p_payload->>''business_date'')::date >\n'
    || E'         (now() at time zone coalesce((select timezone from shops where id = p_shop), ''Asia/Dhaka''))::date then\n'
    || E'    raise exception ''FUTURE_DATE: % is after today. An entry cannot be dated in the future.'', p_payload->>''business_date'';\n'
    || E'  end if;\n');
  execute src;
end $migration$;

select 'entries dated after today are refused' as note;
commit;
