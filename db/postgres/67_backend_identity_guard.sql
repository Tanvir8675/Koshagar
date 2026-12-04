-- Preserve the caller identity through SECURITY DEFINER posting functions.
-- current_user inside a definer call is the function owner, so the previous
-- helper classified ordinary authenticated RPC callers as backend sessions.
-- No business records are modified by this migration.
create or replace function is_backend_session()
returns boolean language plpgsql stable set search_path = public as $$
declare
  v_claim_role text;
  v_session_role text;
  v_bypass boolean;
begin
  begin
    v_claim_role := coalesce(
      nullif(current_setting('request.jwt.claim.role', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
    );
  exception when others then
    return false;
  end;
  if v_claim_role is not null then
    return v_claim_role = 'service_role';
  end if;

  -- SET ROLE is retained across a definer call; current_user is not. Direct
  -- admin connections without SET ROLE are identified by session_user.
  v_session_role := coalesce(nullif(nullif(current_setting('role', true), ''), 'none'), session_user);
  select rolsuper or rolbypassrls into v_bypass
    from pg_roles where rolname = v_session_role;
  return coalesce(v_bypass, false);
end $$;

revoke all on function is_backend_session() from public, anon;
grant execute on function is_backend_session() to authenticated, service_role;
