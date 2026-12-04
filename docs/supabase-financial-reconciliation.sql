-- Read only: every check is returned in a single result.
-- Requires the referenced tables/views; does not certify migration history.
-- Empty finding arrays only mean these specific checks found no mismatch.
with
stock_mismatches as (select * from v_stock_reconciliation order by shop_id,product_id),
negative_bill_balances as (
  select shop_id,bill_id,balance from v_bill_balances where balance < -0.001
),
invalid_lot_quantities as (
  select id,shop_id,qty_received,qty_remaining from stock_lots
  where qty_remaining < 0 or qty_remaining > qty_received
),
cross_shop_cash_accounts as (
  select l.id,l.shop_id,l.cash_account_id from cash_ledger l
  join cash_accounts a on a.id=l.cash_account_id where a.shop_id<>l.shop_id
),
invalid_payment_allocations as (
  select a.id,a.shop_id from payment_allocations a
  join payments p on p.id=a.payment_id join party_bills b on b.id=a.bill_id
  where a.shop_id<>p.shop_id or a.shop_id<>b.shop_id or p.party_id<>b.party_id
),
cash_ledger_totals as (
  select shop_id,direction,sum(amount) as ledger_total from cash_ledger group by shop_id,direction order by 1,2
),
outstanding_totals as (
  select shop_id,direction,sum(balance) as outstanding from v_bill_balances group by shop_id,direction order by 1,2
),
stock_totals as (
  select shop_id,sum(qty_in_lots) as quantity,sum(value) as stock_value from v_stock_value group by shop_id order by 1
)
select jsonb_build_object(
  'stock_mismatches', (select coalesce(jsonb_agg(x),'[]'::jsonb) from stock_mismatches x),
  'negative_bill_balances', (select coalesce(jsonb_agg(x),'[]'::jsonb) from negative_bill_balances x),
  'invalid_lot_quantities', (select coalesce(jsonb_agg(x),'[]'::jsonb) from invalid_lot_quantities x),
  'cross_shop_cash_accounts', (select coalesce(jsonb_agg(x),'[]'::jsonb) from cross_shop_cash_accounts x),
  'invalid_payment_allocations', (select coalesce(jsonb_agg(x),'[]'::jsonb) from invalid_payment_allocations x),
  'cash_ledger_totals', (select coalesce(jsonb_agg(x),'[]'::jsonb) from cash_ledger_totals x),
  'outstanding_totals', (select coalesce(jsonb_agg(x),'[]'::jsonb) from outstanding_totals x),
  'stock_totals', (select coalesce(jsonb_agg(x),'[]'::jsonb) from stock_totals x)
) as reconciliation;
