-- Exact cost basis for NEW lots. Legacy lots keep NULL and their recorded
-- valuation/COGS; installation never recalculates historical transactions.
begin;
alter table stock_lots add column if not exists cost_basis numeric(18,2)
  check(cost_basis>=0);
alter table adjustments add column if not exists cost_amount numeric(18,2)
  check(cost_amount>=0);
alter table stock_lot_consumption alter column amount drop expression if exists;

create or replace function initialize_lot_cost()
returns trigger language plpgsql security definer set search_path=public as $$
declare total numeric; previous numeric; line_amount numeric; discount numeric; freight numeric;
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
revoke all on function initialize_lot_cost() from public,anon,authenticated;
drop trigger if exists initialize_lot_cost on stock_lots;
create trigger initialize_lot_cost before insert on stock_lots for each row execute function initialize_lot_cost();

create or replace function default_consumption_amount()
returns trigger language plpgsql set search_path=public as $$
begin
  if new.amount is null then new.amount:=round(new.qty*new.unit_cost,2); end if;
  if new.amount<0 then raise exception 'INVALID_COST: consumed cost cannot be negative.'; end if;
  return new;
end $$;
revoke all on function default_consumption_amount() from public,anon,authenticated;
drop trigger if exists default_consumption_amount on stock_lot_consumption;
create trigger default_consumption_amount before insert on stock_lot_consumption for each row execute function default_consumption_amount();

create or replace function consume_one_lot(p_shop uuid,p_lot uuid,p_qty numeric,p_table text,p_id uuid)
returns numeric language plpgsql set search_path=public as $$
declare l stock_lots%rowtype; remaining_cost numeric; taken numeric;
begin
  select * into l from stock_lots where id=p_lot and shop_id=p_shop for update;
  if not found or p_qty<=0 or p_qty>l.qty_remaining then raise exception 'INSUFFICIENT_STOCK: invalid lot consumption.'; end if;
  if l.cost_basis is null then
    taken:=round(p_qty*l.unit_cost,2);
  else
    select l.cost_basis-coalesce(sum(c.amount),0) into remaining_cost
    from stock_lot_consumption c
    left join sale_lines sl on c.consumer_table='sale_lines' and sl.id=c.consumer_id
    left join sales s on s.id=sl.sale_id
    left join return_lines rl on c.consumer_table='return_lines' and rl.id=c.consumer_id
    left join returns r on r.id=rl.return_id
    left join adjustments a on c.consumer_table='adjustments' and a.id=c.consumer_id
    where c.lot_id=l.id and coalesce(s.status,r.status,a.status,'posted')='posted';
    if remaining_cost<0 then raise exception 'LOT_COST_MISMATCH: cost consumption exceeds its basis.'; end if;
    -- Proportion the remaining recorded cents; exhaustion takes the remainder.
    taken:=case when p_qty=l.qty_remaining then remaining_cost
                else round(remaining_cost*p_qty/l.qty_remaining,2) end;
  end if;
  update stock_lots set qty_remaining=qty_remaining-p_qty where id=l.id;
  insert into stock_lot_consumption(shop_id,lot_id,consumer_table,consumer_id,qty,unit_cost,amount)
  values(p_shop,l.id,p_table,p_id,p_qty,l.unit_cost,taken);
  return taken;
end $$;
revoke all on function consume_one_lot(uuid,uuid,numeric,text,uuid) from public,anon,authenticated;

create or replace function consume_fifo(p_shop uuid,p_product uuid,p_qty numeric,p_consumer_table text,p_consumer_id uuid)
returns numeric language plpgsql set search_path=public as $$
declare remaining_qty numeric:=p_qty; total_cost numeric:=0; taken numeric; l record;
begin
  for l in select id,qty_remaining from stock_lots
    where shop_id=p_shop and product_id=p_product and qty_remaining>0
    order by business_date,received_at,lot_seq for update loop
    exit when remaining_qty<=0;
    taken:=least(l.qty_remaining,remaining_qty);
    total_cost:=total_cost+consume_one_lot(p_shop,l.id,taken,p_consumer_table,p_consumer_id);
    remaining_qty:=remaining_qty-taken;
  end loop;
  if remaining_qty>0 then raise exception 'INSUFFICIENT_STOCK: the product is short by %.',remaining_qty; end if;
  return total_cost;
end $$;

create or replace function consume_specific_lot(p_shop uuid,p_purchase_line uuid,p_product uuid,p_qty numeric,p_consumer_table text,p_consumer_id uuid)
returns numeric language plpgsql set search_path=public as $$
declare remaining_qty numeric:=p_qty; total_cost numeric:=0; taken numeric; l record;
begin
  for l in select id,qty_remaining from stock_lots
    where shop_id=p_shop and product_id=p_product and source_table='purchase_lines'
      and source_id=p_purchase_line and qty_remaining>0 order by lot_seq for update loop
    exit when remaining_qty<=0;
    taken:=least(l.qty_remaining,remaining_qty);
    total_cost:=total_cost+consume_one_lot(p_shop,l.id,taken,p_consumer_table,p_consumer_id);
    remaining_qty:=remaining_qty-taken;
  end loop;
  if remaining_qty>0 then total_cost:=total_cost+consume_fifo(p_shop,p_product,remaining_qty,p_consumer_table,p_consumer_id); end if;
  return total_cost;
