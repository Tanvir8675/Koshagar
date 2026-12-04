-- User-approved 2026-10-29: zero-priced goods share freight by base quantity.
-- Requires 76. Changes future lot initialization and read-only reporting.
-- Existing lot costs, documents, payments and ledger rows are NOT rewritten.
begin;
create or replace function initialize_lot_cost()
returns trigger language plpgsql security definer set search_path=public as $$
declare total numeric; previous numeric; line_amount numeric; discount numeric; freight numeric; total_qty numeric; previous_qty numeric;
begin
  if erp_is_restoring(new.shop_id) or new.cost_basis is not null then return new; end if;
  if new.source_table='purchase_lines' then
    select pl.line_total,p.bill_discount,p.extra_cost,
      (select sum(x.line_total) from purchase_lines x where x.purchase_id=pl.purchase_id),
      (select coalesce(sum(x.line_total),0) from purchase_lines x where x.purchase_id=pl.purchase_id and x.line_no<pl.line_no)
    into line_amount,discount,freight,total,previous
    from purchase_lines pl join purchases p on p.id=pl.purchase_id
    where pl.id=new.source_id and pl.shop_id=new.shop_id;
    new.cost_basis:=line_amount;
    if total>0 then
      new.cost_basis:=line_amount
        -(round(discount*(previous+line_amount)/total,2)-round(discount*previous/total,2))
        +(round(freight*(previous+line_amount)/total,2)-round(freight*previous/total,2));
    else
      -- Cumulative quantity shares allocate every freight paisa once.
      select sum(x.qty_base),coalesce(sum(x.qty_base) filter(where x.line_no<pl.line_no),0)
        into total_qty,previous_qty
        from purchase_lines pl join purchase_lines x on x.purchase_id=pl.purchase_id and x.shop_id=pl.shop_id
        where pl.id=new.source_id and pl.shop_id=new.shop_id;
      if total_qty>0 then
        new.cost_basis:=line_amount
          +round(freight*(previous_qty+new.qty_received)/total_qty,2)-round(freight*previous_qty/total_qty,2);
      end if;
    end if;
    -- The rate remains a display/compatibility field; basis is authoritative.
    new.unit_cost:=round(new.cost_basis/new.qty_received,4);
    update purchase_lines set landed_unit_cost=new.unit_cost where id=new.source_id;
  elsif new.source_table='return_lines' then
    select cost_amount into new.cost_basis from return_lines where id=new.source_id and shop_id=new.shop_id;
  else
    new.cost_basis:=round(new.qty_received*new.unit_cost,2);
  end if;
  if new.cost_basis is null then raise exception 'LOT_SOURCE_MISSING: cannot determine the new lot cost.'; end if;
  return new;
end $$;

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
      sum(l.qty_base) over(partition by p.id) as total_qty,
      coalesce(sum(l.qty_base) over(partition by p.id order by l.line_no,l.id rows between unbounded preceding and 1 preceding),0) as previous_qty,
      coalesce(sum(l.line_total) over(partition by p.id order by l.line_no,l.id rows between unbounded preceding and 1 preceding),0) as previous,
      row_number() over(partition by p.id order by l.line_no,l.id) as sequence
    from purchases p join purchase_lines l on l.purchase_id=p.id and l.shop_id=p.shop_id
    where p.shop_id=p_shop and p.status='posted' and p.business_date between p_from and p_to
  ), entries as (
    select product_id,party_id,qty_base as qty,1 as purchase_line,
      line_total + case when total>0 then
        -(round(bill_discount*(previous+line_total)/total,2)-round(bill_discount*previous/total,2))
        +(round(extra_cost*(previous+line_total)/total,2)-round(extra_cost*previous/total,2))
        when total_qty>0 then
          round(extra_cost*(previous_qty+qty_base)/total_qty,2)-round(extra_cost*previous_qty/total_qty,2)
        else 0 end as spend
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

commit;
notify pgrst, 'reload schema';
