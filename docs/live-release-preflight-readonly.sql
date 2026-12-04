-- READ ONLY: run the whole file in the LIVE project's SQL Editor.
-- Intended live project: sgkzccuaeshfjpjisxoh. Select it in the dashboard first.
-- This reads inventory and balances only; it does not install/repair anything.
-- Function presence or markers do not certify complete migration history.
begin transaction isolation level repeatable read read only;
with functions as (
 select p.oid::regprocedure::text signature,p.prosecdef security_definer,
   md5(pg_get_functiondef(p.oid)) definition_hash,
   position('validate_financial_payload' in pg_get_functiondef(p.oid))>0 validates_payload,
   position('OVERPAYMENT' in pg_get_functiondef(p.oid))>0 has_overpayment_marker,
   position('previous_qty' in pg_get_functiondef(p.oid))>0 has_quantity_freight_marker
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in (
 'post_return','record_payment','is_backend_session','settle_return_bill','assert_shop_writer',
 'lock_shop_finances','validate_financial_payload','export_shop_data','restore_shop_data',
 'consume_one_lot','reverse_adjustment','invoice_settlement','_erp69_post_return','_erp69_record_payment',
 'initialize_lot_cost','purchase_report_summary','purchase_report_breakdown','opening_cash_on')
), columns as (
 select table_name,column_name,data_type,is_generated from information_schema.columns
 where table_schema='public' and ((table_name='stock_lots' and column_name='cost_basis')
 or (table_name='adjustments' and column_name='cost_amount')
 or (table_name='stock_lot_consumption' and column_name='amount')
 or (table_name='return_lines' and column_name='line_total'))
), tables as (
 select c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relname in ('party_bill_offsets','erp_restore_context')
), triggers as (
 select c.relname table_name,t.tgname trigger_name,t.tgenabled enabled,pg_get_triggerdef(t.oid) definition
 from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and not t.tgisinternal and t.tgname in (
 'payment_allocation_return_guard','party_bill_return_settlement','prevent_sale_reversal_with_return',
 'prevent_purchase_reversal_with_return','clear_reversed_return_bill_offsets','cash_account_shop_guard',
 'initialize_lot_cost','default_consumption_amount','payment_allocations_no_delete')
), financial as (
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
) as reconciliation
)
select jsonb_build_object(
 'captured_at',current_timestamp,'postgres_version',version(),
 'functions',(select coalesce(jsonb_agg(f order by signature),'[]'::jsonb) from functions f),
 'columns',(select coalesce(jsonb_agg(c order by table_name,column_name),'[]'::jsonb) from columns c),
 'tables',(select coalesce(jsonb_agg(t order by relname),'[]'::jsonb) from tables t),
 'triggers',(select coalesce(jsonb_agg(t order by table_name,trigger_name),'[]'::jsonb) from triggers t),
 'reconciliation',(select reconciliation from financial)
) as release_preflight;
commit;
