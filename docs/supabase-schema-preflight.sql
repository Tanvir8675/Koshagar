-- Read-only inventory. Run before deciding which migrations are missing.
-- This does NOT prove that every earlier migration has been applied.
begin transaction read only;
select version();
select p.oid::regprocedure::text as signature, md5(pg_get_functiondef(p.oid)) as definition_hash,
       p.prosecdef as security_definer
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in (
  'post_return','record_payment','is_backend_session','settle_return_bill',
  'assert_shop_writer','validate_financial_payload','export_shop_data','restore_shop_data',
  'consume_one_lot','reverse_adjustment','invoice_settlement',
  '_erp69_post_return','_erp69_record_payment') order by 1;
select table_name,column_name,data_type,is_generated
from information_schema.columns where table_schema='public' and
  ((table_name='stock_lots' and column_name='cost_basis') or
   (table_name='adjustments' and column_name='cost_amount') or
   (table_name='stock_lot_consumption' and column_name='amount')) order by 1,2;
select c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('party_bill_offsets','erp_restore_context');
commit;
