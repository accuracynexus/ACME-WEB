-- Facturas electronicas de ACME (SUNAT), por el mismo camino que las boletas.
--
-- El comprador que pide factura deja su RUC al comprar (o se lo pone el admin):
-- queda en pedido_facturacion. Si el pedido tiene fila ahi, el backend de pagos
-- le reserva un numero de la serie de facturas (F001) en vez de la de boletas.
-- La factura se guarda en public.boletas igual que una boleta; la serie dice
-- cual es: B... boleta, F... factura.
--
-- Las facturas nacen APAGADAS para los clientes (facturas_activas = false): se
-- prenden en Admin > Boletas > Configuracion. Idempotente.
--
-- Rollback: apagar facturas_activas. No borrar pedido_facturacion ni volver al
-- check anterior si ya se emitio alguna factura.

begin;

-- Series de factura ademas de las de boleta.
alter table public.boleta_series drop constraint if exists boleta_series_serie_check;
alter table public.boleta_series
  add constraint boleta_series_serie_check check (serie ~ '^[BF][A-Z0-9]{3}$');

alter table public.boletas_config
  add column if not exists facturas_activas boolean not null default false,
  add column if not exists serie_factura text not null default 'F001'
    check (serie_factura ~ '^F[A-Z0-9]{3}$');

create table if not exists public.pedido_facturacion (
  -- En un pedido de varios locales, el principal (el que lleva el cobro).
  order_id uuid primary key references public.orders (id) on delete cascade,
  ruc text not null check (ruc ~ '^[0-9]{11}$'),
  razon_social text not null,
  direccion text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.pedido_facturacion is
  'RUC y razon social de los pedidos que llevan factura de ACME en vez de boleta. Escribe solo el backend de pagos.';

alter table public.pedido_facturacion enable row level security;
revoke all on public.pedido_facturacion from anon, authenticated;
grant select on public.pedido_facturacion to authenticated;
grant all on public.pedido_facturacion to service_role;

drop policy if exists pedido_facturacion_admin_select on public.pedido_facturacion;
create policy pedido_facturacion_admin_select on public.pedido_facturacion
  for select to authenticated
  using (public.is_admin());

drop policy if exists pedido_facturacion_customer_select on public.pedido_facturacion;
create policy pedido_facturacion_customer_select on public.pedido_facturacion
  for select to authenticated
  using (exists (
    select 1 from public.orders o
     where o.id = pedido_facturacion.order_id and o.customer_id = auth.uid()
  ));

commit;

-- Que la API vea la tabla y las columnas nuevas de inmediato.
notify pgrst, 'reload schema';
