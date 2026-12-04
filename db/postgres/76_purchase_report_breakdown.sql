-- Read-only breakdowns; recorded documents remain unchanged. Requires 75.
begin;
create or replace function purchase_report_breakdown(p_shop uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb;
begin
  if not is_backend_session() and not exists(select 1 from current_shop_ids() s where s=p_shop) then
    raise exception 'NOT_A_MEMBER: no access to these books.';
  end if;
  if p_from is null or p_to is null or p_from>p_to then raise exception 'INVALID_DATE: choose a valid report range.'; end if;
  with lines as (
    select l.*,p.party_id,p.bill_discount,p.extra_cost,
      sum(l.line_total) over(partition by p.id) as total,
      coalesce(sum(l.line_total) over(partition by p.id order by l.line_no,l.id rows between unbounded preceding and 1 preceding),0) as previous,
      row_number() over(partition by p.id order by l.line_no,l.id) as sequence
    from purchases p join purchase_lines l on l.purchase_id=p.id and l.shop_id=p.shop_id
    where p.shop_id=p_shop and p.status='posted' and p.business_date between p_from and p_to
  ), entries as (
    select product_id,party_id,qty_base as qty,1 as purchase_line,
      line_total + case when total>0 then
        -(round(bill_discount*(previous+line_total)/total,2)-round(bill_discount*previous/total,2))
        +(round(extra_cost*(previous+line_total)/total,2)-round(extra_cost*previous/total,2))
        when sequence=1 then extra_cost-bill_discount else 0 end as spend
    from lines
    union all
    select l.product_id,r.party_id,-l.qty_base,0,-l.line_total
    from returns r join return_lines l on l.return_id=r.id and l.shop_id=r.shop_id
    where r.shop_id=p_shop and r.kind='purchase_return' and r.status='posted' and r.business_date between p_from and p_to
  ), products_total as (
    select product_id,sum(qty) as qty,sum(spend) as spend from entries group by product_id
  ), categories_total as (
    select coalesce(nullif(p.category,''),'Uncategorized') as category,sum(e.qty) as qty,sum(e.spend) as spend
    from entries e join products p on p.id=e.product_id and p.shop_id=p_shop
    group by coalesce(nullif(p.category,''),'Uncategorized')
  ), suppliers_total as (
    select e.party_id,coalesce(p.name,'(No Supplier)') as name,sum(e.purchase_line) as count,sum(e.spend) as spend
    from entries e left join parties p on p.id=e.party_id and p.shop_id=p_shop
    group by e.party_id,p.name
  )
  select jsonb_build_object(
    'products',(select coalesce(jsonb_agg(x order by x.spend desc,x.product_id),'[]'::jsonb) from products_total x),
    'categories',(select coalesce(jsonb_agg(x order by x.spend desc,x.category),'[]'::jsonb) from categories_total x),
    'suppliers',(select coalesce(jsonb_agg(x order by x.spend desc,x.party_id),'[]'::jsonb) from suppliers_total x)
  ) into result;
  return result;
end $$;
revoke all on function purchase_report_breakdown(uuid,date,date) from public,anon;
grant execute on function purchase_report_breakdown(uuid,date,date) to authenticated,service_role;
commit;
notify pgrst, 'reload schema';
