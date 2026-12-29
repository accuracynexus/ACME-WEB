-- Reglas confirmadas para Cobros:
--   * los precios ya incluyen IGV: no se suma 18% encima de nada
--   * la comision de Yape / tarjeta la asume ACME (sale de su 15%), no el cliente
--   * el cliente ve "Tarifa de servicio" en vez de "Comision"
--
-- CAMBIA LO QUE SE COBRA en menos de un minuto, en la web y en la app.
-- Requiere 202612290007. Se puede volver atras desde Admin > Cobros.

update public.pricing_config
   set config = config || jsonb_build_object(
         'igv', coalesce(config -> 'igv', '{}') || '{
           "mode": "included",
           "applies_to": {"delivery": true, "multi_store": true, "service_fee": true, "product_markup": true}
         }'::jsonb,
         'gateways', coalesce(config -> 'gateways', '{}') || '{
           "yape_directo": {"mode": "absorb"}, "izipay": {"mode": "absorb"},
           "culqi_yape": {"mode": "absorb"}, "culqi_card": {"mode": "absorb"}
         }'::jsonb,
         'display', jsonb_build_object('labels', coalesce(config #> '{display,labels}', '{}') || '{"comision": "Tarifa de servicio"}'::jsonb)
       ),
       updated_at = now()
 where id = 'global';
