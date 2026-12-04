-- Requires 01-84. Forward-only; no historical record is rewritten.
--
-- Found by the full test, 2026-12-04: a bill discount larger than the bill was
-- refused, but with a misleading message - "received 0.00 against a bill of
-- -10.00" on a sale, and a check-constraint name on a purchase. The refusal was
-- right; the reason given was not. The rule is now said in its own words, before
-- anything else is worked out from the discount.
begin;

do $migration$
declare src text; fn text; anchor text; total_word text;
begin
  foreach fn in array array['_erp69_post_sale','_erp69_post_purchase'] loop
    select replace(pg_get_functiondef(format('public.%I(uuid,jsonb)',fn)::regprocedure), E'\r', '') into src;
    if position('is larger than the bill' in src) > 0 then continue; end if;   -- already applied
    anchor := case fn when '_erp69_post_sale' then E'  v_net := v_gross - v_discount;\n'
                      else E'  v_goods := v_gross - v_discount;\n' end;
    if position(anchor in src) = 0 then
      raise exception 'MIGRATION_PREREQUISITE: % body differs from the reviewed version.', fn;
    end if;
    -- 82 put the percentage step just before this anchor, so v_discount is final here.
    src := replace(src, anchor,
         E'  -- 85: a discount can be the whole bill, never more.\n'
      || E'  if v_discount > v_gross + 0.001 then\n'
      || E'    raise exception ''INVALID_DISCOUNT: the discount (%) is larger than the bill (%).'', v_discount, v_gross;\n'
      || E'  end if;\n'
      || anchor);
    execute src;
  end loop;
end $migration$;

select 'a discount larger than the bill is refused with a clear reason' as note;
commit;
