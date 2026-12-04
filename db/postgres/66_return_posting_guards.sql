-- KoshAgar ERP - 66_return_posting_guards.sql
--
-- The return RPC used to trust a unit price supplied by the browser. The
-- browser's discount ratio was rounded as currency (two decimals), which
-- changed historical return values for discounts that were not whole
-- percentage points. Derive the return amount here from the frozen invoice
-- lines and serialize returns against each source line.
--
-- Existing invoice and return rows are not rewritten by this migration.
--
begin;

-- A finite unit price cannot represent every exact cent amount (100 / 300 is
-- a repeating decimal). Preserve the stored values and column identity, then
-- let the posting RPC supply the authoritative historical line amount.
alter table return_lines alter column line_total drop expression if exists;

create or replace function default_return_line_total()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.line_total is null then
    new.line_total := round(new.qty_base * new.unit_price, 2);
  elsif tg_op = 'UPDATE' then
    if (new.qty_base is distinct from old.qty_base or new.unit_price is distinct from old.unit_price)
       and new.line_total is not distinct from old.line_total then
      new.line_total := round(new.qty_base * new.unit_price, 2);
    end if;
  end if;
  if new.line_total < 0 then
    raise exception 'INVALID_RETURN_AMOUNT: return amount cannot be negative.';
  end if;
  return new;
end $$;

drop trigger if exists return_line_total_default on return_lines;
create trigger return_line_total_default
before insert or update on return_lines
for each row execute function default_return_line_total();
revoke all on function default_return_line_total() from public, anon, authenticated;

