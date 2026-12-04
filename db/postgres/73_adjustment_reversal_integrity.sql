-- Reverse the exact affected lots. No rewriting of earlier adjustment history.
begin;
create or replace function reverse_adjustment(p_shop uuid,p_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare a adjustments%rowtype; l record;
begin
  perform lock_shop_finances(p_shop);
  select * into a from adjustments where id=p_id and shop_id=p_shop for update;
  if not found then raise exception 'DOCUMENT_NOT_FOUND: no such adjustment in this shop.'; end if;
  if a.status='reversed' then raise exception 'ALREADY_REVERSED: adjustment already reversed.'; end if;
  perform assert_period_writable(p_shop,a.business_date);
  if a.kind in ('opening','correction_in') then
    if exists(select 1 from stock_lots where shop_id=p_shop and source_table='adjustments' and source_id=p_id
      and qty_remaining<qty_received) then
      raise exception 'ADJUSTMENT_STOCK_CONSUMED: undo dependent stock transactions before this opening or correction.';
    end if;
    for l in select * from stock_lots where shop_id=p_shop and source_table='adjustments' and source_id=p_id for update loop
      update stock_lots set qty_remaining=0 where id=l.id;
      insert into inventory_movements(shop_id,product_id,movement_type,qty_delta,occurred_at,business_date,source_table,source_id,created_by)
      values(p_shop,a.product_id,'reversal',-l.qty_remaining,now(),a.business_date,'adjustments',p_id,auth.uid());
    end loop;
  else
    for l in select c.lot_id,c.qty from stock_lot_consumption c
      where c.shop_id=p_shop and c.consumer_table='adjustments' and c.consumer_id=p_id loop
      update stock_lots set qty_remaining=qty_remaining+l.qty where id=l.lot_id and shop_id=p_shop;
      insert into inventory_movements(shop_id,product_id,movement_type,qty_delta,occurred_at,business_date,source_table,source_id,created_by)
      values(p_shop,a.product_id,'reversal',l.qty,now(),a.business_date,'adjustments',p_id,auth.uid());
    end loop;
  end if;
  update adjustments set status='reversed' where id=p_id;
  insert into document_reversals(shop_id,original_type,original_id,reversal_id,reason,created_by)
  values(p_shop,'adjustment',p_id,p_id,coalesce(p_reason,''),auth.uid());
  perform write_audit(p_shop,'adjustment_reversed','adjustments',p_id,to_jsonb(a),
    jsonb_build_object('status','reversed','reason',p_reason));
  return jsonb_build_object('ok',true,'adjustment_id',p_id,'status','reversed');
end $$;

-- Existing purchase/return reversal movements incorrectly used lot UUIDs as
-- source line UUIDs. Correct future rows while leaving historical rows intact.
do $migration$
declare src text;
begin
  select pg_get_functiondef('public.reverse_purchase(uuid,uuid,text)'::regprocedure) into src;
  src:=replace(src,'select sl.id as lot_id, sl.product_id, sl.qty_remaining','select sl.id as lot_id, sl.source_id as line_id, sl.product_id, sl.qty_remaining');
  src:=replace(src,'''purchase_lines'', l.lot_id','''purchase_lines'', l.line_id');
  execute src;
  select pg_get_functiondef('public.reverse_return(uuid,uuid,text)'::regprocedure) into src;
  src:=replace(src,'select sl.id as lot_id, sl.product_id, sl.qty_remaining','select sl.id as lot_id, sl.source_id as line_id, sl.product_id, sl.qty_remaining');
  src:=replace(src,'''return_lines'', r.lot_id','''return_lines'', r.line_id');
  execute src;
end $migration$;
commit;
