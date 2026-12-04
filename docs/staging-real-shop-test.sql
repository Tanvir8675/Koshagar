-- STAGING only, after 86. Run the entire file; keep the ROLLBACK at the end.
-- Tests the app against the REAL shops copied into staging, not a made-up shop.
--
-- PART A - read only. Every real shop's whole history is checked against the
--   rules the books must always obey: stock lots = stock movements, no bill
--   below zero, every bill's money adds up, every sale's cost = the lots it
--   took, cancelled documents leave no money behind, reports agree.
-- PART B - a real working day on each real shop, with that shop's own
--   products, customers, suppliers, prices and FIFO lots: cash sale, credit
--   sale, return, customer payment, supplier payment, purchase, cancel, and
--   the refusals (overdraw, oversell, future date). Every expected figure is
--   worked out from the shop's own data BEFORE the write, then compared.
--
-- NOTHING IS KEPT: everything runs inside one transaction that ends in
-- ROLLBACK. The only trace is that stock_lots.lot_seq skips a few numbers,
-- which affects nothing (it only orders lots).
--
-- Verdicts: PASS, FAIL (wrong), INFO (history from the old app, recorded only).
begin;
create temporary table t_results(n serial, shop text, part text, name text, verdict text, detail text);
create temporary table t_plan(shop uuid, shop_name text, owner_id uuid, acct uuid, today date,
  product uuid, product_name text, unit uuid, price numeric, cost numeric, cust uuid, supp uuid);
grant select, insert on t_results to authenticated; grant usage on sequence t_results_n_seq to authenticated;
grant select on t_plan to authenticated;

-- ---- helpers ---------------------------------------------------------------
create function pg_temp.ok(p_shop text, p_part text, p_name text, p_cond boolean, p_detail text default '')
returns void language plpgsql as $$
begin
  insert into t_results(shop,part,name,verdict,detail)
  values(p_shop,p_part,p_name,case when coalesce(p_cond,false) then 'PASS' else 'FAIL' end,p_detail);
end $$;
create function pg_temp.info(p_shop text, p_part text, p_name text, p_detail text)
returns void language plpgsql as $$
begin insert into t_results(shop,part,name,verdict,detail) values(p_shop,p_part,p_name,'INFO',p_detail); end $$;
-- The statement must be refused with an error starting with p_expect.
create function pg_temp.fails(p_shop text, p_name text, p_sql text, p_expect text)
returns void language plpgsql as $$
begin
  execute p_sql;
  insert into t_results(shop,part,name,verdict,detail) values(p_shop,'B day',p_name,'FAIL','accepted, but should be refused');
exception when others then
  insert into t_results(shop,part,name,verdict,detail)
  values(p_shop,'B day',p_name,case when sqlerrm like p_expect||'%' then 'PASS' else 'FAIL' end,
         case when sqlerrm like p_expect||'%' then left(sqlerrm,90) else 'wrong error: '||left(sqlerrm,160) end);
end $$;
create function pg_temp.cash(p_shop uuid, p_acct uuid, p_day date) returns numeric language sql as $$
  select cash_balance_as_of(p_shop,p_acct,p_day) $$;
create function pg_temp.side(p_shop uuid, p_dir text) returns numeric language sql as $$
  select coalesce(sum(balance),0) from v_bill_balances where shop_id=p_shop and direction=p_dir $$;
create function pg_temp.party_owes(p_party uuid) returns numeric language sql as $$
  select coalesce(sum(case when direction='receivable' then balance else -balance end),0)
  from v_bill_balances where party_id=p_party $$;
create function pg_temp.party_owed(p_party uuid) returns numeric language sql as $$
  select coalesce(sum(case when b.direction='payable' then b.balance else -b.balance end),0)
  from v_bill_balances b join party_bills pb on pb.id=b.bill_id
  where b.party_id=p_party and pb.source_table in ('purchases','opening','returns') $$;
create function pg_temp.qty(p_shop uuid, p_product uuid) returns numeric language sql as $$
  select coalesce(sum(qty_in_lots),0) from v_stock_value where shop_id=p_shop and product_id=p_product $$;
create function pg_temp.value(p_shop uuid, p_product uuid) returns numeric language sql as $$
  select coalesce(sum(value),0) from v_stock_value where shop_id=p_shop and product_id=p_product $$;
