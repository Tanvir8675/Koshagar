-- =========================================================================
-- KoshAgar ERP — 61_merge_duplicate_parties.sql
--
-- ONE PERSON, ONE ROW
--
-- 02_master_data.sql says it on the column itself:
--
--     'A party who both buys and sells is one row marked "both", not two rows
--      - otherwise their receivable and payable drift apart.'
--
-- They drifted. Twelve names in the first real shop have two rows, and one of
-- them - Roni - is carrying 5,058.00 of receivable on one row and 6,200.00 of
-- payable on the other. 58_due_is_netted_per_party.sql nets a party's two sides
-- into one balance, and cannot, because to the database they are two people.
--
-- WHY THERE ARE TWO
--
-- Not a fault of the import. The old app asked for a phone on a CREDIT record
-- and not on an ordinary purchase, so the same supplier was stored with a phone
-- on the days he was owed money and with none on the days he was paid at once.
-- The import keys a party by phone when there is one and by name when there is
-- not - the same rule the old app itself used - so both apps show these people
-- twice. Nothing was lost or invented; two identities were faithfully carried
-- across.
--
-- Roni is the one true typo: 27 documents carry 013033889842 - twelve digits,
-- one 3 too many - and 16 carry the real 01303889842. The bad one fails the
-- phone check, falls back to the name, and becomes a second Roni.
--
-- WHAT THIS FILE DOES
--
--   1. merge_parties() - moves every reference from one party to another and
--      deletes the empty shell. Six tables point at parties; all six are moved
--      in one transaction, so a merge can never half-happen.
--
--   2. Deletes duplicate rows that reference NOTHING. Six of them exist - a
--      party the import created from a name, whose documents then attached to
--      the phone row instead because their credit record carried the phone.
--      An empty row asserts nothing about who anyone is, so removing it needs
--      no judgement from anybody.
--
--   3. Prints the merges it did NOT do, with the evidence for each, as SQL you
--      can run one line at a time. Whether two names are one human being is the
--      shopkeeper's knowledge, not the database's, so this file will not guess.
--
-- WHAT IT WILL NOT DO
--   Merge anything with money on both sides. That is Roni, and it changes two
--   headline figures - his receivable stops being counted separately from his
--   payable, so both totals fall by 5,058.00 and the truth appears instead:
--   Roni owes the shop 1,142.00. Correct, and too consequential to happen as a
--   side effect of running a file.
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. The merge itself
--
-- security definer so the six moves happen as one privileged act, with the
-- shop checked explicitly inside rather than relying on the caller's RLS - a
-- half-moved party is worse than an unmerged one.
-- -------------------------------------------------------------------------
create or replace function merge_parties(p_shop uuid, p_keep uuid, p_absorb uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_keep    parties%rowtype;
  v_absorb  parties%rowtype;
  v_kind    text;
  v_moved   jsonb := '{}'::jsonb;
  v_n       int;
begin
  if p_keep = p_absorb then
    raise exception 'merge_parties: a party cannot absorb itself';
  end if;

  select * into v_keep   from parties where id = p_keep   and shop_id = p_shop;
  select * into v_absorb from parties where id = p_absorb and shop_id = p_shop;
  if v_keep.id is null   then raise exception 'merge_parties: keeper % is not a party of this shop', p_keep; end if;
  if v_absorb.id is null then raise exception 'merge_parties: absorbed % is not a party of this shop', p_absorb; end if;

  -- Both identified, by different numbers, is not a duplicate - it is two
  -- people, or one person the shopkeeper must decide about. Refused outright.
  if v_keep.phone is not null and v_absorb.phone is not null
     and v_keep.phone <> v_absorb.phone then
    raise exception 'merge_parties: % and % have different phone numbers (% and %). Two numbers is two identities until someone says otherwise.',
      v_keep.name, v_absorb.name, v_keep.phone, v_absorb.phone;
  end if;

  update sales       set party_id = p_keep where party_id = p_absorb and shop_id = p_shop;
  get diagnostics v_n = row_count; v_moved := v_moved || jsonb_build_object('sales', v_n);
  update purchases   set party_id = p_keep where party_id = p_absorb and shop_id = p_shop;
  get diagnostics v_n = row_count; v_moved := v_moved || jsonb_build_object('purchases', v_n);
  update returns     set party_id = p_keep where party_id = p_absorb and shop_id = p_shop;
  get diagnostics v_n = row_count; v_moved := v_moved || jsonb_build_object('returns', v_n);
  update party_bills set party_id = p_keep where party_id = p_absorb and shop_id = p_shop;
  get diagnostics v_n = row_count; v_moved := v_moved || jsonb_build_object('party_bills', v_n);
  update payments    set party_id = p_keep where party_id = p_absorb and shop_id = p_shop;
  get diagnostics v_n = row_count; v_moved := v_moved || jsonb_build_object('payments', v_n);
  update loans       set party_id = p_keep where party_id = p_absorb and shop_id = p_shop;
  get diagnostics v_n = row_count; v_moved := v_moved || jsonb_build_object('loans', v_n);

  -- The surviving row takes the better identity. A phone is what the database
  -- joins people on, so if only the absorbed row had one it moves across;
  -- is_legacy goes with it, because a row with a phone no longer needs the
  -- exemption that let it go without one.
  v_kind := case
              when v_keep.kind = v_absorb.kind then v_keep.kind
              -- 48_lender_party_kind.sql: a lender who also trades is filed as
              -- the thing the shop does with them more often, not as 'both'.
              when v_keep.kind = 'lender'   then v_absorb.kind
              when v_absorb.kind = 'lender' then v_keep.kind
              else 'both'
            end;

  update parties
     set kind      = v_kind,
         phone     = coalesce(v_keep.phone, v_absorb.phone),
         is_legacy = case when coalesce(v_keep.phone, v_absorb.phone) is null
                          then true else v_keep.is_legacy end,
         address   = case when length(trim(v_keep.address)) > 0
                          then v_keep.address else v_absorb.address end,
         updated_at = now()
   where id = p_keep;

  delete from parties where id = p_absorb and shop_id = p_shop;

  return jsonb_build_object(
    'kept',    jsonb_build_object('id', p_keep, 'name', v_keep.name, 'kind', v_kind),
    'absorbed', jsonb_build_object('id', p_absorb, 'name', v_absorb.name),
    'moved',   v_moved
  );
end;
$$;

comment on function merge_parties is
  'Move every document, bill, payment and loan from one party to another and delete the emptied row. Refuses two parties that each carry a different phone number (61_merge_duplicate_parties.sql).';

revoke all on function merge_parties(uuid, uuid, uuid) from public;
grant execute on function merge_parties(uuid, uuid, uuid) to service_role;

-- -------------------------------------------------------------------------
-- 2. Remove the duplicate rows that reference nothing
--
-- A row with no phone, sharing its name with another party in the same shop,
-- and named by not one document, bill, payment or loan. There is nothing to
-- merge and nothing to decide: it is an empty label.
-- -------------------------------------------------------------------------
delete from parties p
 where p.phone is null
   and exists (
     select 1 from parties q
      where q.shop_id = p.shop_id
        and q.id <> p.id
        and lower(trim(q.name)) = lower(trim(p.name))
   )
   and not exists (select 1 from sales       x where x.party_id = p.id)
   and not exists (select 1 from purchases   x where x.party_id = p.id)
   and not exists (select 1 from returns     x where x.party_id = p.id)
   and not exists (select 1 from party_bills x where x.party_id = p.id)
   and not exists (select 1 from payments    x where x.party_id = p.id)
   and not exists (select 1 from loans       x where x.party_id = p.id);

-- -------------------------------------------------------------------------
-- 3. What is left, and the line that would fix each one
--
-- Read the money columns before running any of these. Where one side is zero,
-- the merge cannot move a headline figure - it only stops one supplier
-- appearing twice in a list. Where both sides carry money, the two balances
-- become one and the totals change, which is the point and also the reason it
-- is not done here.
-- -------------------------------------------------------------------------
with dup as (
  select p.*,
         lower(trim(p.name)) as key,
         count(*) over (partition by p.shop_id, lower(trim(p.name))) as siblings
    from parties p
),
sized as (
  select d.*,
         coalesce((select sum(x.receivable) from v_party_due x where x.party_id = d.id), 0) as receivable,
         coalesce((select sum(x.payable)    from v_party_due x where x.party_id = d.id), 0) as payable,
         (select count(*) from sales       x where x.party_id = d.id)
       + (select count(*) from purchases   x where x.party_id = d.id)
       + (select count(*) from returns     x where x.party_id = d.id)
       + (select count(*) from party_bills x where x.party_id = d.id)
       + (select count(*) from payments    x where x.party_id = d.id)
       + (select count(*) from loans       x where x.party_id = d.id) as documents
    from dup d
   where d.siblings > 1
)
select a.name,
       a.phone            as keep_phone,
       b.phone            as absorb_phone,
       a.documents        as keep_documents,
       b.documents        as absorb_documents,
       b.receivable       as absorb_receivable,
       b.payable          as absorb_payable,
       case
         when a.receivable > 0 and b.payable  > 0 then 'BOTH SIDES CARRY MONEY - decide first'
         when a.payable    > 0 and b.receivable > 0 then 'BOTH SIDES CARRY MONEY - decide first'
         when b.receivable = 0 and b.payable = 0    then 'safe - no figure moves'
         else 'check the money columns'
       end                as verdict,
       format('select merge_parties(%L, %L, %L);', a.shop_id, a.id, b.id) as run_this
  from sized a
  join sized b
    on b.shop_id = a.shop_id and b.key = a.key and b.id <> a.id
 -- The row that already has a phone keeps its identity; where neither has one,
 -- the one carrying more of the history does.
 where (a.phone is not null and b.phone is null)
    or (a.phone is null and b.phone is null and a.documents >= b.documents and a.id < b.id)
 order by a.name;

select 'empty duplicate parties removed; merge_parties() is ready for the rest' as note;
