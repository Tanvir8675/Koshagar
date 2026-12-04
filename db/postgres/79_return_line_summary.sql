-- Read-only display values, using the same cumulative discount cents as post_return.
-- Remaining goods value excludes freight and is NOT bill due or cash refundable.
begin;
create or replace view public.v_return_line_summary with (security_invoker=true) as
with lines as (
 select sl.shop_id,sl.id line_id,'sale'::text kind,sl.sale_id document_id,
 sl.line_no,sl.qty_base,sl.line_total,s.bill_discount
 from sale_lines sl join sales s on s.id=sl.sale_id and s.shop_id=sl.shop_id where s.status='posted'
 union all
 select pl.shop_id,pl.id,'purchase',pl.purchase_id,pl.line_no,pl.qty_base,pl.line_total,p.bill_discount
 from purchase_lines pl join purchases p on p.id=pl.purchase_id and p.shop_id=pl.shop_id where p.status='posted'
), shares as (
 select l.*,sum(line_total) over(partition by shop_id,kind,document_id) total,
 coalesce(sum(line_total) over(partition by shop_id,kind,document_id order by line_no
 rows between unbounded preceding and 1 preceding),0) previous from lines l
), eligible as (
 select s.*,line_total-case when total>0 then
 round(bill_discount*(previous+line_total)/total,2)-round(bill_discount*previous/total,2)
 else 0 end eligible_amount from shares s
), returned as (
 select rl.shop_id,case when r.kind='sale_return' then rl.original_sale_line_id else rl.original_purchase_line_id end line_id,
 case when r.kind='sale_return' then 'sale' else 'purchase' end kind,
 sum(rl.qty_base) returned_qty,sum(rl.line_total) returned_amount
 from return_lines rl join returns r on r.id=rl.return_id and r.shop_id=rl.shop_id
 where r.status='posted' group by 1,2,3
)
select e.shop_id,e.line_id,e.kind,e.qty_base original_qty,e.eligible_amount,
 coalesce(r.returned_qty,0) returned_qty,coalesce(r.returned_amount,0) returned_amount,
 e.qty_base-coalesce(r.returned_qty,0) remaining_qty,
 e.eligible_amount-coalesce(r.returned_amount,0) remaining_amount
from eligible e left join returned r on r.shop_id=e.shop_id and r.kind=e.kind and r.line_id=e.line_id;
revoke all on public.v_return_line_summary from public,anon;
grant select on public.v_return_line_summary to authenticated,service_role;
commit;
