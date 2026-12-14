-- Configuracion de las boletas de ACME que se maneja desde el admin (seccion Boletas).
-- Una sola fila "global". El backend la lee con la clave de servicio; lo que no
-- este aqui sale de sus variables de entorno. Los secretos (certificado, clave SOL,
-- clave del correo) NO van aqui: quedan solo en el servidor.

create table if not exists public.boletas_config (
  id text primary key default 'global' check (id = 'global'),
  activas boolean not null default false,
  ambiente text not null default 'beta' check (ambiente in ('beta', 'produccion')),
  serie text not null default 'B001' check (serie ~ '^B[A-Z0-9]{3}$'),
  desde timestamptz,
  ruc text check (ruc is null or ruc ~ '^[0-9]{11}$'),
  razon_social text,
  nombre_comercial text,
  direccion text,
  ubigeo text check (ubigeo is null or ubigeo ~ '^[0-9]{6}$'),
  departamento text,
  provincia text,
  distrito text,
  correo_remitente text,
  correo_responder_a text,
  nota_correo text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

alter table public.boletas_config enable row level security;

drop policy if exists boletas_config_admin_select on public.boletas_config;
create policy boletas_config_admin_select on public.boletas_config
  for select to authenticated
  using (public.is_admin());

-- Lo que ya esta funcionando hoy (activadas el 10/12/2026 a las 3 p.m. hora de Lima).
insert into public.boletas_config (
  id, activas, ambiente, serie, desde, ruc, razon_social, nombre_comercial, direccion,
  ubigeo, departamento, provincia, distrito, correo_remitente, nota_correo
) values (
  'global', true, 'produccion', 'B001', '2026-12-10T20:00:00Z', '20601466377', 'ACME COURIER S.A.C.',
  'ACME Pedidos', 'PRO. MANCHEGO MUÑOZ 134 BAR. SANTA ANA', '090101', 'HUANCAVELICA', 'HUANCAVELICA',
  'HUANCAVELICA', 'ACME Pedidos <boletas@acmepedidos.com>',
  'Los productos del pedido tienen su propia boleta, emitida por el local.'
) on conflict (id) do nothing;
