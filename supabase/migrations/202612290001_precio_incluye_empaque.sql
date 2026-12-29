-- El panel pide un solo precio que ya incluye el empaque.
--
-- No mueve datos: al 2026-12-29 ningun producto tenia empaque aparte.
-- packaging_cost no se borra porque la version publicada del panel todavia la
-- lee y la escribe; se podra quitar cuando el panel nuevo este en produccion.

comment on column public.products.base_price is
  'Precio del producto en soles: costo base mas costo de empaque.';

comment on column public.products.packaging_cost is
  'En desuso: el empaque va incluido en base_price. Queda en 0.';