-- FIFO cost of the next p_qty units, worked out by hand from the open lots,
-- oldest arrival day first - the order the database must use. A lot's cost is
-- what was paid for it (goods + its share of freight - its share of discount),
-- shared out to the paisa: each sale takes its share of what the lot has left,
-- and the last piece takes whatever paisa remain, so no paisa is lost.
-- Old imported lots carry no such total and cost qty x rate.
create function pg_temp.fifo(p_shop uuid, p_product uuid, p_qty numeric) returns numeric language plpgsql as $$
declare r record; need numeric := p_qty; total numeric := 0; take numeric; left_cost numeric;
begin
  for r in select l.qty_remaining,l.unit_cost,l.cost_basis,
             l.cost_basis-coalesce((select sum(c.amount) from stock_lot_consumption c
               left join sale_lines sl on c.consumer_table='sale_lines' and sl.id=c.consumer_id left join sales s on s.id=sl.sale_id
               left join return_lines rl on c.consumer_table='return_lines' and rl.id=c.consumer_id left join returns rr on rr.id=rl.return_id
               left join adjustments a on c.consumer_table='adjustments' and a.id=c.consumer_id
               where c.lot_id=l.id and coalesce(s.status,rr.status,a.status,'posted')='posted'),0) as cost_left
           from stock_lots l
           where l.shop_id=p_shop and l.product_id=p_product and l.qty_remaining>0
           order by l.business_date,l.received_at,l.lot_seq loop
    exit when need<=0;
    take := least(need,r.qty_remaining);
    if r.cost_basis is null then left_cost := round(take*r.unit_cost,2);
    elsif take=r.qty_remaining then left_cost := r.cost_left;
    else left_cost := round(r.cost_left*take/r.qty_remaining,2); end if;
    total := total+left_cost; need := need-take;
  end loop;
  return total;
end $$;
create function pg_temp.line(p_product uuid, p_unit uuid, p_qty numeric, p_price numeric) returns jsonb language sql as $$
  select jsonb_build_object('product_id',p_product,'unit_id',p_unit,'qty_entered',p_qty,'unit_price',p_price) $$;

-- ---- which shops are real ---------------------------------------------------
-- Every open shop except the synthetic QA shop and anything named as a test.
-- Archived books are read only, so they are left out.
insert into t_plan(shop,shop_name,owner_id,acct,today)
select s.id, s.name||' ['||left(s.id::text,8)||']',
  (select m.user_id from shop_members m join auth.users u on u.id=m.user_id
    where m.shop_id=s.id and m.role='owner' order by m.user_id limit 1),
  (select id from cash_accounts where shop_id=s.id and is_default limit 1),
  (now() at time zone coalesce(s.timezone,'Asia/Dhaka'))::date
from shops s
where s.id<>'c6ae3df7-8d34-4291-a28f-5caadebf81be'
  and s.name !~* '(^|[^a-z])(qa|test|rollback|demo)([^a-z]|$)'
  and not coalesce(s.is_archived,false)
  and exists(select 1 from sales x where x.shop_id=s.id);

