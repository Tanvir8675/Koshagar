-- STAGING / isolated test DB only, after80. Entire file; keep ROLLBACK.
begin;
create temporary table removal_context(shop uuid,party uuid,product uuid,unit uuid,owner_id uuid);
do $$ declare s uuid;p uuid;i uuid;u uuid;o uuid;begin
 select id into o from auth.users order by id limit 1;
 if o is null then raise exception 'TEST_PREREQUISITE: auth user required'; end if;
 insert into shops(name) values('Rollback line removal') returning id into s;perform seed_new_shop(s);
 insert into shop_members(shop_id,user_id,role) values(s,o,'owner');
 select id into u from units where shop_id=s and name='PIECE';
 insert into products(shop_id,name,base_unit_id) values(s,'Line removal product',u) returning id into i;
 insert into parties(shop_id,name,phone,kind) values(s,'Line removal party','01700000800','both') returning id into p;
 insert into removal_context values(s,p,i,u,o);
 perform set_config('request.jwt.claim.sub',o::text,true);perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
end $$;
grant select on removal_context to authenticated;
set local role authenticated;
do $$
declare c record;d jsonb;r jsonb;again jsonb;ln uuid;other uuid;payload jsonb;cash_before numeric;
 sale jsonb;ret jsonb;pay jsonb;denied boolean;before_state jsonb;new_doc uuid;acct uuid;
