-- =========================================================================
-- KoshAgar ERP — 63_close_the_api_surface.sql
--
-- WHAT THE LINTER FOUND, AND WHY IT IS RIGHT
--
-- Supabase's database linter reports two things about this schema:
--
--   ERROR  three views run as their owner, not as whoever is asking
--   WARN   eight functions can be called by `anon` - that is, by anybody with
--          the publishable key, which is printed in the page source
--
-- Both come from a Postgres default rather than a decision anyone made:
--
--   * CREATE FUNCTION grants EXECUTE to PUBLIC, and `anon` is a member of
--     PUBLIC. 16 and 18 each swept that up with a loop over every function
--     then in the schema - and every function written afterwards started life
--     open again. 24, 25, 29, 30, 32, 35, 36 and 59-62 are all after 18.
--
--   * a view runs with its creator's rights unless it is told otherwise, so
--     row level security on the tables underneath is bypassed when the view
--     is read. With one shop in the database nothing leaks today. With two,
--     v_party_due would hand either shop's balances to the other.
--
-- WHAT THIS DOES
--
--   1. Revokes EXECUTE from PUBLIC and anon on every function in public,
--      except the two the login screen must call before anybody has signed in.
--   2. Sets ALTER DEFAULT PRIVILEGES so a function written next month does not
--      re-open the hole. 18 set the grant to `authenticated`; the matching
--      revoke from PUBLIC was missing, which is the whole reason this file
--      exists.
--   3. Turns on security_invoker for every view in public, so a view answers
--      with the reader's own permissions and RLS applies to it exactly as it
--      applies to the tables underneath.
--
-- WHY 3 IS SAFE HERE, CHECKED BEFORE IT WAS WRITTEN
--
-- A signed-in user was asked for each table the views read, through the REST
-- API, with a real token:
--
--   stock_lots 475 · inventory_movements 1556 · party_bills 111
--   payment_allocations 168 · payments 155 · parties 122 · products 358
--   units 11 · loans 1 · cash_ledger 1271 · sales 611 · sale_lines 1079
--
-- All readable under RLS. So the views keep answering; they simply stop
-- answering with more authority than the person asking.
--
-- WHAT THIS DOES NOT DO
--
-- The functions keep SECURITY DEFINER. They must: post_sale writes to a dozen
-- tables in one transaction and checks the caller's membership itself. The
-- linter's remaining "authenticated can execute SECURITY DEFINER" warnings are
-- that design working as intended - a signed-in shopkeeper posting a sale to
-- their own shop. What was wrong was anon being able to reach them at all.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. Nothing for anonymous callers but the door handle
--
-- username_available() and resolve_login_identifier() are called by the login
-- screen before a session exists. They take a username and return whether it
-- is free / which email it belongs to - nothing about anybody's books.
-- -------------------------------------------------------------------------
revoke all on all tables    in schema public from anon;
revoke all on all sequences in schema public from anon;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prokind in ('f', 'p')
       and p.proname not in ('username_available', 'resolve_login_identifier')
       -- An extension that installed itself into public owns its own
       -- functions and their grants. Taking those away breaks the extension
       -- and fixes nothing: they are not what the app exposes.
       and not exists (
         select 1 from pg_depend d
          where d.objid = p.oid and d.deptype = 'e'
       )
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
  end loop;
end $$;

grant execute on function username_available(text)       to anon, authenticated;
grant execute on function resolve_login_identifier(text) to anon, authenticated;

-- -------------------------------------------------------------------------
-- 2. And nothing for the next function either
--
-- Without this line the loop above has to be run again after every migration
-- that adds a function, which is how the schema arrived here twice already.
-- -------------------------------------------------------------------------
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public grant  execute on functions to authenticated;

-- -------------------------------------------------------------------------
-- 3. A view answers with the reader's own rights
--
-- Every view in public, not a list: a list is what goes stale. Views owned by
-- an extension are left alone - they are not ours to change.
-- -------------------------------------------------------------------------
do $$
declare v record;
begin
  for v in
    select c.oid::regclass as rel
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'v'
       and not exists (
         select 1 from pg_depend d
          where d.objid = c.oid and d.deptype = 'e'
       )
  loop
    execute format('alter view %s set (security_invoker = on)', v.rel);
  end loop;
end $$;

-- Altering a view does not touch its grants, but saying so costs nothing and
-- a blank screen because of a missing SELECT is expensive.
grant select on all tables in schema public to authenticated;

-- -------------------------------------------------------------------------
-- 4. Prove it
--
-- The first two must be 0. The third lists what anon may still call, and must
-- be exactly the two login helpers.
-- -------------------------------------------------------------------------
select 'views still running as owner' as check,
       count(*)::text as value
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'v'
   and coalesce((select option_value
                   from pg_options_to_table(c.reloptions)
                  where option_name = 'security_invoker'), 'false') <> 'true'
union all
select 'functions anon can still execute (beyond the two)',
       count(*)::text
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and has_function_privilege('anon', p.oid, 'EXECUTE')
   and p.proname not in ('username_available', 'resolve_login_identifier')
union all
select 'what anon may call',
       coalesce(string_agg(p.proname, ', ' order by p.proname), '(nothing)')
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and has_function_privilege('anon', p.oid, 'EXECUTE');

-- Every view a signed-in user needs, and whether they can still read it.
select table_name,
       has_table_privilege('authenticated', 'public.' || table_name, 'SELECT') as authenticated_can_read
  from information_schema.views
 where table_schema = 'public'
 order by table_name;

select 'anon is locked out; views answer with the reader''s own rights' as note;