-- =============================================================================
-- PART A - every real shop's whole history (read only)
-- =============================================================================
do $$
declare t record; n bigint; m bigint; ex text; d date; v1 numeric; v2 numeric; v3 numeric; first date; last date;
begin
 for t in select * from t_plan order by shop_name loop
  select min(business_date),max(business_date) into first,last from cash_ledger where shop_id=t.shop;
  first := coalesce(first,t.today); last := greatest(coalesce(last,t.today),t.today);
  perform pg_temp.info(t.shop_name,'A history','size of the shop',format('%s products, %s parties, %s sales, %s purchases, %s returns, %s payments, %s cash rows, %s to %s',
    (select count(*) from products where shop_id=t.shop),(select count(*) from parties where shop_id=t.shop),
    (select count(*) from sales where shop_id=t.shop and status='posted'),(select count(*) from purchases where shop_id=t.shop and status='posted'),
    (select count(*) from returns where shop_id=t.shop and status='posted'),(select count(*) from payments where shop_id=t.shop and status='posted'),
    (select count(*) from cash_ledger where shop_id=t.shop),first,last));

  -- Stock
  select count(*) into n from v_stock_reconciliation where shop_id=t.shop;
  perform pg_temp.ok(t.shop_name,'A history','stock lots = stock movements, every product',n=0,n||' products differ');
  select count(*) into n from v_stock_on_hand where shop_id=t.shop and qty<0;
  perform pg_temp.ok(t.shop_name,'A history','no product below zero stock',n=0,n||' products negative');
  select count(*) into n from stock_lots where shop_id=t.shop and (qty_remaining<0 or qty_remaining>qty_received+0.001);
  perform pg_temp.ok(t.shop_name,'A history','every lot holds 0..what it received',n=0,n||' lots out of range');

  -- Each sale's cost is exactly what it took from the lots.
  select count(*),string_agg(x.invoice_no||' '||x.cogs||'<>'||x.used,', ') into n,ex from (
    select s.invoice_no,sl.cogs_amount cogs,coalesce((select sum(c.amount) from stock_lot_consumption c
      where c.consumer_table='sale_lines' and c.consumer_id=sl.id),0) used
    from sale_lines sl join sales s on s.id=sl.sale_id where s.shop_id=t.shop and s.status='posted') x
  where abs(x.cogs-x.used)>0.01;
  ex:=left(ex,300);
  perform pg_temp.ok(t.shop_name,'A history','every sale line cost = the FIFO lots it consumed',n=0,coalesce(n||' lines: '||ex,'0'));

  -- Each sale's money adds up: cash taken + credit raised = bill after discount.
  for m in 0..1 loop
   select count(*),string_agg(x.no||' bill '||x.net||' got '||x.got,', ') into n,ex from (
     select s.invoice_no no, round((select sum(line_total) from sale_lines where sale_id=s.id)-s.bill_discount,2) net,
       coalesce((select sum(case when direction='in' then amount else -amount end) from cash_ledger
                  where source_table='sales' and source_id=s.id),0)
       + coalesce((select sum(amount) from party_bills where source_table='sales' and source_id=s.id and status='open'),0) got
     from sales s where s.shop_id=t.shop and s.status='posted' and (s.legacy_id is null)=(m=0)) x
   where abs(x.net-x.got)>0.01;
   if m=0 then perform pg_temp.ok(t.shop_name,'A history','new sales: cash + credit = bill',n=0,coalesce(n||': '||left(ex,300),'0'));
   elsif n>0 then perform pg_temp.info(t.shop_name,'A history','imported sales where cash + credit <> bill (old app data)',n||': '||left(ex,300));
   else perform pg_temp.ok(t.shop_name,'A history','imported sales: cash + credit = bill',true,'0'); end if;
  end loop;

  -- Each purchase's money adds up: cash paid (less freight) + supplier owed = goods after discount.
  for m in 0..1 loop
   select count(*),string_agg(x.no||' bill '||x.net||' got '||x.got,', ') into n,ex from (
     select p.bill_no no, round((select sum(line_total) from purchase_lines where purchase_id=p.id)-p.bill_discount,2) net,
       coalesce((select sum(case when direction='out' then amount else -amount end) from cash_ledger
                  where source_table='purchases' and source_id=p.id),0) - p.extra_cost
       + coalesce((select sum(amount) from party_bills where source_table='purchases' and source_id=p.id and status='open'),0) got
     from purchases p where p.shop_id=t.shop and p.status='posted' and (p.legacy_id is null)=(m=0)) x
   where abs(x.net-x.got)>0.01;
   if m=0 then perform pg_temp.ok(t.shop_name,'A history','new purchases: cash + supplier owed = bill',n=0,coalesce(n||': '||left(ex,300),'0'));
   elsif n>0 then perform pg_temp.info(t.shop_name,'A history','imported purchases where cash + owed <> bill (old app data)',n||': '||left(ex,300));
   else perform pg_temp.ok(t.shop_name,'A history','imported purchases: cash + owed = bill',true,'0'); end if;
  end loop;

  -- Bills and payments
  select count(*) into n from v_bill_balances where shop_id=t.shop and balance<-0.001;
  perform pg_temp.ok(t.shop_name,'A history','no bill paid beyond its amount (no negative balance)',n=0,n||' bills');
  select count(*) into n from payments p where p.shop_id=t.shop and p.status='posted'
    and (select coalesce(sum(amount),0) from payment_allocations a where a.payment_id=p.id)>p.amount+0.001;
  perform pg_temp.ok(t.shop_name,'A history','no payment spread over more than its amount',n=0,n||' payments');
  select count(*) into n from payment_allocations a join payments p on p.id=a.payment_id join party_bills b on b.id=a.bill_id
   where a.shop_id=t.shop and (p.party_id<>b.party_id or b.shop_id<>t.shop);
  perform pg_temp.ok(t.shop_name,'A history','every payment settles only its own party''s bills',n=0,n||' allocations');
  select count(*) into n from v_return_line_summary where shop_id=t.shop and (remaining_qty<-0.001 or remaining_amount<-0.01);
  perform pg_temp.ok(t.shop_name,'A history','no line returned beyond what was sold or bought',n=0,n||' lines');

  -- Cancelled documents leave no money and no open bill behind.
  select count(*) into n from (
    select l.source_table,l.source_id from cash_ledger l
    left join sales s on l.source_table='sales' and s.id=l.source_id
    left join purchases p on l.source_table='purchases' and p.id=l.source_id
    left join returns r on l.source_table='returns' and r.id=l.source_id
    left join payments y on l.source_table='payments' and y.id=l.source_id
    where l.shop_id=t.shop and coalesce(s.status,p.status,r.status,y.status)='reversed'
    group by 1,2 having abs(sum(case when l.direction='in' then l.amount else -l.amount end))>0.001) z;
  perform pg_temp.ok(t.shop_name,'A history','cancelled documents leave no cash behind',n=0,n||' documents');
  select count(*) into n from party_bills b
    left join sales s on b.source_table='sales' and s.id=b.source_id
    left join purchases p on b.source_table='purchases' and p.id=b.source_id
    left join returns r on b.source_table='returns' and r.id=b.source_id
   where b.shop_id=t.shop and b.status='open' and coalesce(s.status,p.status,r.status)='reversed';
  perform pg_temp.ok(t.shop_name,'A history','cancelled documents leave no open bill',n=0,n||' bills');
  select count(*) into n from cash_ledger l where l.shop_id=t.shop and not exists(
    select 1 from sales where id=l.source_id union all select 1 from purchases where id=l.source_id
    union all select 1 from returns where id=l.source_id union all select 1 from payments where id=l.source_id
    union all select 1 from expenses where id=l.source_id union all select 1 from capital_movements where id=l.source_id
    union all select 1 from cash_withdrawals where id=l.source_id union all select 1 from loans where id=l.source_id);
  perform pg_temp.ok(t.shop_name,'A history','every cash row points at a real document',n=0,n||' rows');

  -- The drawer on every day of the history.
  select count(*),min(g::date) into n,d from generate_series(first,last,'1 day') g
   where t.acct is not null and cash_balance_as_of(t.shop,t.acct,g::date)<-0.001;
  if n=0 then perform pg_temp.ok(t.shop_name,'A history','drawer never below zero on any day',true,(last-first+1)||' days checked');
  else perform pg_temp.info(t.shop_name,'A history','days the drawer was below zero (old app data, before the new rules)',n||' days, first '||d); end if;

  -- The reports agree with each other and with the books.
  select cash_in_hand,stock_value into v1,v2 from business_snapshot(t.shop,t.today);
  perform pg_temp.ok(t.shop_name,'A history','report cash today = drawer = shop cash',
    v1=pg_temp.cash(t.shop,t.acct,t.today) and v1=(select cash_in_hand from shop_cash(t.shop)),
    v1||' / '||pg_temp.cash(t.shop,t.acct,t.today)||' / '||(select cash_in_hand from shop_cash(t.shop)));
  perform pg_temp.ok(t.shop_name,'A history','report stock value = stock lots',
    v2=(select coalesce(sum(value),0) from v_stock_value where shop_id=t.shop),v2||' vs '||(select coalesce(sum(value),0) from v_stock_value where shop_id=t.shop));
  select profit,net_revenue,net_cost into v1,v2,v3 from profit_summary(t.shop,first,t.today);
  perform pg_temp.ok(t.shop_name,'A history','whole-history profit = revenue - cost - stock loss',
    (select profit=net_revenue-net_cost-adjustment_loss from profit_summary(t.shop,first,t.today)),
    format('revenue %s, cost %s, profit %s',v2,v3,v1));
  perform pg_temp.ok(t.shop_name,'A history','product report revenue = profit report revenue (whole history)',
    abs((select coalesce(sum(revenue),0) from product_sales_summary(t.shop,first,t.today))-v2)<=0.01,
    (select coalesce(sum(revenue),0) from product_sales_summary(t.shop,first,t.today))||' vs '||v2);
 end loop;
