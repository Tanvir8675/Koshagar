-- STAGING ONLY pntsyrtjjpdfdswxbufb, after migration 77.
-- Run the whole file as postgres. Keep ROLLBACK. Synthetic records only.
begin; do $$ declare s uuid;u uuid;p uuid;q uuid;doc jsonb;purchase_id uuid;report jsonb;begin
        insert into shops(name) values('Quantity freight rounding') returning id into s;perform seed_new_shop(s);
        select id into u from units where shop_id=s and name='PIECE';
        insert into products(shop_id,name,base_unit_id) values(s,'One unit',u) returning id into p;
        insert into products(shop_id,name,base_unit_id) values(s,'Two units',u) returning id into q;
        perform set_opening_cash(s,jsonb_build_object('business_date',current_date,'amount',100));
        doc:=post_purchase(s,jsonb_build_object('business_date',current_date,'cash_paid',0,'extra_cost',10,'lines',jsonb_build_array(
          jsonb_build_object('product_id',p,'unit_id',u,'qty_entered',1,'unit_price',0),
          jsonb_build_object('product_id',q,'unit_id',u,'qty_entered',2,'unit_price',0))));
        purchase_id:=(doc->>'purchase_id')::uuid;
        if (select value from v_stock_value where shop_id=s and product_id=p)<>3.33
          or (select value from v_stock_value where shop_id=s and product_id=q)<>6.67 then raise exception 'FREIGHT_SPLIT_MISMATCH';end if;
        report:=purchase_report_breakdown(s,current_date,current_date);
        if (select (x->>'spend')::numeric from jsonb_array_elements(report->'products') x where x->>'product_id'=p::text)<>3.33
          or (select (x->>'spend')::numeric from jsonb_array_elements(report->'products') x where x->>'product_id'=q::text)<>6.67 then raise exception 'FREIGHT_REPORT_MISMATCH';end if;
        doc:=post_sale(s,jsonb_build_object('business_date',current_date,'cash_paid',20,'lines',jsonb_build_array(
          jsonb_build_object('product_id',p,'unit_id',u,'qty_entered',1,'unit_price',20))));
        if (select sum(cogs_amount) from sale_lines where sale_id=(doc->>'sale_id')::uuid)<>3.33 then raise exception 'FREIGHT_COGS_MISMATCH';end if;
        perform reverse_sale(s,(doc->>'sale_id')::uuid,'Local test');
        if (select sum(value) from v_stock_value where shop_id=s)<>10 or exists(select 1 from v_stock_reconciliation where shop_id=s) then raise exception 'FREIGHT_REVERSAL_MISMATCH';end if;
      end $$;
select 'ZERO-PRICE FREIGHT TEST PASSED - fixtures roll back' as result;
rollback;