begin
 select * into c from removal_context;
 select id into acct from cash_accounts where shop_id=c.shop and is_default;
 perform set_opening_cash(c.shop,jsonb_build_object('business_date',current_date,'amount',1000));
 d:=post_purchase(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'bill_discount',0.03,'extra_cost',7,'cash_paid',58.97,
  'lines',jsonb_build_array(
   jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',1,'unit_price',10),
   jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',2,'unit_price',10),
   jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',3,'unit_price',10,'line_discount',1))));
 select id into ln from purchase_lines where purchase_id=(d->>'purchase_id')::uuid and line_no=2;
 payload:=jsonb_build_object('type','purchase','line_id',ln,'idempotency_key','remove-middle');
 r:=remove_document_line(c.shop,payload);new_doc:=(r->>'purchase_id')::uuid;
 if (select count(*) from purchase_lines where purchase_id=new_doc)<>2
  or (select sum(qty_base) from purchase_lines where purchase_id=new_doc)<>4
  or (select sum(line_total) from purchase_lines where purchase_id=new_doc)<>39
  or (select sum(line_discount) from purchase_lines where purchase_id=new_doc)<>1
  or (select bill_discount from purchases where purchases.id=new_doc)<>0.02
  or (select extra_cost from purchases where purchases.id=new_doc)<>7
  or (select sum(value) from v_stock_value where shop_id=c.shop)<>45.98
  or cash_balance_as_of(c.shop,acct,current_date)<>954.02 then raise exception 'TEST_FAIL: purchase remaining lines/discount/freight/cash'; end if;
 again:=remove_document_line(c.shop,payload);if again is distinct from r then raise exception 'TEST_FAIL: retry differs'; end if;
 -- Reusing a key for another target must not act on that target.
 select pl.id into other from purchase_lines pl where purchase_id=new_doc order by line_no limit 1;
 denied:=false;begin perform remove_document_line(c.shop,jsonb_set(payload,'{line_id}',to_jsonb(other)));
 exception when others then if sqlerrm like 'IDEMPOTENCY_CONFLICT%' then denied:=true;else raise;end if;end;
 if not denied then raise exception 'TEST_FAIL: key conflict accepted';end if;
 r:=remove_document_line(c.shop,jsonb_build_object('type','purchase','line_id',other,'idempotency_key','remove-first'));
 select pl.id into ln from purchase_lines pl where purchase_id=(r->>'purchase_id')::uuid;
 r:=remove_document_line(c.shop,jsonb_build_object('type','purchase','line_id',ln,'idempotency_key','remove-last'));
 if (r->>'remaining_lines')::int<>0 or cash_balance_as_of(c.shop,acct,current_date)<>1000
  or exists(select 1 from v_stock_value where shop_id=c.shop) then raise exception 'TEST_FAIL: last-line cancellation';end if;
 -- Supply stock, then a partially paid sale with line and header discounts.
 perform post_purchase(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'cash_paid',0,
  'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',20,'unit_price',1))));
 sale:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'cash_paid',50,'bill_discount',1.01,
  'lines',jsonb_build_array(
   jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',1,'unit_price',10),
   jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',2,'unit_price',20,'line_discount',0.01),
   jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',3,'unit_price',30,'line_discount',0.02))));
 select sl.id into ln from sale_lines sl where sale_id=(sale->>'sale_id')::uuid and line_no=2;
 r:=remove_document_line(c.shop,jsonb_build_object('type','sale','line_id',ln,'idempotency_key','sale-middle'));new_doc:=(r->>'sale_id')::uuid;
 if (select bill_discount from sales where sales.id=new_doc)<>0.72
  or (select sum(line_total) from sale_lines where sale_id=new_doc)<>99.98
  or (select sum(balance) from v_bill_balances v join party_bills b on b.id=v.bill_id where b.source_id=new_doc)<>49.26
  or cash_balance_as_of(c.shop,acct,current_date)<>1050 then raise exception 'TEST_FAIL: partial sale cash/discount/due';end if;
 select sl.id into ln from sale_lines sl where sale_id=new_doc order by line_no limit 1;
 ret:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','refund_cash',0,
  'lines',jsonb_build_array(jsonb_build_object('original_line_id',ln,'qty_base',1))));
 denied:=false;begin perform remove_document_line(c.shop,jsonb_build_object('type','sale','line_id',ln,'idempotency_key','blocked-return'));
 exception when others then if sqlerrm like 'HAS_RETURNS:%' then denied:=true;else raise;end if;end;
 if not denied or (select status from sales where sales.id=new_doc)<>'posted' then raise exception 'TEST_FAIL: active return guard';end if;
 perform reverse_return(c.shop,(ret->>'return_id')::uuid,'Test');
 pay:=record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'party_side','customer','direction','in','amount',1));
 denied:=false;begin perform remove_document_line(c.shop,jsonb_build_object('type','sale','line_id',ln,'idempotency_key','blocked-payment'));
 exception when others then if sqlerrm like 'HAS_PAYMENTS:%' then denied:=true;else raise;end if;end;
 if not denied or (select status from sales where sales.id=new_doc)<>'posted' then raise exception 'TEST_FAIL: payment guard';end if;
 perform reverse_document(c.shop,'payment',(pay->>'payment_id')::uuid,'Test');
 -- A two-line return must also retain its other line on removal.
 ret:=post_return(c.shop,jsonb_build_object('business_date',current_date,'kind','sale_return','refund_cash',0,
  'lines',(select jsonb_agg(jsonb_build_object('original_line_id',sl.id,'qty_base',1) order by line_no) from sale_lines sl where sale_id=new_doc)));
 select rl.id into ln from return_lines rl where return_id=(ret->>'return_id')::uuid order by line_no limit 1;
 r:=remove_document_line(c.shop,jsonb_build_object('type','return','line_id',ln,'idempotency_key','return-line'));
 if (select count(*) from return_lines where return_id=(r->>'return_id')::uuid)<>1 then raise exception 'TEST_FAIL: return sibling removed'; end if;
 if exists(select 1 from v_stock_reconciliation where shop_id=c.shop) or exists(select 1 from v_bill_balances where shop_id=c.shop and balance<0) then raise exception 'TEST_FAIL: reconciliation';end if;
end $$;
reset role;
select 'LINE REMOVAL TEST PASSED - fixtures roll back' as result;
rollback;
