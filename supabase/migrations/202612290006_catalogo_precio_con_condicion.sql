-- El catalogo (web y app) muestra el precio con la condicion en productos que
-- esta guardada en Admin > Cobros. Solo expone eso: ni tarifas ni pasarelas.
--
-- Sin configuracion guardada devuelve 0 y todo se ve como antes.
-- Rollback: drop function public.get_catalog_markup();

create or replace function public.get_catalog_markup()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object(
      'rate', coalesce((config #>> '{product_markup,rate}')::numeric, 0),
      'fixed', coalesce((config #>> '{product_markup,fixed_per_unit}')::numeric, 0),
      'exempt', coalesce(config #> '{service_fee,exempt_categories}', '["Bebidas ACME"]'::jsonb),
      'rules', coalesce((
        select jsonb_agg(jsonb_build_object(
          'merchant_id', r ->> 'merchant_id',
          'rate', r -> 'markup_rate',
          'fixed', r -> 'markup_fixed_per_unit'))
        from jsonb_array_elements(coalesce(config -> 'merchant_rules', '[]'::jsonb)) r), '[]'::jsonb))
    from public.pricing_config where id = 'global'
  ), '{"rate": 0, "fixed": 0, "exempt": [], "rules": []}'::jsonb);
$$;

grant execute on function public.get_catalog_markup() to anon, authenticated;

notify pgrst, 'reload schema';
