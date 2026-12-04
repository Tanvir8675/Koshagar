-- Requires 01-79. Row deletion removes only the selected line.
-- Database-authoritative reverse/repost in one transaction; no history rewrite.
begin;
create or replace function remove_document_line(p_shop uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public as $fn$
declare
 k text:=nullif(p_payload->>'idempotency_key','');
 typ text:=p_payload->>'type'; line_id uuid:=(p_payload->>'line_id')::uuid;
 reason text:=coalesce(nullif(p_payload->>'reason',''),'Selected line removed');
 tab text; lt text; fk text; doc_id uuid; doc jsonb; rows jsonb; ln jsonb;
 kept jsonb:='[]'; old_total numeric:=0; new_total numeric:=0;
 previous numeric:=0; removed numeric; discount numeric:=0; new_discount numeric:=0;
 cash numeric; paid numeric; new_paid numeric; freight numeric:=0;
 account uuid; accounts int; unit uuid; payload jsonb; result jsonb;
 hit record; new_id uuid; after_rows jsonb; n int:=0;
begin
 perform lock_shop_finances(p_shop);
 if k is null then raise exception 'IDEMPOTENCY_KEY_REQUIRED'; end if;
 if typ is null or typ not in ('sale','purchase','return') or line_id is null then raise exception 'INVALID_LINE_TYPE'; end if;
 select operation,i.result into hit from idempotency_keys i where shop_id=p_shop and key=k;
 if found then
  if hit.operation<>'remove_document_line' or hit.result->>'removed_line_id' is distinct from line_id::text
     or hit.result->>'type' is distinct from typ then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
  return hit.result;
 end if;
 tab:=case typ when 'sale' then 'sales' when 'purchase' then 'purchases' else 'returns' end;
 lt:=case typ when 'sale' then 'sale_lines' when 'purchase' then 'purchase_lines' else 'return_lines' end;
 fk:=case typ when 'sale' then 'sale_id' when 'purchase' then 'purchase_id' else 'return_id' end;
 execute format('select %I from %I where id=$1 and shop_id=$2 for update',fk,lt) into doc_id using line_id,p_shop;
 if doc_id is null then raise exception 'DOCUMENT_NOT_FOUND: no such line in this shop.'; end if;
 execute format('select to_jsonb(d) from %I d where id=$1 and shop_id=$2 for update',tab) into doc using doc_id,p_shop;
 if doc->>'status' is distinct from 'posted' then raise exception 'ALREADY_REVERSED: source bill is no longer posted.'; end if;
 perform assert_period_writable(p_shop,(doc->>'business_date')::date);
 execute format('select jsonb_agg(to_jsonb(l) order by line_no,id) from %I l where %I=$1 and shop_id=$2',lt,fk)
  into rows using doc_id,p_shop;
 if jsonb_array_length(rows)=1 then
  result:=reverse_document(p_shop,typ,doc_id,reason);
 else
  select coalesce(sum((x->>'line_total')::numeric),0) into old_total from jsonb_array_elements(rows) x;
  discount:=coalesce((doc->>'bill_discount')::numeric,0);
  freight:=coalesce((doc->>'extra_cost')::numeric,0);
  new_discount:=discount;
  for ln in select * from jsonb_array_elements(rows) loop
   if ln->>'id'=line_id::text then
    removed:=(ln->>'line_total')::numeric;
    if old_total>0 then
     new_discount:=discount-(round(discount*(previous+removed)/old_total,2)-round(discount*previous/old_total,2));
    end if;
   else
    new_total:=new_total+(ln->>'line_total')::numeric;
    if typ='return' then
     kept:=kept||jsonb_build_array(jsonb_build_object('original_line_id',coalesce(ln->>'original_sale_line_id',ln->>'original_purchase_line_id'),
       'qty_base',(ln->>'qty_base')::numeric,'unit_price',(ln->>'unit_price')::numeric));
    else
     unit:=nullif(ln->>'unit_id','')::uuid;
     if unit is null then select id into unit from units where shop_id=p_shop and name=ln->>'unit_name'; end if;
     -- Never silently reinterpret historical units using a changed conversion.
     if unit is null or round(resolve_conversion(p_shop,(ln->>'product_id')::uuid,unit)*(ln->>'qty_entered')::numeric,3)
        is distinct from (ln->>'qty_base')::numeric then raise exception 'HISTORICAL_UNIT_CHANGED: restore the original unit conversion before correcting this bill.'; end if;
     kept:=kept||jsonb_build_array(jsonb_build_object('product_id',ln->>'product_id','unit_id',unit,
       'qty_entered',(ln->>'qty_entered')::numeric,'unit_price',(ln->>'unit_price')::numeric,
       'line_discount',(ln->>'line_discount')::numeric));
    end if;
   end if;
   previous:=previous+(ln->>'line_total')::numeric;
  end loop;
  select count(distinct cash_account_id),coalesce(sum(case when direction='in' then amount else -amount end),0)
   into accounts,cash from cash_ledger where shop_id=p_shop and source_table=tab and source_id=doc_id;
  if accounts>1 then raise exception 'MULTIPLE_CASH_ACCOUNTS: review this bill before removing a line.'; end if;
  select cash_account_id into account from cash_ledger where shop_id=p_shop and source_table=tab and source_id=doc_id limit 1;
  paid:=case when typ='purchase' then greatest(0,abs(cash)-freight) else abs(cash) end;
  -- Same payment-carry rule as bill editing: paid-in-full stays paid-in-full;
  -- partial cash stays capped at the remaining total. Freight is retained.
  new_paid:=case when paid>=old_total-discount-0.001 then new_total-new_discount
                 else least(paid,new_total-new_discount) end;
  payload:=jsonb_build_object('business_date',doc->>'business_date','occurred_at',doc->>'occurred_at',
    'party_id',doc->'party_id','cash_account_id',account,'note',doc->>'note','lines',kept);
  if typ='return' then
   payload:=payload||jsonb_build_object('kind',doc->>'kind','original_sale_id',doc->'original_sale_id',
     'original_purchase_id',doc->'original_purchase_id','refund_cash',new_paid);
  else
   payload:=payload||jsonb_build_object('bill_discount',new_discount,'cash_paid',new_paid,'extra_cost',freight);
  end if;
  -- Existing paid/returned/consumed-stock dependencies remain enforced.
  result:=edit_document(p_shop,typ,doc_id,payload,reason);
  new_id:=(result->>(case typ when 'sale' then 'sale_id' when 'purchase' then 'purchase_id' else 'return_id' end))::uuid;
  execute format('select jsonb_agg(to_jsonb(l) order by line_no,id) from %I l where %I=$1 and shop_id=$2',lt,fk)
   into after_rows using new_id,p_shop;
  if coalesce(jsonb_array_length(after_rows),0)<>jsonb_array_length(kept) then raise exception 'LINE_REMOVAL_MISMATCH'; end if;
  for ln in select * from jsonb_array_elements(rows) loop
   if ln->>'id'=line_id::text then continue; end if;
   if after_rows->n->>'product_id' is distinct from ln->>'product_id'
     or (after_rows->n->>'qty_base')::numeric is distinct from (ln->>'qty_base')::numeric
     or (after_rows->n->>'line_total')::numeric is distinct from (ln->>'line_total')::numeric then
    raise exception 'LINE_REMOVAL_MISMATCH: remaining line amounts changed; correction rolled back.';
   end if;
   n:=n+1;
  end loop;
 end if;
 result:=result||jsonb_build_object('ok',true,'type',typ,'removed_line_id',line_id,'original_document_id',doc_id,
   'remaining_lines',jsonb_array_length(rows)-1);
 perform write_audit(p_shop,'document_line_removed',tab,doc_id,jsonb_build_object('line_id',line_id),result,reason);
 insert into idempotency_keys(shop_id,key,operation,result) values(p_shop,k,'remove_document_line',result);
 return result;
end $fn$;
revoke all on function remove_document_line(uuid,jsonb) from public,anon;
grant execute on function remove_document_line(uuid,jsonb) to authenticated,service_role;
commit;
