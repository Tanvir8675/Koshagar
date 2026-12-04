-- Disposable test database only, after migrations through 68.
-- Requires a backend/admin session. Creates synthetic records and
-- rolls everything back; never use this as a production migration.
begin;
create function pg_temp.assert_money(actual numeric, expected numeric, label text)
returns void language plpgsql as $$
begin
  if actual is null or abs(actual - expected) > 0.001 then
    raise exception '%: expected %, received %', label, expected, actual;
  end if;
end $$;

do $$
declare
  shop uuid; unit_id uuid; product uuid; party uuid;
  older uuid; newer uuid; source_line uuid; sale_id uuid; sale_line uuid;
  returned uuid; return_bill uuid; purchase_bill uuid; paid_sale uuid;
  precise_purchase uuid; precise_line uuid; multi_purchase uuid; line_record record;
  exact_sum numeric := 0;
  edit_id uuid; replacement uuid; edit_payload jsonb;
  side_shop uuid; side_unit uuid; side_product uuid; side_party uuid; side_sale uuid; side_sale_line uuid;
  result jsonb; before_qty numeric; after_qty numeric;
begin
  insert into shops(name) values ('Isolated return regression') returning id into shop;
  perform seed_new_shop(shop);
  select id into unit_id from units where shop_id = shop and name = 'PIECE';
  insert into products(shop_id, name, base_unit_id) values (shop, 'Fixture product', unit_id) returning id into product;
  insert into parties(shop_id, phone, name, kind) values (shop, '01700000000', 'Fixture party', 'both') returning id into party;

  result := post_purchase(shop, jsonb_build_object('business_date', current_date - 2,
    'party_id', party, 'cash_paid', 0, 'lines', jsonb_build_array(jsonb_build_object(
      'product_id', product, 'unit_id', unit_id, 'qty_entered', 10, 'unit_price', 10))));
  older := (result->>'purchase_id')::uuid;
  result := post_purchase(shop, jsonb_build_object('business_date', current_date - 1,
    'party_id', party, 'cash_paid', 0, 'lines', jsonb_build_array(jsonb_build_object(
      'product_id', product, 'unit_id', unit_id, 'qty_entered', 10, 'unit_price', 20))));
  newer := (result->>'purchase_id')::uuid;
  select id into source_line from purchase_lines where purchase_id = newer;
  -- Omit party and document id: inherit the source invoice, as before 66.
  result := post_return(shop, jsonb_build_object('business_date', current_date,
    'kind', 'purchase_return', 'refund_cash', 0, 'lines', jsonb_build_array(jsonb_build_object(
      'original_line_id', source_line, 'qty_base', 1, 'unit_price', 999))));
  returned := (result->>'return_id')::uuid;
  perform pg_temp.assert_money((result->>'total')::numeric, 20, 'historical return price');
  perform pg_temp.assert_money((result->>'cost')::numeric, 20, 'specific purchase lot cost');
  if (select party_id from returns where id = returned) is distinct from party then
    raise exception 'return party inheritance failed';
  end if;
  perform pg_temp.assert_money((select stock_value from v_product_stock where product_id = product), 280, 'stock value after return');
  select id into return_bill from party_bills where source_table = 'returns' and source_id = returned;
  perform pg_temp.assert_money((select sum(amount) from party_bill_offsets where source_bill_id = return_bill), 20, 'offset amount');
  perform settle_return_bill(return_bill);
  perform pg_temp.assert_money((select sum(amount) from party_bill_offsets where source_bill_id = return_bill), 20, 'repeat settlement is idempotent');
  perform pg_temp.assert_money((select supplier_payable from dues_on(shop, current_date - 1)), 300, 'historical due excludes future return');
  perform pg_temp.assert_money((select supplier_payable from dues_on(shop, current_date)), 280, 'current due includes return');

  result := post_sale(shop, jsonb_build_object('business_date', current_date,
    'party_id', party, 'cash_paid', 0, 'lines', jsonb_build_array(jsonb_build_object(
      'product_id', product, 'unit_id', unit_id, 'qty_entered', 1, 'unit_price', 30))));
  sale_id := (result->>'sale_id')::uuid;
  -- Resolve the line through the returned document id without PL/pgSQL name ambiguity.
  select sl.id into sale_line from sale_lines sl where sl.sale_id = (result->>'sale_id')::uuid;
  begin
    perform post_return(shop, jsonb_build_object('business_date', current_date,
      'kind', 'sale_return', 'refund_cash', 30, 'lines', jsonb_build_array(jsonb_build_object(
        'original_line_id', sale_line, 'qty_base', 1))));
    raise exception 'TEST_FAILED: empty drawer accepted a refund';
  exception when others then
    if sqlerrm not like 'INSUFFICIENT_CASH:%' then raise; end if;
  end;
  result := post_return(shop, jsonb_build_object('business_date', current_date,
    'kind', 'sale_return', 'refund_cash', 0, 'lines', jsonb_build_array(jsonb_build_object(
      'original_line_id', sale_line, 'qty_base', 1))));
  perform pg_temp.assert_money((select customer_receivable from dues_on(shop, current_date)), 0, 'sale return settles customer only');
  perform pg_temp.assert_money((select supplier_payable from dues_on(shop, current_date)), 280, 'customer return leaves supplier side unchanged');

  perform post_capital_movement(shop, jsonb_build_object('business_date', current_date, 'kind', 'in', 'amount', 500));
  result := record_payment(shop, jsonb_build_object('business_date', current_date, 'party_id', party, 'direction', 'out', 'amount', 280));
  perform pg_temp.assert_money((result->>'allocated')::numeric, 280, 'payment allocates after return offsets');
  perform pg_temp.assert_money((select supplier_payable from dues_on(shop, current_date)), 0, 'supplier fully settled');
  if exists(select 1 from v_bill_balances where shop_id = shop and balance < -0.001) then
    raise exception 'negative bill balance after payment';
  end if;

  result := post_sale(shop, jsonb_build_object('business_date', current_date,
    'party_id', party, 'cash_paid', 0, 'lines', jsonb_build_array(jsonb_build_object(
      'product_id', product, 'unit_id', unit_id, 'qty_entered', 1, 'unit_price', 30))));
  paid_sale := (result->>'sale_id')::uuid;
  perform record_payment(shop, jsonb_build_object('business_date', current_date, 'party_id', party, 'direction', 'in', 'amount', 30));
  select qty into before_qty from v_product_stock where product_id = product;
  begin
    perform reverse_sale(shop, paid_sale, 'Regression check');
    raise exception 'TEST_FAILED: paid bill reversal accepted';
  exception when others then
    if sqlerrm not like 'HAS_PAYMENTS:%' then raise; end if;
  end;
  select qty into after_qty from v_product_stock where product_id = product;
  perform pg_temp.assert_money(after_qty, before_qty, 'rejected reversal rolls stock back');
  if has_function_privilege('authenticated', 'settle_return_bill(uuid)', 'EXECUTE') then
    raise exception 'internal settlement helper exposed to authenticated';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'party_bill_offsets'::regclass) then
    raise exception 'offset RLS disabled';
  end if;

  result := post_purchase(shop, jsonb_build_object('business_date', current_date,
    'party_id', party, 'cash_paid', 0, 'bill_discount', 200,
    'lines', jsonb_build_array(jsonb_build_object('product_id', product, 'unit_id', unit_id,
      'qty_entered', 300, 'unit_price', 1))));
  precise_purchase := (result->>'purchase_id')::uuid;
  select pl.id into precise_line from purchase_lines pl where pl.purchase_id = precise_purchase;
  for i in 1..2 loop
    result := post_return(shop, jsonb_build_object('business_date', current_date,
      'kind', 'purchase_return', 'refund_cash', 0,
      'lines', jsonb_build_array(jsonb_build_object('original_line_id', precise_line, 'qty_base', 150))));
    perform pg_temp.assert_money((result->>'total')::numeric, 50, 'exact partial return with repeating unit rate');
  end loop;
  perform pg_temp.assert_money((select sum(rl.line_total) from return_lines rl where rl.original_purchase_line_id = precise_line), 100, 'split returns exactly equal invoice');

  result := post_purchase(shop, jsonb_build_object('business_date', current_date,
    'party_id', party, 'cash_paid', 0, 'bill_discount', 0.01,
    'lines', jsonb_build_array(
      jsonb_build_object('product_id', product, 'unit_id', unit_id, 'qty_entered', 1, 'unit_price', 1),
      jsonb_build_object('product_id', product, 'unit_id', unit_id, 'qty_entered', 1, 'unit_price', 1),
      jsonb_build_object('product_id', product, 'unit_id', unit_id, 'qty_entered', 1, 'unit_price', 1))));
  multi_purchase := (result->>'purchase_id')::uuid;
  for line_record in select pl.id from purchase_lines pl where pl.purchase_id = multi_purchase order by pl.line_no loop
    result := post_return(shop, jsonb_build_object('business_date', current_date,
      'kind', 'purchase_return', 'refund_cash', 0,
      'lines', jsonb_build_array(jsonb_build_object('original_line_id', line_record.id, 'qty_base', 1))));
    exact_sum := exact_sum + (result->>'total')::numeric;
  end loop;
  perform pg_temp.assert_money(exact_sum, 2.99, 'all header-discount cents allocated exactly once');

  select qty into before_qty from v_product_stock where product_id = product;
  edit_payload := jsonb_build_object('business_date', current_date, 'party_id', party, 'cash_paid', 0,
    'lines', jsonb_build_array(jsonb_build_object('product_id', product, 'unit_id', unit_id, 'qty_entered', 1, 'unit_price', 30)));
  result := post_sale(shop, edit_payload);
  edit_id := (result->>'sale_id')::uuid;
  edit_payload := jsonb_set(edit_payload, '{lines,0,qty_entered}', '2');
  result := edit_document(shop, 'sale', edit_id, edit_payload, 'Increase quantity');
  replacement := (result->>'sale_id')::uuid;
  perform pg_temp.assert_money((select qty from v_product_stock where product_id = product), before_qty - 2, 'sale edit changes stock once');
  if (select status from sales where id = edit_id) <> 'reversed' then raise exception 'old sale not reversed'; end if;
  perform reverse_sale(shop, replacement, 'Cancel corrected sale');
  perform pg_temp.assert_money((select qty from v_product_stock where product_id = product), before_qty, 'sale cancellation restores stock');

  edit_payload := jsonb_build_object('business_date', current_date, 'party_id', party, 'cash_paid', 0,
    'lines', jsonb_build_array(jsonb_build_object('product_id', product, 'unit_id', unit_id, 'qty_entered', 1, 'unit_price', 2)));
  result := post_purchase(shop, edit_payload);
  edit_id := (result->>'purchase_id')::uuid;
  edit_payload := jsonb_set(edit_payload, '{lines,0,qty_entered}', '2');
  result := edit_document(shop, 'purchase', edit_id, edit_payload, 'Increase quantity');
  replacement := (result->>'purchase_id')::uuid;
  perform pg_temp.assert_money((select qty from v_product_stock where product_id = product), before_qty + 2, 'purchase edit changes stock once');
  perform reverse_purchase(shop, replacement, 'Cancel corrected purchase');
  perform pg_temp.assert_money((select qty from v_product_stock where product_id = product), before_qty, 'purchase cancellation restores stock');

  -- A return edit reverses its old stock/credit effects before reposting.
  result := post_purchase(shop, jsonb_build_object('business_date', current_date, 'party_id', party, 'cash_paid', 0,
    'lines', jsonb_build_array(jsonb_build_object('product_id', product, 'unit_id', unit_id, 'qty_entered', 3, 'unit_price', 10))));
  edit_id := (result->>'purchase_id')::uuid;
  select pl.id into source_line from purchase_lines pl where pl.purchase_id = edit_id;
  edit_payload := jsonb_build_object('business_date', current_date, 'party_id', party, 'kind', 'purchase_return',
    'original_purchase_id', edit_id, 'refund_cash', 0,
    'lines', jsonb_build_array(jsonb_build_object('original_line_id', source_line, 'qty_base', 1)));
  result := post_return(shop, edit_payload);
  returned := (result->>'return_id')::uuid;
  edit_payload := jsonb_set(edit_payload, '{lines,0,qty_base}', '2');
  result := edit_document(shop, 'return', returned, edit_payload, 'Correct quantity');
  replacement := (result->>'return_id')::uuid;
  perform pg_temp.assert_money((select qty from v_product_stock where product_id = product), before_qty + 1, 'return edit changes stock once');
  perform reverse_return(shop, replacement, 'Cancel corrected return');
  perform pg_temp.assert_money((select qty from v_product_stock where product_id = product), before_qty + 3, 'return cancellation restores stock');
  perform pg_temp.assert_money((select sum(balance) from v_bill_balances where shop_id = shop and direction='payable'), 30, 'return cancellation restores purchase due');

  result := record_payment(shop, jsonb_build_object('business_date', current_date, 'party_id', party, 'direction', 'out', 'amount', 30));
  edit_id := (result->>'payment_id')::uuid;
  result := edit_document(shop, 'payment', edit_id,
    jsonb_build_object('business_date', current_date, 'party_id', party, 'direction', 'out', 'amount', 20), 'Correct payment');
  replacement := (result->>'payment_id')::uuid;
  perform pg_temp.assert_money((select sum(balance) from v_bill_balances where shop_id = shop and direction='payable'), 10, 'payment edit reallocates corrected amount');
  perform reverse_payment(shop, replacement, 'Cancel payment');
  perform pg_temp.assert_money((select sum(balance) from v_bill_balances where shop_id = shop and direction='payable'), 30, 'payment cancellation restores due');

  -- A payable to a customer must not absorb a payment intended for the same
  -- person's supplier account.
  insert into shops(name) values ('Separate account fixture') returning id into side_shop;
  perform seed_new_shop(side_shop);
  select id into side_unit from units where shop_id=side_shop and name='PIECE';
  insert into products(shop_id,name,base_unit_id) values(side_shop,'Side fixture product',side_unit) returning id into side_product;
  insert into parties(shop_id,name,phone,kind) values(side_shop,'Both roles','01700000002','both') returning id into side_party;
  perform post_capital_movement(side_shop,jsonb_build_object('business_date',current_date-2,'kind','in','amount',500));
  perform post_purchase(side_shop,jsonb_build_object('business_date',current_date-2,'party_id',side_party,'cash_paid',10,
    'lines',jsonb_build_array(jsonb_build_object('product_id',side_product,'unit_id',side_unit,'qty_entered',1,'unit_price',10))));
  result := post_sale(side_shop,jsonb_build_object('business_date',current_date-1,'party_id',side_party,'cash_paid',100,
    'lines',jsonb_build_array(jsonb_build_object('product_id',side_product,'unit_id',side_unit,'qty_entered',1,'unit_price',100))));
  side_sale := (result->>'sale_id')::uuid;
  select sl.id into side_sale_line from sale_lines sl where sl.sale_id=side_sale;
  perform post_return(side_shop,jsonb_build_object('business_date',current_date-1,'party_id',side_party,'kind','sale_return','refund_cash',0,
    'lines',jsonb_build_array(jsonb_build_object('original_line_id',side_sale_line,'qty_base',1))));
  perform post_purchase(side_shop,jsonb_build_object('business_date',current_date,'party_id',side_party,'cash_paid',0,
    'lines',jsonb_build_array(jsonb_build_object('product_id',side_product,'unit_id',side_unit,'qty_entered',1,'unit_price',50))));
  result := record_payment(side_shop,jsonb_build_object('business_date',current_date,'party_id',side_party,'direction','out','amount',50,'party_side','supplier'));
  edit_id := (result->>'payment_id')::uuid;
  perform pg_temp.assert_money((select supplier_payable from dues_on(side_shop,current_date)),0,'supplier payment stays on supplier account');
  perform pg_temp.assert_money((select owed_to_customers from dues_on(side_shop,current_date)),100,'supplier payment preserves customer refund balance');
  result := edit_document(side_shop,'payment',edit_id,
    jsonb_build_object('business_date',current_date,'party_id',side_party,'direction','out','amount',20,'party_side','supplier'),'Correct scoped payment');
  replacement := (result->>'payment_id')::uuid;
  perform pg_temp.assert_money((select supplier_payable from dues_on(side_shop,current_date)),30,'supplier payment edit preserves scope');
  perform pg_temp.assert_money((select owed_to_customers from dues_on(side_shop,current_date)),100,'supplier payment edit leaves customer refund');
  perform record_payment(side_shop,jsonb_build_object('business_date',current_date,'party_id',side_party,'direction','out','amount',30,'party_side','customer'));
  perform pg_temp.assert_money((select supplier_payable from dues_on(side_shop,current_date)),30,'customer refund payment leaves supplier debt');
  perform pg_temp.assert_money((select owed_to_customers from dues_on(side_shop,current_date)),70,'customer refund payment settles customer account');
  perform reverse_payment(side_shop,replacement,'Cancel supplier payment');
  perform pg_temp.assert_money((select supplier_payable from dues_on(side_shop,current_date)),50,'scoped payment reversal restores supplier balance');
  perform pg_temp.assert_money((select owed_to_customers from dues_on(side_shop,current_date)),70,'scoped payment reversal leaves customer balance');
  raise notice 'Return regressions passed; rolling back fixtures';
end $$;
rollback;