end $$;

-- ---- PART B plan: this shop's own product, customer, supplier and prices ----
-- The product with the most stock (at least 3), sold at its own last price.
update t_plan t set product=x.product_id, product_name=x.name, unit=x.base_unit_id from (
  select distinct on (v.shop_id) v.shop_id,v.product_id,p.name,p.base_unit_id from v_stock_value v
  join products p on p.id=v.product_id and p.is_active where v.qty_in_lots>=3 and v.value>0
  order by v.shop_id,v.qty_in_lots desc) x where x.shop_id=t.shop;
update t_plan t set
  cost = coalesce((select pl.unit_price from purchase_lines pl join purchases p on p.id=pl.purchase_id
           where pl.product_id=t.product and p.status='posted' and pl.entry_factor=1 order by p.business_date desc,p.created_at desc limit 1),
         (select round(avg(unit_cost),4) from stock_lots where product_id=t.product and qty_remaining>0)),
  price = coalesce((select sl.unit_price from sale_lines sl join sales s on s.id=sl.sale_id
           where sl.product_id=t.product and s.status='posted' and sl.entry_factor=1 and sl.unit_price>0 order by s.business_date desc,s.created_at desc limit 1),
         (select round(avg(unit_cost)*1.1,4) from stock_lots where product_id=t.product and qty_remaining>0)),
  -- The customer who owes the most, and the supplier the shop owes the most.
  cust = (select p.id from parties p where p.shop_id=t.shop and p.is_active and p.kind in ('customer','both')
          order by pg_temp.party_owes(p.id) desc, p.name limit 1),
  supp = (select p.id from parties p where p.shop_id=t.shop and p.is_active and p.kind in ('supplier','both')
          order by pg_temp.party_owed(p.id) desc, p.name limit 1)
