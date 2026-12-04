-- Reconcile product discount cents and account-specific opening anchors.
-- Existing invoice amounts, payments and historical lot costs are untouched.
begin;
create or replace function product_sales_summary(p_shop uuid,p_from date,p_to date)
returns table(product_id uuid,qty numeric,revenue numeric,cost numeric)
language sql stable set search_path=public as $$
  with lines as (
    select sl.*,s.bill_discount,
      sum(sl.line_total) over(partition by sl.sale_id) as bill_total,
      coalesce(sum(sl.line_total) over(partition by sl.sale_id order by sl.line_no
        rows between unbounded preceding and 1 preceding),0) as previous_total
    from sale_lines sl join sales s on s.id=sl.sale_id
    where s.shop_id=p_shop and s.status='posted' and s.business_date between p_from and p_to
  ), sold as (
    select l.product_id,sum(l.qty_base) as qty,
      sum(l.line_total-case when l.bill_total>0 then
        round(l.bill_discount*(l.previous_total+l.line_total)/l.bill_total,2)
        -round(l.bill_discount*l.previous_total/l.bill_total,2) else 0 end) as revenue,
      sum(l.cogs_amount) as cost
    from lines l group by l.product_id
  ), returned as (
    select rl.product_id,sum(rl.qty_base) as qty,sum(rl.line_total) as revenue,sum(rl.cost_amount) as cost
    from return_lines rl join returns r on r.id=rl.return_id
    where r.shop_id=p_shop and r.kind='sale_return' and r.status='posted'
      and r.business_date between p_from and p_to group by rl.product_id
  )
  select coalesce(s.product_id,r.product_id),round(coalesce(s.qty,0)-coalesce(r.qty,0),3),
    round(coalesce(s.revenue,0)-coalesce(r.revenue,0),2),round(coalesce(s.cost,0)-coalesce(r.cost,0),2)
  from sold s full outer join returned r on r.product_id=s.product_id;
$$;

create or replace function opening_cash_on(p_shop uuid,p_date date)
returns numeric language sql stable set search_path=public as $$
  -- UI currently uses one drawer. Keeping each anchor separate also preserves
  -- any existing secondary-account records instead of choosing an arbitrary one.
  select round(coalesce(sum(coalesce(a.amount,0)+coalesce(m.amount,0)),0),2)
  from cash_accounts c
  left join lateral (
    select oc.business_date,oc.amount from opening_cash oc
    where oc.shop_id=p_shop and oc.cash_account_id=c.id and oc.business_date<=p_date
    order by oc.business_date desc limit 1
  ) a on true
  left join lateral (
    select sum(case when cl.direction='in' then cl.amount else -cl.amount end) as amount
    from cash_ledger cl where cl.shop_id=p_shop and cl.cash_account_id=c.id
      and cl.business_date>=coalesce(a.business_date,'-infinity'::date)
      and cl.business_date<p_date
  ) m on true
  where c.shop_id=p_shop;
$$;
commit;
