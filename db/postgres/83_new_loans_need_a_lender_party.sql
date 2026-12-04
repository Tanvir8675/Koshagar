-- Requires 01-82. Forward-only; no historical record is rewritten.
--
-- User rule, 2026-12-04: "party chara loan ager gulo thakuk, notun gulai notun
-- rules." A loan with no party raises no payable (12_loans.sql), so the debt
-- cannot be tracked to anyone. The screen already resolves a lender party
-- before posting, but the database is the authority: from now on it refuses
-- a new loan without one.
--
--  * Loans already recorded without a party stay exactly as they are.
--  * Backend sessions (the importer, backup restore, the SQL editor) may still
--    post a party-less loan, because they replay history the old app recorded
--    that way.
begin;

create or replace function post_loan(p_shop uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform validate_financial_payload(p_shop, p_payload);   -- authorizes and locks first
  if nullif(p_payload->>'party_id', '') is null and not is_backend_session() then
    raise exception 'LENDER_PARTY_REQUIRED: a new loan must name the lender as a party (name and phone), so the amount owed can be tracked.';
  end if;
  return _erp69_post_loan(p_shop, p_payload);
end $$;
revoke all on function post_loan(uuid, jsonb) from public, anon;
grant execute on function post_loan(uuid, jsonb) to authenticated, service_role;

select 'new loans now need a lender party; existing loans are unchanged' as note;
commit;
