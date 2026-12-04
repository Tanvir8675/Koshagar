-- Requires 01-83. Forward-only; no existing product is changed.
--
-- Found by the full screen test, 2026-12-04: adding a product with the
-- category left empty failed with
--   null value in column "category" of relation "products" violates not-null constraint
-- create_product (38) turned an empty category into NULL, but products.category
-- is NOT NULL DEFAULT '' (02). The screen shows category as optional, so an
-- empty one is stored as '' - exactly what the column's own default is.
begin;

do $migration$
declare src text; old_expr text := E'nullif(trim(coalesce(p_category, \'\')), \'\')';
begin
  select replace(pg_get_functiondef('public.create_product(uuid,text,uuid,text)'::regprocedure), E'\r', '') into src;
  if position(old_expr in src) = 0 then
    if position(E'trim(coalesce(p_category, \'\'))' in src) > 0 then
      return;   -- already applied
    end if;
    raise exception 'MIGRATION_PREREQUISITE: create_product body differs from the reviewed version.';
  end if;
  execute replace(src, old_expr, E'trim(coalesce(p_category, \'\'))');
end $migration$;

select 'a product can be added without a category' as note;
commit;
