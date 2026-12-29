-- Activa de una vez, para todos los productos (menos Bebidas ACME):
--   * 15% sobre el precio del negocio (no se le suma IGV encima)
--   * tarifa de servicio 2.2% hasta S/ 100 y 1.8% por encima
--
-- CAMBIA LO QUE SE COBRA en menos de un minuto, en la web y en la app.
-- Solo guarda lo que cambia; el resto de Cobros sigue con sus valores.
-- La tarifa se calcula sobre el precio SIN el 15% hasta publicar el servidor de
-- pagos y pulsar "Aplicar estos valores" en Admin > Cobros.
--
-- Deshacer: delete from public.pricing_config where id = 'global';
--   (solo si no habia nada guardado antes)

insert into public.pricing_config (id, config)
values ('global', '{
  "product_markup": {"rate": 0.15, "fixed_per_unit": 0},
  "service_fee": {"tiers": [{"up_to": 100, "rate": 0.022}, {"up_to": null, "rate": 0.018}]},
  "igv": {"applies_to": {"product_markup": false}}
}'::jsonb)
on conflict (id) do update
  set config = jsonb_set(
        jsonb_set(
          jsonb_set(public.pricing_config.config, '{product_markup}',
                    coalesce(public.pricing_config.config -> 'product_markup', '{}') || (excluded.config -> 'product_markup')),
          '{service_fee}',
          coalesce(public.pricing_config.config -> 'service_fee', '{}') || (excluded.config -> 'service_fee')),
        '{igv}',
        coalesce(public.pricing_config.config -> 'igv', '{}') || jsonb_build_object(
          'applies_to', coalesce(public.pricing_config.config #> '{igv,applies_to}', '{}') || (excluded.config #> '{igv,applies_to}'))),
      updated_at = now();
