begin;

-- Read-only invoice settlement. Original document amounts remain unchanged.
create or replace function invoice_settlement(p_shop uuid, p_kind text, p_number text)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare v_id uuid; v_total numeric; v_source text; v_initial numeric;
  v_paid numeric; v_due numeric;
begin
  if not exists (select 1 from current_shop_ids() s where s=p_shop) then
    raise exception 'NOT_A_MEMBER';
  end if;
  if p_kind='sale' then
    v_source:='sales';
    select s.id, coalesce((select sum(l.line_total) from sale_lines l where l.sale_id=s.id),0)-s.bill_discount
      into v_id,v_total from sales s where s.shop_id=p_shop and s.invoice_no=p_number and s.status='posted';
  elsif p_kind='purchase' then
    v_source:='purchases';
    select p.id, coalesce((select sum(l.line_total) from purchase_lines l where l.purchase_id=p.id),0)-p.bill_discount
      into v_id,v_total from purchases p where p.shop_id=p_shop and p.bill_no=p_number and p.status='posted';
  else raise exception 'INVALID_DOCUMENT_TYPE';
  end if;
  if v_id is null then raise exception 'DOCUMENT_NOT_FOUND'; end if;
  select coalesce(sum(b.amount),0),coalesce(sum(v.allocated),0),coalesce(sum(v.balance),0)
    into v_initial,v_paid,v_due
    from party_bills b left join v_bill_balances v on v.bill_id=b.id
    where b.shop_id=p_shop and b.source_table=v_source and b.source_id=v_id and b.status='open';
  return jsonb_build_object('total',v_total,'paid_at_posting',v_total-v_initial,
    'later_payments',v_paid,'return_adjustment',v_initial-v_paid-v_due,'due',v_due);
end $$;
revoke all on function invoice_settlement(uuid,text,text) from public,anon;
grant execute on function invoice_settlement(uuid,text,text) to authenticated;
commit;
