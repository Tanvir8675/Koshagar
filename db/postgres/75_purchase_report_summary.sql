-- Read-only reporting. Requires 01-74; no historical records are modified.
begin;
create or replace function purchase_report_summary(p_shop uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb;
begin
  if not is_backend_session() and not exists(select 1 from current_shop_ids() s where s=p_shop) then
    raise exception 'NOT_A_MEMBER: no access to these books.';
  end if;
  if p_from is null or p_to is null or p_from>p_to then raise exception 'INVALID_DATE: choose a valid report range.'; end if;
  with documents as (
    select * from purchases where shop_id=p_shop and status='posted' and business_date between p_from and p_to
  ), goods as (
    select coalesce(sum(l.line_total),0) as amount,coalesce(sum(l.qty_base),0) as qty,count(*) as lines
    from purchase_lines l join documents p on p.id=l.purchase_id and p.shop_id=l.shop_id
  ), headers as (
    select coalesce(sum(bill_discount),0) as discount,coalesce(sum(extra_cost),0) as freight,
      count(distinct party_id) as suppliers from documents
  ), returned as (
    select coalesce(sum(l.line_total),0) as amount,coalesce(sum(l.qty_base),0) as qty,count(distinct r.id) as documents
    from returns r join return_lines l on l.return_id=r.id and l.shop_id=r.shop_id
    where r.shop_id=p_shop and r.status='posted' and r.kind='purchase_return' and r.business_date between p_from and p_to
  ), cash as (select * from cash_summary(p_shop,p_from,p_to)), dues as (select * from dues_on(p_shop,p_to))
  select jsonb_build_object(
    'goods_before_bill_discount',g.amount,'bill_discount',h.discount,'freight',h.freight,
    'return_amount',r.amount,'return_count',r.documents,
    'net_purchase_cost',round(g.amount-h.discount+h.freight-r.amount,2),
    'net_qty',g.qty-r.qty,'items_bought',g.lines,'supplier_count',h.suppliers,
    'net_cash_out',round(c.purchase_goods_out+c.purchase_extra_out+c.supplier_payment_out-c.purchase_return_in,2),
    'supplier_payments',c.supplier_payment_out,'supplier_due_as_of',d.supplier_payable,
    'supplier_credit_as_of',d.owed_by_suppliers
  ) into result from goods g cross join headers h cross join returned r cross join cash c cross join dues d;
  return result;
end $$;
revoke all on function purchase_report_summary(uuid,date,date) from public,anon;
grant execute on function purchase_report_summary(uuid,date,date) to authenticated,service_role;
commit;
notify pgrst, 'reload schema';