end $$;

create or replace view v_stock_value with (security_invoker=true) as
with used as (
  select c.lot_id,sum(c.amount) as cost from stock_lot_consumption c
  left join sale_lines sl on c.consumer_table='sale_lines' and sl.id=c.consumer_id
  left join sales s on s.id=sl.sale_id
  left join return_lines rl on c.consumer_table='return_lines' and rl.id=c.consumer_id
  left join returns r on r.id=rl.return_id
  left join adjustments a on c.consumer_table='adjustments' and a.id=c.consumer_id
  where coalesce(s.status,r.status,a.status,'posted')='posted' group by c.lot_id
)
select l.shop_id,l.product_id,sum(l.qty_remaining) as qty_in_lots,
  sum(case when l.cost_basis is null then round(l.qty_remaining*l.unit_cost,2)
           else l.cost_basis-coalesce(u.cost,0) end) as value
from stock_lots l left join used u on u.lot_id=l.id where l.qty_remaining>0 group by l.shop_id,l.product_id;

create or replace function stock_value_on(p_shop uuid,p_date date)
returns numeric language sql stable set search_path=public as $$
with lot as (
  select l.* from stock_lots l
  left join purchase_lines pl on l.source_table='purchase_lines' and pl.id=l.source_id
  left join purchases pu on pu.id=pl.purchase_id
  left join return_lines rl on l.source_table='return_lines' and rl.id=l.source_id
  left join returns r on r.id=rl.return_id
  left join adjustments a on l.source_table='adjustments' and a.id=l.source_id
  where l.shop_id=p_shop and l.business_date<=p_date and coalesce(pu.status,r.status,a.status,'posted')<>'reversed'
), used as (
  select c.lot_id,sum(c.qty) as qty,sum(c.amount) as cost from stock_lot_consumption c join lot l on l.id=c.lot_id
  left join sale_lines sl on c.consumer_table='sale_lines' and sl.id=c.consumer_id
  left join sales s on s.id=sl.sale_id
  left join return_lines rl on c.consumer_table='return_lines' and rl.id=c.consumer_id
  left join returns r on r.id=rl.return_id
  left join adjustments a on c.consumer_table='adjustments' and a.id=c.consumer_id
  where c.shop_id=p_shop and coalesce(s.business_date,r.business_date,a.business_date)<=p_date
    and coalesce(s.status,r.status,a.status,'posted')<>'reversed' group by c.lot_id
)
select coalesce(sum(case when l.cost_basis is null then round(greatest(l.qty_received-coalesce(u.qty,0),0)*l.unit_cost,2)
  else l.cost_basis-coalesce(u.cost,0) end),0) from lot l left join used u on u.lot_id=l.id;
$$;

-- Make partial sale returns distribute the frozen original COGS cumulatively.
-- Keep all party, cash, original-line and quantity safeguards from 66/69.
do $migration$
declare src text; old text;
begin
  select replace(pg_get_functiondef('public._erp69_post_return(uuid,jsonb)'::regprocedure),E'\r','') into src;
  old:=E'v_cost := round(v_qty * (select sl.cogs_amount / nullif(sl.qty_base, 0)\n                                from sale_lines sl where sl.id = v_orig_ln), 2);';
  if position(old in src)>0 then
    src:=replace(src,old,$replacement$v_cost := (select round(sl.cogs_amount*(v_returned_qty+v_qty)/sl.qty_base,2) from sale_lines sl where sl.id=v_orig_ln)
      - (select coalesce(sum(rl.cost_amount),0) from return_lines rl join returns r on r.id=rl.return_id
         where rl.original_sale_line_id=v_orig_ln and r.status='posted');$replacement$);
    execute src;
  elsif position('sl.cogs_amount*(v_returned_qty+v_qty)' in src)=0 then
    raise exception 'MIGRATION_PREREQUISITE: post_return cost body differs from reviewed version.';
  end if;
  select pg_get_functiondef('public._erp69_post_adjustment(uuid,jsonb)'::regprocedure) into src;
  if position('cost_amount = v_consumed' in src)=0 then
    if position('set unit_cost = case' in src)=0 then raise exception 'MIGRATION_PREREQUISITE: adjustment body differs.'; end if;
    execute replace(src,'set unit_cost = case','set cost_amount = v_consumed, unit_cost = case');
  end if;
  -- Profit retains the exact cost of an outbound adjustment.
  select pg_get_functiondef('public.profit_summary(uuid,date,date)'::regprocedure) into src;
  execute replace(src,'round(a.qty_base * a.unit_cost, 2)','coalesce(a.cost_amount, round(a.qty_base * a.unit_cost, 2))');
  -- Export checksums must use the same authoritative lot value as the screen.
  select pg_get_functiondef('public.export_shop_data(uuid)'::regprocedure) into src;
  src:=regexp_replace(src,'\(select coalesce\(sum\(round\(qty_remaining \* unit_cost, 2\)\), 0\)[[:space:]]+from stock_lots where shop_id = p_shop and qty_remaining > 0\)',
    '(select coalesce(sum(value),0) from v_stock_value where shop_id=p_shop)');
  execute src;
end $migration$;
commit;
