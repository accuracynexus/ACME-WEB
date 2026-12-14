-- ============================================================
-- Boletas electronicas de ACME (SUNAT) por cada pedido pagado
-- Fecha: 2026-12-02
--
-- ACME emite su propia boleta por lo que cobra el (envio, recargo por
-- varios locales, condicion en productos, tarifa de servicio y comision
-- de pago, con su IGV). La boleta de los productos la emite el local.
--
-- La emite el backend de pagos (acme-pagos-api) directo a SUNAT (SEE - Del
-- Contribuyente): arma el XML UBL 2.1, lo firma con el certificado de ACME,
-- lo manda a SUNAT y le envia el PDF y el XML al correo del comprador.
-- Solo se emite cuando el pedido ya esta pagado (payment_status = 'paid').
--
-- boleta_series lleva el ultimo numero usado de cada serie (B001...).
-- reservar_boleta() le da a un pedido su numero una sola vez: si se
-- vuelve a llamar devuelve la misma boleta, asi no hay numeros saltados
-- ni dos boletas para el mismo pedido.
-- ============================================================

create table if not exists public.boleta_series (
  serie text primary key check (serie ~ '^B[A-Z0-9]{3}$'),
  last_number bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.boletas (
  id uuid primary key default gen_random_uuid(),
  -- Pedido que lleva el cobro (en un pedido de varios locales, el principal).
  order_id uuid not null unique references public.orders (id) on delete restrict,
  serie text not null,
  numero bigint not null,
  -- pendiente: numero reservado, aun no enviada a SUNAT
  -- emitida: SUNAT la acepto (o la acepto con observaciones)
  -- error: SUNAT no respondio o pidio reintentar; el cron la reintenta
  -- rechazada: SUNAT la rechazo (hay que revisarla a mano)
  -- anulada: dada de baja
  status text not null default 'pendiente'
    check (status in ('pendiente', 'emitida', 'error', 'rechazada', 'anulada')),
  issue_date date,
  total numeric(12, 2),
  total_gravada numeric(12, 2),
  total_igv numeric(12, 2),
  customer_email text,
  customer_name text,
  customer_doc_type text,
  customer_doc_number text,
  items jsonb not null default '[]'::jsonb,
  -- XML firmado tal como se mando a SUNAT (los reintentos mandan el mismo).
  xml_firmado text,
  -- DigestValue de la firma: va en el QR y en el PDF.
  hash text,
  sunat_accepted boolean,
  sunat_code integer,
  sunat_description text,
  -- Constancia de recepcion (CDR) de SUNAT, zip en base64.
  cdr_b64 text,
  email_sent_at timestamptz,
  email_error text,
  error text,
  attempts integer not null default 0,
  request_json jsonb,
  response_json jsonb,
  emitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (serie, numero)
);

create index if not exists boletas_status_idx on public.boletas (status) where status <> 'emitida';
create index if not exists boletas_created_idx on public.boletas (created_at desc);

comment on table public.boletas is
  'Boletas electronicas de ACME (envio, tarifa de servicio, comision...) por pedido pagado. Las emite acme-pagos-api directo a SUNAT y las manda por correo.';

alter table public.boleta_series enable row level security;
alter table public.boletas enable row level security;

-- Admins de plataforma ven todas; cada cliente ve las de sus pedidos.
-- Nadie escribe desde el navegador: escribe el backend con la clave de servicio.
drop policy if exists boletas_admin_select on public.boletas;
create policy boletas_admin_select on public.boletas
  for select to authenticated
  using (public.is_admin());

-- (Las columnas internas como xml_firmado o cdr_b64 tambien se leen, pero
-- son del mismo cliente y de su propia boleta.)
drop policy if exists boletas_customer_select on public.boletas;
create policy boletas_customer_select on public.boletas
  for select to authenticated
  using (exists (
    select 1 from public.orders o
     where o.id = boletas.order_id and o.customer_id = auth.uid()
  ));

drop policy if exists boleta_series_admin_select on public.boleta_series;
create policy boleta_series_admin_select on public.boleta_series
  for select to authenticated
  using (public.is_admin());

-- Da (o devuelve) la boleta del pedido con el siguiente numero de la serie.
-- Solo para pedidos pagados. Atomica: dos llamadas a la vez no reciben el
-- mismo numero ni crean dos boletas para el pedido.
create or replace function public.reservar_boleta(p_order_id uuid, p_serie text)
returns public.boletas
language plpgsql
security definer
set search_path = public
as $$
declare
  v_boleta public.boletas;
  v_numero bigint;
begin
  select * into v_boleta from public.boletas where order_id = p_order_id;
  if found then
    return v_boleta;
  end if;

  if not exists (
    select 1 from public.orders
     where id = p_order_id and coalesce(payment_status::text, '') = 'paid'
  ) then
    raise exception 'El pedido % no esta pagado; no se emite boleta.', p_order_id;
  end if;

  -- Bloquea el pedido para que dos llamadas a la vez no reserven dos numeros.
  perform 1 from public.orders where id = p_order_id for update;
  select * into v_boleta from public.boletas where order_id = p_order_id;
  if found then
    return v_boleta;
  end if;

  insert into public.boleta_series (serie, last_number)
  values (p_serie, 1)
  on conflict (serie) do update
    set last_number = public.boleta_series.last_number + 1,
        updated_at = now()
  returning last_number into v_numero;

  insert into public.boletas (order_id, serie, numero)
  values (p_order_id, p_serie, v_numero)
  returning * into v_boleta;

  return v_boleta;
end;
$$;

revoke all on function public.reservar_boleta(uuid, text) from public, anon, authenticated;
grant execute on function public.reservar_boleta(uuid, text) to service_role;
