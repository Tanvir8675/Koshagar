-- STAGING / isolated local only, after 64-78. Execute WHOLE file, keep ROLLBACK.
begin;
create temporary table bill_test_context(shop uuid,party uuid,product uuid,unit_id uuid);
do $$ declare s uuid;p uuid;i uuid;u uuid;owner_id uuid;begin
 select id into owner_id from auth.users order by id limit 1;
 if owner_id is null then raise exception 'TEST_PREREQUISITE: auth user required';end if;
 insert into shops(name) values('Rollback bill lifecycle') returning id into s;perform seed_new_shop(s);
 insert into shop_members(shop_id,user_id,role) values(s,owner_id,'owner');
 select id into u from units where shop_id=s and name='PIECE';
 insert into products(shop_id,name,base_unit_id) values(s,'Lifecycle stock',u) returning id into i;
 insert into parties(shop_id,name,phone,kind) values(s,'Lifecycle party','01700000001','both') returning id into p;
 insert into bill_test_context values(s,p,i,u);
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
end $$;
grant select on bill_test_context to authenticated;
set local role authenticated;
do $$ declare c record;payload jsonb;purchase jsonb;sale jsonb;replacement jsonb;ret jsonb;pay jsonb;line_id uuid;
 denied boolean;before_state jsonb;after_state jsonb;begin
 select * into c from bill_test_context;
 perform set_opening_cash(c.shop,jsonb_build_object('business_date',current_date,'amount',1000));
 payload:=jsonb_build_object('business_date',current_date,'party_id',c.party,'cash_paid',0,'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit_id,'qty_entered',10,'unit_price',10)));
 purchase:=post_purchase(c.shop,payload);
 payload:=jsonb_set(payload,'{lines,0,qty_entered}','12')||jsonb_build_object('idempotency_key','edit-purchase-once');
 replacement:=edit_document(c.shop,'purchase',(purchase->>'purchase_id')::uuid,payload,'Correct quantity');
 if (select status from purchases where id=(purchase->>'purchase_id')::uuid)<>'reversed'
 or (select sum(qty_in_lots) from v_stock_value where shop_id=c.shop) is distinct from 12::numeric then raise exception 'TEST_FAIL: purchase edit';end if;
 if (edit_document(c.shop,'purchase',(purchase->>'purchase_id')::uuid,payload,'Retry')->>'purchase_id') is distinct from (replacement->>'purchase_id')
 or (select count(*) from purchases where shop_id=c.shop)<>2 then raise exception 'TEST_FAIL: duplicate purchase edit';end if;
 purchase:=replacement;
 payload:=jsonb_build_object('business_date',current_date,'party_id',c.party,'cash_paid',0,'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit_id,'qty_entered',5,'unit_price',20)));
 sale:=post_sale(c.shop,payload);
 select jsonb_build_object('sale',(select to_jsonb(s) from sales s where id=(sale->>'sale_id')::uuid),
 'stock',(select jsonb_agg(v) from v_stock_value v where shop_id=c.shop),
 'dues',(select jsonb_agg(v order by bill_id) from v_bill_balances v where shop_id=c.shop),
 'edits',(select count(*) from document_edits where shop_id=c.shop),
 'cash',(select sum(case when direction='in' then amount else -amount end) from cash_ledger where shop_id=c.shop)) into before_state;
 denied:=false;
 begin perform edit_document(c.shop,'sale',(sale->>'sale_id')::uuid,jsonb_set(payload,'{lines,0,qty_entered}','13')||jsonb_build_object('idempotency_key','failed-sale-edit'),'Invalid quantity');
 exception when others then if sqlerrm like 'INSUFFICIENT_STOCK:%' then denied:=true;else raise;end if;end;
 select jsonb_build_object('sale',(select to_jsonb(s) from sales s where id=(sale->>'sale_id')::uuid),
 'stock',(select jsonb_agg(v) from v_stock_value v where shop_id=c.shop),
 'dues',(select jsonb_agg(v order by bill_id) from v_bill_balances v where shop_id=c.shop),
 'edits',(select count(*) from document_edits where shop_id=c.shop),
 'cash',(select sum(case when direction='in' then amount else -amount end) from cash_ledger where shop_id=c.shop)) into after_state;
 if not denied or before_state is distinct from after_state then raise exception 'TEST_FAIL: failed edit changed original books';end if;
 payload:=jsonb_set(jsonb_set(payload,'{lines,0,qty_entered}','4'),'{lines,0,unit_price}','25')||jsonb_build_object('idempotency_key','sale-edit-once');
 replacement:=edit_document(c.shop,'sale',(sale->>'sale_id')::uuid,payload,'Correct qty and rate');
 if (select status from sales where id=(sale->>'sale_id')::uuid)<>'reversed' then raise exception 'TEST_FAIL: original sale not reversed';end if;
 sale:=replacement;
 select id into line_id from sale_lines where sale_id=(sale->>'sale_id')::uuid;
 ret:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','refund_cash',0,'lines',jsonb_build_array(jsonb_build_object('original_line_id',line_id,'qty_base',1))));
 if (ret->>'total')::numeric<>25 or (select sum(qty_in_lots) from v_stock_value where shop_id=c.shop) is distinct from 9::numeric
 or (select sum(balance) from v_bill_balances where shop_id=c.shop and direction='receivable') is distinct from 75::numeric then raise exception 'TEST_FAIL: return after edit';end if;
 denied:=false;
 begin perform edit_document(c.shop,'sale',(sale->>'sale_id')::uuid,payload-'idempotency_key','Blocked edit');
 exception when others then if sqlerrm like 'HAS_RETURNS:%' then denied:=true;else raise;end if;end;
 if not denied then raise exception 'TEST_FAIL: edit with active return';end if;
 denied:=false;
 begin perform reverse_document(c.shop,'sale',(sale->>'sale_id')::uuid,'Blocked cancel');
 exception when others then if sqlerrm like 'HAS_RETURN_SETTLEMENT:%' or sqlerrm like 'HAS_ACTIVE_RETURN:%' then denied:=true;else raise;end if;end;
 if not denied then raise exception 'TEST_FAIL: cancel with active return';end if;
 perform reverse_document(c.shop,'return',(ret->>'return_id')::uuid,'Undo return');
 if not exists(select 1 from v_return_line_summary where shop_id=c.shop and kind='sale' and returned_qty=0 and returned_amount=0 and remaining_qty=4 and remaining_amount=100) then raise exception 'TEST_FAIL: reversed return summary';end if;
 pay:=record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'party_side','customer','direction','in','amount',20));
 denied:=false;
 begin perform edit_document(c.shop,'sale',(sale->>'sale_id')::uuid,payload-'idempotency_key','Blocked payment edit');
 exception when others then if sqlerrm like 'HAS_PAYMENTS:%' then denied:=true;else raise;end if;end;
 if not denied then raise exception 'TEST_FAIL: edit with payment';end if;
 perform reverse_document(c.shop,'payment',(pay->>'payment_id')::uuid,'Undo payment');
 perform reverse_document(c.shop,'sale',(sale->>'sale_id')::uuid,'Undo sale');
 select id into line_id from purchase_lines where purchase_id=(purchase->>'purchase_id')::uuid;
 ret:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','purchase_return','refund_cash',0,'lines',jsonb_build_array(jsonb_build_object('original_line_id',line_id,'qty_base',2))));
 if (ret->>'total')::numeric<>20 or (select sum(balance) from v_bill_balances where shop_id=c.shop and direction='payable') is distinct from 100::numeric then raise exception 'TEST_FAIL: purchase return';end if;
 perform reverse_document(c.shop,'return',(ret->>'return_id')::uuid,'Undo purchase return');
 perform reverse_document(c.shop,'purchase',(purchase->>'purchase_id')::uuid,'Undo purchase');
 if exists(select 1 from v_bill_balances where shop_id=c.shop and balance<>0)
 or exists(select 1 from v_stock_reconciliation where shop_id=c.shop)
 or coalesce((select sum(qty_in_lots) from v_stock_value where shop_id=c.shop),0)<>0
 or (select coalesce(sum(case when direction='in' then amount else -amount end),0) from cash_ledger where shop_id=c.shop)<>0
 or opening_cash_on(c.shop,current_date+1) is distinct from 1000::numeric then raise exception 'TEST_FAIL: complete undo did not restore books';end if;
end $$;
reset role;
select 'BILL LIFECYCLE PASSED - fixtures roll back' as result;
rollback;