create or replace function post_return(p_shop uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_key       text := p_payload->>'idempotency_key';
  v_hit       jsonb;
  v_kind      text := p_payload->>'kind';
  v_date      date := (p_payload->>'business_date')::date;
  v_at        timestamptz := coalesce((p_payload->>'occurred_at')::timestamptz, now());
  v_party     uuid := nullif(p_payload->>'party_id', '')::uuid;
  v_orig_s    uuid := nullif(p_payload->>'original_sale_id', '')::uuid;
  v_orig_p    uuid := nullif(p_payload->>'original_purchase_id', '')::uuid;
  v_refund    numeric(18,2) := coalesce((p_payload->>'refund_cash')::numeric, 0);
  v_account   uuid := nullif(p_payload->>'cash_account_id', '')::uuid;
  v_id        uuid;
  v_no        text;
  v_line      jsonb;
  v_i         int := 0;
  v_orig_ln   uuid;
  v_qty       numeric(18,3);
  v_price     numeric(18,4);
  v_line_id   uuid;
  v_product   uuid;
  v_status    text;
  v_cost      numeric(18,2);
  v_total     numeric(18,2) := 0;
  v_totcost   numeric(18,2) := 0;
  v_orig_qty  numeric(18,3);
  v_orig_line_total numeric(18,2);
  v_bill_discount numeric(18,2);
  v_bill_lines numeric(18,2);
  v_bill_previous numeric(18,2);
  v_orig_line_no int;
  v_returned_qty numeric(18,3);
  v_returned_amount numeric(18,2);
  v_eligible_amount numeric(18,2);
  v_line_amount numeric(18,2);
  v_result    jsonb;
  v_source_party uuid;
  v_allow_neg boolean := coalesce((p_payload->>'allow_negative')::boolean, false)
                         and is_backend_session();
begin
  if v_key is not null then
    v_hit := idempotent_hit(p_shop, v_key);
    if v_hit is not null then return v_hit; end if;
  end if;

  perform assert_period_writable(p_shop, v_date);

  if v_kind not in ('sale_return', 'purchase_return') then
    raise exception 'INVALID_KIND: return kind must be sale_return or purchase_return.';
  end if;
  if jsonb_array_length(coalesce(p_payload->'lines', '[]'::jsonb)) = 0 then
    raise exception 'EMPTY_DOCUMENT: a return must have at least one line.';
  end if;
  if v_refund < 0 then
    raise exception 'INVALID_REFUND: refund cash cannot be negative.';
  end if;

  -- Preserve party inheritance and the cash guard from migrations 31/49/50.
  if v_kind = 'sale_return' then
    select s.id, s.party_id into v_orig_s, v_source_party
    from sales s join sale_lines sl on sl.sale_id = s.id
    where sl.id = nullif(p_payload->'lines'->0->>'original_line_id', '')::uuid
      and s.shop_id = p_shop and s.status = 'posted';
  else
    select p.id, p.party_id into v_orig_p, v_source_party
    from purchases p join purchase_lines pl on pl.purchase_id = p.id
    where pl.id = nullif(p_payload->'lines'->0->>'original_line_id', '')::uuid
      and p.shop_id = p_shop and p.status = 'posted';
  end if;
  if not found then
    raise exception 'ORIGINAL_LINE_NOT_FOUND: the posted source invoice was not found.';
  end if;
  if v_party is not null and v_source_party is not null and v_party <> v_source_party then
    raise exception 'RETURN_PARTY_MISMATCH: a return must credit the original party.';
  end if;
  v_party := coalesce(v_source_party, v_party);
  perform assert_party_in_shop(p_shop, v_party);

  if v_kind = 'sale_return' and v_refund > 0 then
    if v_account is null then v_account := default_cash_account(p_shop); end if;
    if not v_allow_neg and v_refund > cash_balance_as_of(p_shop, v_account, v_date) + 0.001 then
      raise exception 'INSUFFICIENT_CASH: refund exceeds available cash on %.', v_date;
    end if;
  end if;

  v_no := next_document_no(p_shop,
            case when v_kind = 'sale_return' then 'sale_return' else 'purchase_return' end,
            v_date);

  insert into returns (shop_id, return_no, kind, party_id,
                       original_sale_id, original_purchase_id,
                       occurred_at, business_date, note, created_by)
  values (p_shop, v_no, v_kind, v_party, v_orig_s, v_orig_p, v_at, v_date,
          coalesce(p_payload->>'note', ''), auth.uid())
  returning id into v_id;

  for v_line in select * from jsonb_array_elements(p_payload->'lines') loop
    v_i := v_i + 1;
    v_orig_ln := nullif(v_line->>'original_line_id', '')::uuid;
    v_qty := (v_line->>'qty_base')::numeric;
    if v_orig_ln is null or v_qty is null or v_qty <= 0 then
      raise exception 'INVALID_RETURN_LINE: every return line needs a source line and positive quantity.';
    end if;

    if v_kind = 'sale_return' then
      -- Lock the source line so concurrent returns cannot both consume its
      -- remaining quantity or calculate against the same prior return total.
      select sl.product_id, sl.qty_base, sl.line_total, s.bill_discount, sl.line_no,
             s.status, s.id
        into v_product, v_orig_qty, v_orig_line_total, v_bill_discount, v_orig_line_no,
             v_status, v_orig_s
      from sale_lines sl
      join sales s on s.id = sl.sale_id and s.shop_id = sl.shop_id
      where sl.id = v_orig_ln and sl.shop_id = p_shop
      for update of sl, s;

      if not found or v_status <> 'posted' then
        raise exception 'ORIGINAL_LINE_NOT_FOUND: the posted source sale line was not found.';
      end if;
      if v_orig_s is distinct from (select original_sale_id from returns where id = v_id)
         or (nullif(p_payload->>'original_sale_id', '') is not null
             and v_orig_s is distinct from (p_payload->>'original_sale_id')::uuid) then
        raise exception 'RETURN_SOURCE_MISMATCH: all lines must belong to the linked original sale.';
      end if;

      select coalesce(sum(line_total), 0) into v_bill_lines
        from sale_lines where sale_id = v_orig_s and shop_id = p_shop;
      select coalesce(sum(line_total), 0) into v_bill_previous
        from sale_lines where sale_id = v_orig_s and shop_id = p_shop and line_no < v_orig_line_no;
      select coalesce(sum(rl.qty_base), 0), coalesce(sum(rl.line_total), 0)
        into v_returned_qty, v_returned_amount
      from return_lines rl
      join returns r on r.id = rl.return_id and r.status = 'posted'
      where rl.original_sale_line_id = v_orig_ln and rl.shop_id = p_shop;

      v_eligible_amount := v_orig_line_total
        - case when v_bill_lines > 0
            then round(v_bill_discount * (v_bill_previous + v_orig_line_total) / v_bill_lines, 2)
                 - round(v_bill_discount * v_bill_previous / v_bill_lines, 2)
            else 0 end;
      if v_eligible_amount < 0 then
        raise exception 'HISTORICAL_DISCOUNT_INVALID: the original sale discount exceeds this line value.';
      end if;
      if v_qty + v_returned_qty > v_orig_qty + 0.0001 then
        raise exception 'RETURN_EXCEEDS_ORIGINAL: % already returned of % sold; cannot return a further %.',
          v_returned_qty, v_orig_qty, v_qty;
      end if;
      v_line_amount := round(v_eligible_amount * (v_returned_qty + v_qty) / v_orig_qty, 2)
                       - v_returned_amount;
      if v_line_amount < 0 then
        raise exception 'RETURN_AMOUNT_INVALID: historical sale amount is insufficient for this return.';
      end if;
      v_price := round(v_line_amount / v_qty, 4);
      v_cost := round(v_qty * (select sl.cogs_amount / nullif(sl.qty_base, 0)
                                from sale_lines sl where sl.id = v_orig_ln), 2);

      insert into return_lines (shop_id, return_id, line_no, product_id,
                                original_sale_line_id, product_name, unit_name,
                                qty_base, unit_price, line_total, cost_amount)
      select p_shop, v_id, v_i, sl.product_id, sl.id, sl.product_name, sl.unit_name,
             v_qty, v_price, v_line_amount, v_cost
      from sale_lines sl where sl.id = v_orig_ln
      returning id into v_line_id;

      insert into stock_lots (shop_id, product_id, source_table, source_id,
                              received_at, business_date, qty_received, qty_remaining, unit_cost)
      values (p_shop, v_product, 'return_lines', v_line_id,
              v_at, v_date, v_qty, v_qty,
              (select sl.cogs_amount / nullif(sl.qty_base, 0) from sale_lines sl where sl.id = v_orig_ln));
      insert into inventory_movements (shop_id, product_id, movement_type, qty_delta,
                                       occurred_at, business_date, source_table, source_id, created_by)
      values (p_shop, v_product, 'sale_return', v_qty, v_at, v_date,
              'return_lines', v_line_id, auth.uid());
    else
      -- Purchase value uses the historical purchase line and header discount.
      -- Preserve the original purchase-lot-first costing rule from migration 22.
      select pl.product_id, pl.qty_base, pl.line_total, p.bill_discount, pl.line_no,
             p.status, p.id
        into v_product, v_orig_qty, v_orig_line_total, v_bill_discount, v_orig_line_no,
             v_status, v_orig_p
      from purchase_lines pl
      join purchases p on p.id = pl.purchase_id and p.shop_id = pl.shop_id
      where pl.id = v_orig_ln and pl.shop_id = p_shop
      for update of pl, p;

      if not found or v_status <> 'posted' then
        raise exception 'ORIGINAL_LINE_NOT_FOUND: the posted source purchase line was not found.';
      end if;
      if v_orig_p is distinct from (select original_purchase_id from returns where id = v_id)
         or (nullif(p_payload->>'original_purchase_id', '') is not null
             and v_orig_p is distinct from (p_payload->>'original_purchase_id')::uuid) then
        raise exception 'RETURN_SOURCE_MISMATCH: all lines must belong to the linked original purchase.';
      end if;

      select coalesce(sum(line_total), 0) into v_bill_lines
        from purchase_lines where purchase_id = v_orig_p and shop_id = p_shop;
      select coalesce(sum(line_total), 0) into v_bill_previous
        from purchase_lines where purchase_id = v_orig_p and shop_id = p_shop and line_no < v_orig_line_no;
      select coalesce(sum(rl.qty_base), 0), coalesce(sum(rl.line_total), 0)
        into v_returned_qty, v_returned_amount
      from return_lines rl
      join returns r on r.id = rl.return_id and r.status = 'posted'
      where rl.original_purchase_line_id = v_orig_ln and rl.shop_id = p_shop;

      v_eligible_amount := v_orig_line_total
        - case when v_bill_lines > 0
            then round(v_bill_discount * (v_bill_previous + v_orig_line_total) / v_bill_lines, 2)
                 - round(v_bill_discount * v_bill_previous / v_bill_lines, 2)
            else 0 end;
      if v_eligible_amount < 0 then
        raise exception 'HISTORICAL_DISCOUNT_INVALID: the original purchase discount exceeds this line value.';
      end if;
      if v_qty + v_returned_qty > v_orig_qty + 0.0001 then
        raise exception 'RETURN_EXCEEDS_ORIGINAL: % already returned of % purchased; cannot return a further %.',
          v_returned_qty, v_orig_qty, v_qty;
      end if;
      v_line_amount := round(v_eligible_amount * (v_returned_qty + v_qty) / v_orig_qty, 2)
                       - v_returned_amount;
      if v_line_amount < 0 then
        raise exception 'RETURN_AMOUNT_INVALID: historical purchase amount is insufficient for this return.';
      end if;
      v_price := round(v_line_amount / v_qty, 4);

      insert into return_lines (shop_id, return_id, line_no, product_id,
                                original_purchase_line_id, product_name, unit_name,
                                qty_base, unit_price, line_total, cost_amount)
      select p_shop, v_id, v_i, pl.product_id, pl.id, pl.product_name, pl.unit_name,
             v_qty, v_price, v_line_amount, 0
      from purchase_lines pl where pl.id = v_orig_ln
      returning id into v_line_id;

      v_cost := consume_specific_lot(p_shop, v_orig_ln, v_product, v_qty, 'return_lines', v_line_id);
      update return_lines set cost_amount = v_cost where id = v_line_id;
      insert into inventory_movements (shop_id, product_id, movement_type, qty_delta,
                                       occurred_at, business_date, source_table, source_id, created_by)
      values (p_shop, v_product, 'purchase_return', -v_qty, v_at, v_date,
              'return_lines', v_line_id, auth.uid());
    end if;

    -- Amount is exact cents; unit_price is the four-decimal display rate.
    v_total := v_total + v_line_amount;
    v_totcost := v_totcost + v_cost;
  end loop;

  if v_refund > v_total then
    raise exception 'REFUND_EXCEEDS_RETURN: cash refund exceeds the historical return amount.';
  end if;
  if v_total - v_refund > 0.001 and v_party is null then
    raise exception 'PARTY_REQUIRED: a non-cash return credit needs the original customer or supplier.';
  end if;

  if v_refund > 0 then
    if v_account is null then v_account := default_cash_account(p_shop); end if;
    insert into cash_ledger (shop_id, cash_account_id, direction, amount, occurred_at,
                             business_date, source_table, source_id, note, created_by)
    values (p_shop, v_account,
            case when v_kind = 'sale_return' then 'out' else 'in' end,
            v_refund, v_at, v_date, 'returns', v_id, 'Return ' || v_no, auth.uid());
  end if;

  if v_total - v_refund > 0.001 then
    insert into party_bills (shop_id, party_id, direction, source_table, source_id,
                             occurred_at, business_date, amount, note, created_by)
    values (p_shop, v_party,
            case when v_kind = 'sale_return' then 'payable' else 'receivable' end,
            'returns', v_id, v_at, v_date, v_total - v_refund,
            'Credit for return ' || v_no, auth.uid());
  end if;

  perform write_audit(p_shop, 'return_posted', 'returns', v_id, null,
                      jsonb_build_object('return_no', v_no, 'kind', v_kind,
                                         'total', v_total, 'cost', v_totcost));
  v_result := jsonb_build_object('ok', true, 'return_id', v_id, 'return_no', v_no,
                                 'total', v_total, 'cost', v_totcost);
  if v_key is not null then
    insert into idempotency_keys (shop_id, key, operation, result)
    values (p_shop, v_key, 'post_return', v_result)
    on conflict (shop_id, key) do nothing;
  end if;
  return v_result;
end $$;

grant execute on function post_return(uuid, jsonb) to authenticated;

select 'return prices are derived from locked historical invoice lines' as note;
commit;
