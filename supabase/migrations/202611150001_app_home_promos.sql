-- ACME - 15 de noviembre
-- Las tarjetas de promocion del inicio de la app cliente, editables desde el
-- panel por el admin del sistema.
--
-- Hasta ahora eran tres tarjetas fijas en el codigo de la app: cambiarlas por
-- temporada obligaba a publicar una version nueva. Ahora la app las lee de aca
-- y el panel las edita con una vista previa igual a lo que se ve en el movil.
--
-- Nada que ver con la tabla `promotions` (cupones y descuentos de comercios):
-- esto es solo la tarjeta decorativa del inicio.

create table if not exists public.app_home_promos (
  id            uuid primary key default gen_random_uuid(),
  -- Insignia de la tarjeta: "31 OCT", "1 Y 2 NOV".
  fecha_label   text not null check (char_length(fecha_label) between 1 and 20),
  titulo        text not null check (char_length(titulo) between 1 and 60),
  detalle       text not null default '' check (char_length(detalle) <= 140),
  -- Degradado de claro a oscuro y color de la insignia, en #RRGGBB.
  color_inicio  text not null check (color_inicio ~ '^#[0-9A-Fa-f]{6}$'),
  color_fin     text not null check (color_fin    ~ '^#[0-9A-Fa-f]{6}$'),
  acento        text not null check (acento       ~ '^#[0-9A-Fa-f]{6}$'),
  -- Arte: 'asset:<nombre>' es una imagen que ya viene dentro de la app (y de
  -- la web); 'https://...' es una subida al bucket app-promos. Nulo = sin arte.
  cenefa        text check (cenefa is null or cenefa ~ '^(asset:[a-z0-9_]+|https://.+)$'),
  figura        text check (figura is null or figura ~ '^(asset:[a-z0-9_]+|https://.+)$'),
  altura_figura integer not null default 164 check (altura_figura between 80 and 220),
  -- De menor a mayor: la primera es la que ve el cliente al abrir.
  orden         integer not null default 0,
  activo        boolean not null default true,
  -- Vigencia opcional: fuera de estas fechas la app no la muestra.
  desde         date,
  hasta         date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (desde is null or hasta is null or desde <= hasta)
);

comment on table public.app_home_promos is
  'Tarjetas de promocion del inicio de la app cliente. Las edita el admin del sistema desde el panel.';

create index if not exists app_home_promos_orden on public.app_home_promos (orden, created_at);

drop trigger if exists trg_app_home_promos_updated_at on public.app_home_promos;
create trigger trg_app_home_promos_updated_at
  before update on public.app_home_promos
  for each row execute function public.set_updated_at();

alter table public.app_home_promos enable row level security;

-- Las activas las ve cualquiera (el inicio de la app las pide). Las apagadas y
-- las vencidas solo las ve el admin, que necesita editarlas.
drop policy if exists app_home_promos_select on public.app_home_promos;
create policy app_home_promos_select on public.app_home_promos
  for select
  using (activo or (select private.is_admin()));

-- Escribir: solo el admin del sistema.
drop policy if exists app_home_promos_insert on public.app_home_promos;
create policy app_home_promos_insert on public.app_home_promos
  for insert with check ((select private.is_admin()));

drop policy if exists app_home_promos_update on public.app_home_promos;
create policy app_home_promos_update on public.app_home_promos
  for update using ((select private.is_admin())) with check ((select private.is_admin()));

drop policy if exists app_home_promos_delete on public.app_home_promos;
create policy app_home_promos_delete on public.app_home_promos
  for delete using ((select private.is_admin()));

-- Arte subido desde el panel. Publico para leer (la app lo muestra sin sesion
-- de storage); escribir solo el admin.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('app-promos', 'app-promos', true, 2097152, array['image/png', 'image/webp', 'image/jpeg'])
on conflict (id) do nothing;

drop policy if exists app_promos_storage_insert on storage.objects;
create policy app_promos_storage_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'app-promos' and (select private.is_admin()));

drop policy if exists app_promos_storage_update on storage.objects;
create policy app_promos_storage_update on storage.objects
  for update to authenticated
  using (bucket_id = 'app-promos' and (select private.is_admin()));

drop policy if exists app_promos_storage_delete on storage.objects;
create policy app_promos_storage_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'app-promos' and (select private.is_admin()));

-- Las tres tarjetas que la app trae hoy, para que el cambio no la deje vacia.
insert into public.app_home_promos
  (fecha_label, titulo, detalle, color_inicio, color_fin, acento, cenefa, figura, altura_figura, orden)
select * from (values
  ('31 OCT', 'Noche de brujas', 'Dulces, pizzas y antojos para celebrar en casa.',
   '#7B2FF7', '#3B0A63', '#FF9D2E', 'asset:halloween_goteo', 'asset:halloween_hero', 172, 1),
  ('31 OCT', 'Día de la Comida Criolla', 'Lomo, ají de gallina y anticuchos de la ciudad.',
   '#9E1B22', '#4A0510', '#FFC24B', 'asset:criollo_ondas', 'asset:criollo_hero', 156, 2),
  ('1 Y 2 NOV', 'Todos los Santos', 'Tanta wawas, lechón y pan de temporada.',
   '#6A2470', '#2A0E33', '#FFB13D', 'asset:santos_guirnalda', 'asset:santos_hero', 164, 3)
) as v(fecha_label, titulo, detalle, color_inicio, color_fin, acento, cenefa, figura, altura_figura, orden)
where not exists (select 1 from public.app_home_promos);