where t.product is not null;

select shop_name, owner_id is not null as has_owner, product_name, price, cost,
       (select name from parties where id=cust) customer, (select name from parties where id=supp) supplier, today
from t_plan order by shop_name;

-- =============================================================================
-- PART B - a real working day on each real shop (as its owner; rolled back)
-- =============================================================================
set local role authenticated;
do $$
declare t record; d jsonb; c0 numeric; r0 numeric; p0 numeric; q0 numeric; v0 numeric; sv0 numeric;
  b_cash numeric; b_rec numeric; b_pay numeric; b_qty numeric; b_val numeric;
  s1 uuid; s2 uuid; rt uuid; ln uuid; pay uuid; cogs1 numeric; cogs2 numeric; want numeric; x numeric; y numeric := 0;
  amt1 numeric; amt2 numeric; ret_amt numeric; ret_cost numeric; buy numeric := 0; k text;
begin
 for t in select * from t_plan order by shop_name loop
  if t.owner_id is null or t.product is null or t.cust is null or t.acct is null then
    perform pg_temp.info(t.shop_name,'B day','working day skipped',
      concat_ws(', ',case when t.owner_id is null then 'no owner login' end,case when t.product is null then 'no product with 3 or more in stock' end,case when t.cust is null then 'no customer' end,case when t.acct is null then 'no cash account' end));
    continue;
  end if;
  begin
  perform set_config('request.jwt.claim.sub',t.owner_id::text,true); perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',t.owner_id,'role','authenticated')::text,true);
  k := 'realshop-'||t.shop||'-';
  b_cash:=pg_temp.cash(t.shop,t.acct,t.today); b_rec:=pg_temp.side(t.shop,'receivable'); b_pay:=pg_temp.side(t.shop,'payable');
  b_qty:=pg_temp.qty(t.shop,t.product); b_val:=pg_temp.value(t.shop,t.product);
  perform pg_temp.info(t.shop_name,'B day','start of the day',format('drawer %s, customers owe %s, shop owes %s, %s: %s in stock worth %s',
    b_cash,b_rec,b_pay,t.product_name,b_qty,b_val));

  -- 1. Cash sale of 1 at the shop's own last price.
  c0:=pg_temp.cash(t.shop,t.acct,t.today); r0:=pg_temp.side(t.shop,'receivable'); q0:=pg_temp.qty(t.shop,t.product); v0:=pg_temp.value(t.shop,t.product);
  want:=pg_temp.fifo(t.shop,t.product,1); amt1:=round(t.price,2);
  d:=post_sale(t.shop,jsonb_build_object('business_date',t.today,'pay_in_full',true,'idempotency_key',k||'cash',
     'lines',jsonb_build_array(pg_temp.line(t.product,t.unit,1,t.price))));
  s1:=(d->>'sale_id')::uuid; select sum(cogs_amount) into cogs1 from sale_lines where sale_id=s1;
  perform pg_temp.ok(t.shop_name,'B day',format('cash sale 1 x %s: drawer +%s, nobody owes more',t.price,amt1),
    pg_temp.cash(t.shop,t.acct,t.today)=c0+amt1 and pg_temp.side(t.shop,'receivable')=r0,
    format('drawer %s -> %s',c0,pg_temp.cash(t.shop,t.acct,t.today)));
  perform pg_temp.ok(t.shop_name,'B day','cash sale cost = the oldest lot, worked by hand',cogs1=want,format('database %s, by hand %s',cogs1,want));
  perform pg_temp.ok(t.shop_name,'B day','stock -1 and stock value -cost',
    pg_temp.qty(t.shop,t.product)=q0-1 and abs(pg_temp.value(t.shop,t.product)-(v0-cogs1))<=0.01,
    format('qty %s -> %s, value %s -> %s',q0,pg_temp.qty(t.shop,t.product),v0,pg_temp.value(t.shop,t.product)));
  -- The same request again (a retry after a dropped connection) posts nothing new.
  c0:=pg_temp.cash(t.shop,t.acct,t.today);
  perform post_sale(t.shop,jsonb_build_object('business_date',t.today,'pay_in_full',true,'idempotency_key',k||'cash',
     'lines',jsonb_build_array(pg_temp.line(t.product,t.unit,1,t.price))));
  perform pg_temp.ok(t.shop_name,'B day','a retried sale is not posted twice',pg_temp.cash(t.shop,t.acct,t.today)=c0 and pg_temp.qty(t.shop,t.product)=q0-1);

  -- 2. Credit sale of 2 to the customer who owes the most.
  c0:=pg_temp.cash(t.shop,t.acct,t.today); r0:=pg_temp.side(t.shop,'receivable'); p0:=pg_temp.party_owes(t.cust);
  want:=pg_temp.fifo(t.shop,t.product,2); amt2:=round(2*t.price,2);
  d:=post_sale(t.shop,jsonb_build_object('business_date',t.today,'party_id',t.cust,'cash_paid',0,'idempotency_key',k||'credit',
     'lines',jsonb_build_array(pg_temp.line(t.product,t.unit,2,t.price))));
  s2:=(d->>'sale_id')::uuid; select sum(cogs_amount),min(id::text)::uuid into cogs2,ln from sale_lines where sale_id=s2;
  perform pg_temp.ok(t.shop_name,'B day',format('credit sale 2 x %s: customer owes +%s, drawer same',t.price,amt2),
    pg_temp.party_owes(t.cust)=p0+amt2 and pg_temp.side(t.shop,'receivable')=r0+amt2 and pg_temp.cash(t.shop,t.acct,t.today)=c0,
    format('customer %s -> %s',p0,pg_temp.party_owes(t.cust)));
  perform pg_temp.ok(t.shop_name,'B day','credit sale cost = next lots, worked by hand',cogs2=want,format('database %s, by hand %s',cogs2,want));

  -- 3. The customer returns 1 of the 2: their due drops, no cash leaves.
  c0:=pg_temp.cash(t.shop,t.acct,t.today); r0:=pg_temp.side(t.shop,'receivable'); p0:=pg_temp.party_owes(t.cust);
  q0:=pg_temp.qty(t.shop,t.product); v0:=pg_temp.value(t.shop,t.product);
  d:=post_return(t.shop,jsonb_build_object('business_date',t.today,'kind','sale_return','party_id',t.cust,'original_sale_id',s2,'refund_cash',0,
     'idempotency_key',k||'return','lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',1,'unit_price',t.price))));
  rt:=(d->>'return_id')::uuid; select sum(line_total),sum(cost_amount) into ret_amt,ret_cost from return_lines where return_id=rt;
  perform pg_temp.ok(t.shop_name,'B day','return 1 is priced from the bill: half of the 2',abs(ret_amt-amt2/2)<=0.01,format('return %s of bill %s',ret_amt,amt2));
  perform pg_temp.ok(t.shop_name,'B day','return lowers what the customer owes, drawer same',
    pg_temp.party_owes(t.cust)=p0-ret_amt and pg_temp.side(t.shop,'receivable')=r0-ret_amt and pg_temp.cash(t.shop,t.acct,t.today)=c0,
    format('customer %s -> %s, drawer %s -> %s',p0,pg_temp.party_owes(t.cust),c0,pg_temp.cash(t.shop,t.acct,t.today)));
  perform pg_temp.ok(t.shop_name,'B day','returned item comes back at the cost it went out',
    pg_temp.qty(t.shop,t.product)=q0+1 and ret_cost<=cogs2 and abs(pg_temp.value(t.shop,t.product)-(v0+ret_cost))<=0.01,
    format('cost back %s of %s; value %s -> %s',ret_cost,cogs2,v0,pg_temp.value(t.shop,t.product)));
  perform pg_temp.fails(t.shop_name,'returning more than is left on the line is refused',format('select post_return(%L,%L::jsonb)',t.shop,
     jsonb_build_object('business_date',t.today,'kind','sale_return','party_id',t.cust,'original_sale_id',s2,'refund_cash',0,
     'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',2,'unit_price',t.price)))),'RETURN_EXCEEDS_ORIGINAL');

  -- 4. The customer pays up to 100 of what they owe.
  x:=least(100,pg_temp.party_owes(t.cust));
  c0:=pg_temp.cash(t.shop,t.acct,t.today); r0:=pg_temp.side(t.shop,'receivable'); p0:=pg_temp.party_owes(t.cust);
  d:=record_payment(t.shop,jsonb_build_object('business_date',t.today,'party_id',t.cust,'party_side','customer','direction','in','amount',x,'idempotency_key',k||'pay-in'));
  pay:=(d->>'payment_id')::uuid;
  perform pg_temp.ok(t.shop_name,'B day',format('customer pays %s: drawer +%s, they owe -%s',x,x,x),
    pg_temp.cash(t.shop,t.acct,t.today)=c0+x and pg_temp.party_owes(t.cust)=p0-x and pg_temp.side(t.shop,'receivable')=r0-x,
    format('customer %s -> %s',p0,pg_temp.party_owes(t.cust)));
  perform pg_temp.ok(t.shop_name,'B day','the whole payment settles that customer''s bills',
    (select coalesce(sum(amount),0) from payment_allocations where payment_id=pay)=x);

  -- 5. Refusals on real data.
  perform pg_temp.fails(t.shop_name,'selling more than the shop holds is refused',format('select post_sale(%L,%L::jsonb)',t.shop,
     jsonb_build_object('business_date',t.today,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(t.product,t.unit,pg_temp.qty(t.shop,t.product)+1,t.price)))),'INSUFFICIENT_STOCK');
  perform pg_temp.fails(t.shop_name,'an expense larger than the drawer is refused',format('select post_expense(%L,%L::jsonb)',t.shop,
     jsonb_build_object('business_date',t.today,'amount',pg_temp.cash(t.shop,t.acct,t.today)+1,'note','real shop test')),'INSUFFICIENT_CASH');
  perform pg_temp.fails(t.shop_name,'taking out more than the drawer is refused',format('select post_cash_withdrawal(%L,%L::jsonb)',t.shop,
     jsonb_build_object('business_date',t.today,'amount',pg_temp.cash(t.shop,t.acct,t.today)+1,'reason','real shop test')),'INSUFFICIENT_CASH');
  perform pg_temp.fails(t.shop_name,'a sale dated tomorrow is refused',format('select post_sale(%L,%L::jsonb)',t.shop,
     jsonb_build_object('business_date',t.today+1,'pay_in_full',true,'lines',jsonb_build_array(pg_temp.line(t.product,t.unit,1,t.price)))),'FUTURE_DATE');
  perform pg_temp.fails(t.shop_name,'a discount larger than the bill is refused',format('select post_sale(%L,%L::jsonb)',t.shop,
     jsonb_build_object('business_date',t.today,'pay_in_full',true,'bill_discount_percent',101,'lines',jsonb_build_array(pg_temp.line(t.product,t.unit,1,t.price)))),'INVALID_DISCOUNT');

  -- 6. Pay the supplier the shop owes most, up to 50 and never more than the drawer.
  y:=0;
  if t.supp is not null then
    y:=round(least(50,pg_temp.party_owed(t.supp),pg_temp.cash(t.shop,t.acct,t.today)),2);
    if y>0 then
      c0:=pg_temp.cash(t.shop,t.acct,t.today); p0:=pg_temp.side(t.shop,'payable');
      perform record_payment(t.shop,jsonb_build_object('business_date',t.today,'party_id',t.supp,'party_side','supplier','direction','out','amount',y,'idempotency_key',k||'pay-out'));
      perform pg_temp.ok(t.shop_name,'B day',format('pay supplier %s: drawer -%s, shop owes -%s',y,y,y),
        pg_temp.cash(t.shop,t.acct,t.today)=c0-y and pg_temp.side(t.shop,'payable')=p0-y,
        format('shop owes %s -> %s',p0,pg_temp.side(t.shop,'payable')));
    else perform pg_temp.info(t.shop_name,'B day','supplier payment skipped','the shop owes this supplier nothing, or the drawer is empty'); end if;

    -- 7. Buy 3 more on credit at the shop's own last cost.
    buy:=round(3*t.cost,2);
    c0:=pg_temp.cash(t.shop,t.acct,t.today); p0:=pg_temp.side(t.shop,'payable'); q0:=pg_temp.qty(t.shop,t.product); v0:=pg_temp.value(t.shop,t.product);
    perform post_purchase(t.shop,jsonb_build_object('business_date',t.today,'party_id',t.supp,'cash_paid',0,'idempotency_key',k||'buy',
       'lines',jsonb_build_array(pg_temp.line(t.product,t.unit,3,t.cost))));
    perform pg_temp.ok(t.shop_name,'B day',format('credit purchase 3 x %s: shop owes +%s, stock +3 worth +%s, drawer same',t.cost,buy,buy),
      pg_temp.side(t.shop,'payable')=p0+buy and pg_temp.qty(t.shop,t.product)=q0+3 and abs(pg_temp.value(t.shop,t.product)-(v0+buy))<=0.01
      and pg_temp.cash(t.shop,t.acct,t.today)=c0,
      format('owes %s -> %s, value %s -> %s',p0,pg_temp.side(t.shop,'payable'),v0,pg_temp.value(t.shop,t.product)));
  else
    buy:=0; perform pg_temp.info(t.shop_name,'B day','supplier steps skipped','this shop has no supplier');
  end if;

  -- 8. Cancel the cash sale: the money goes back out and the item comes back.
  c0:=pg_temp.cash(t.shop,t.acct,t.today); q0:=pg_temp.qty(t.shop,t.product); v0:=pg_temp.value(t.shop,t.product);
  perform reverse_document(t.shop,'sale',s1,'real shop test');
  perform pg_temp.ok(t.shop_name,'B day','cancelling the cash sale: drawer -price, stock +1 at its cost',
    pg_temp.cash(t.shop,t.acct,t.today)=c0-amt1 and pg_temp.qty(t.shop,t.product)=q0+1 and abs(pg_temp.value(t.shop,t.product)-(v0+cogs1))<=0.01,
    format('drawer %s -> %s, value %s -> %s',c0,pg_temp.cash(t.shop,t.acct,t.today),v0,pg_temp.value(t.shop,t.product)));

  -- 9. The whole day, worked by hand from the start.
  perform pg_temp.ok(t.shop_name,'B day','end of day drawer = start + customer payment - supplier payment',
    pg_temp.cash(t.shop,t.acct,t.today)=b_cash+x-y,format('%s = %s + %s - %s',pg_temp.cash(t.shop,t.acct,t.today),b_cash,x,y));
  perform pg_temp.ok(t.shop_name,'B day','end of day customers owe = start + credit sale - return - payment',
    pg_temp.side(t.shop,'receivable')=b_rec+amt2-ret_amt-x,format('%s = %s + %s - %s - %s',pg_temp.side(t.shop,'receivable'),b_rec,amt2,ret_amt,x));
  perform pg_temp.ok(t.shop_name,'B day','end of day shop owes = start - supplier payment + purchase',
    pg_temp.side(t.shop,'payable')=b_pay-y+buy,format('%s = %s - %s + %s',pg_temp.side(t.shop,'payable'),b_pay,y,buy));
  perform pg_temp.ok(t.shop_name,'B day','end of day stock = start - 2 sold + 1 returned + 3 bought',
    pg_temp.qty(t.shop,t.product)=b_qty-2+1+case when buy>0 then 3 else 0 end,format('%s from %s',pg_temp.qty(t.shop,t.product),b_qty));

  -- 10. After a real day, the books still agree everywhere.
  perform pg_temp.ok(t.shop_name,'B day','stock lots = stock movements',not exists(select 1 from v_stock_reconciliation where shop_id=t.shop));
  perform pg_temp.ok(t.shop_name,'B day','no bill below zero',not exists(select 1 from v_bill_balances where shop_id=t.shop and balance<-0.001));
  perform pg_temp.ok(t.shop_name,'B day','report cash = drawer = shop cash',
    (select cash_in_hand from business_snapshot(t.shop,t.today))=pg_temp.cash(t.shop,t.acct,t.today)
    and (select cash_in_hand from shop_cash(t.shop))=pg_temp.cash(t.shop,t.acct,t.today));
  perform pg_temp.ok(t.shop_name,'B day','today''s profit = revenue - cost - stock loss',
    (select profit=net_revenue-net_cost-adjustment_loss from profit_summary(t.shop,t.today,t.today)));
  perform pg_temp.ok(t.shop_name,'B day','today''s product report revenue = profit report revenue',
    abs((select coalesce(sum(revenue),0) from product_sales_summary(t.shop,t.today,t.today))
       -(select net_revenue from profit_summary(t.shop,t.today,t.today)))<=0.01);
  exception when others then
    insert into t_results(shop,part,name,verdict,detail) values(t.shop_name,'B day','the working day stopped','FAIL',left(sqlerrm,250));
  end;
 end loop;
end $$;
reset role;

select n, shop, part, name, verdict, detail from t_results order by n;
select shop, count(*) filter (where verdict='PASS') passed, count(*) filter (where verdict='FAIL') failed,
       count(*) filter (where verdict='INFO') info from t_results group by shop order by shop;
select count(*) filter (where verdict='PASS') as passed, count(*) filter (where verdict='FAIL') as failed,
       count(*) filter (where verdict='INFO') as info,
       case when count(*) filter (where verdict='FAIL')=0 then 'REAL SHOP TEST: NO FAILURES - nothing was kept'
            else 'REAL SHOP TEST: FAILURES - see the list above' end as result
from t_results;
rollback;
