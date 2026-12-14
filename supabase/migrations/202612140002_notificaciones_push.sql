-- Notificaciones push (Firebase) para cliente y repartidor.
--
-- Flujo: un trigger (o el cron) deja el aviso en `push_outbox` y despierta a la
-- funcion `push` de Supabase, que es la unica que conoce las claves de Firebase.
-- Nada de esto puede frenar un pedido: cada trigger atrapa sus propios errores.

create table if not exists public.device_tokens (
  token      text primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  app        text not null check (app in ('client', 'driver')),
  platform   text not null default 'android',
  updated_at timestamptz not null default now()
);
create index if not exists device_tokens_user_idx on public.device_tokens (user_id, app);

create table if not exists public.push_outbox (
  id         bigint generated always as identity primary key,
  order_id   uuid not null references public.orders(id) on delete cascade,
  user_id    uuid not null,
  app        text not null,
  kind       text not null,
  ref        text not null default '',
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  unique (order_id, user_id, kind, ref)
);
create index if not exists push_outbox_pendientes_idx on public.push_outbox (id) where claimed_at is null;

-- Sin politicas a proposito: solo se entra por las funciones de abajo.
alter table public.device_tokens enable row level security;
alter table public.push_outbox  enable row level security;
revoke all on public.device_tokens, public.push_outbox from anon, authenticated;

create or replace function public.register_device_token(p_token text, p_app text, p_platform text default 'android')
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Sesion requerida.';
  end if;
  -- El mismo telefono puede cambiar de cuenta: el token se queda con la ultima.
  insert into public.device_tokens (token, user_id, app, platform)
  values (p_token, auth.uid(), p_app, p_platform)
  on conflict (token) do update
    set user_id = excluded.user_id, app = excluded.app,
        platform = excluded.platform, updated_at = now();
end $$;

create or replace function public.remove_device_token(p_token text)
returns void language sql security definer set search_path = public as $$
  delete from public.device_tokens where token = p_token and user_id = auth.uid();
$$;

create or replace function public.push_kick()
returns void language plpgsql security definer set search_path = public as $$
begin
  -- pg_net envia despues del commit, asi que la funcion ya ve la fila encolada.
  perform net.http_post(
    url     := 'https://aygacqxznkwbgpenpjtl.supabase.co/functions/v1/push',
    body    := '{}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
end $$;

create or replace function public.push_enqueue(
  p_order uuid, p_user uuid, p_app text, p_kind text, p_ref text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or not exists (
    select 1 from public.device_tokens where user_id = p_user and app = p_app
  ) then
    return;
  end if;
  insert into public.push_outbox (order_id, user_id, app, kind, ref)
  values (p_order, p_user, p_app, p_kind, coalesce(p_ref, ''))
  on conflict do nothing;
  if found then
    perform public.push_kick();
  end if;
end $$;

-- La funcion `push` toma lo pendiente. Lo viejo ya no se manda.
create or replace function public.push_claim()
returns table (id bigint, order_id uuid, user_id uuid, app text, kind text, order_code bigint)
language sql security definer set search_path = public as $$
  with tomados as (
    update public.push_outbox o set claimed_at = now()
     where o.claimed_at is null and o.created_at > now() - interval '10 minutes'
    returning o.id, o.order_id, o.user_id, o.app, o.kind
  )
  select t.id, t.order_id, t.user_id, t.app, t.kind, p.order_code
    from tomados t join public.orders p on p.id = t.order_id
   order by t.id;
$$;

-- Cambios de estado.
create or replace function public.push_on_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v public.orders%rowtype;
  v_estado text := new.to_status::text;
begin
  select * into v from public.orders where id = new.order_id;

  if v_estado in ('confirmed', 'preparing', 'ready_for_pickup', 'assigned',
                  'driver_accepted', 'picked_up', 'on_the_way', 'delivered') then
    perform public.push_enqueue(v.id, v.customer_id, 'client', v_estado);
  elsif v_estado = 'cancelled' then
    -- Si lo cancelo el propio cliente, no hay nada que avisarle.
    if new.actor_user_id is distinct from v.customer_id then
      perform public.push_enqueue(v.id, v.customer_id, 'client',
        case when new.from_status::text = 'pending_payment' then 'sin_pago' else 'cancelled' end);
    end if;
    perform public.push_enqueue(v.id, v.current_driver_id, 'driver', 'cancelado');
  end if;
  return new;
exception when others then
  raise warning 'push_on_status: %', sqlerrm;
  return new;
end $$;

-- Llegada a la puerta y propina (no dejan fila en el historial).
create or replace function public.push_on_order()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.arrived_at is null and new.arrived_at is not null then
    perform public.push_enqueue(new.id, new.customer_id, 'client', 'llego');
  end if;
  if coalesce(new.tip_amount, 0) > coalesce(old.tip_amount, 0) then
    perform public.push_enqueue(new.id, new.current_driver_id, 'driver', 'propina', new.tip_amount::text);
  end if;
  return new;
exception when others then
  raise warning 'push_on_order: %', sqlerrm;
  return new;
end $$;

-- Oferta nueva para un repartidor.
create or replace function public.push_on_assignment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status::text = 'assigned' then
    perform public.push_enqueue(new.order_id, new.driver_id, 'driver', 'oferta', new.id::text);
  end if;
  return new;
exception when others then
  raise warning 'push_on_assignment: %', sqlerrm;
  return new;
end $$;

drop trigger if exists trg_push_status on public.order_status_history;
create trigger trg_push_status after insert on public.order_status_history
  for each row execute function public.push_on_status();

drop trigger if exists trg_push_order on public.orders;
create trigger trg_push_order after update of arrived_at, tip_amount on public.orders
  for each row execute function public.push_on_order();

drop trigger if exists trg_push_assignment on public.order_assignments;
create trigger trg_push_assignment after insert on public.order_assignments
  for each row execute function public.push_on_assignment();

-- Presencia del repartidor ---------------------------------------------------
-- 5 minutos sin señal en vez de 2.5.
insert into public.system_settings (key, value_json)
values ('dispatch_presence_timeout_seconds', to_jsonb(300))
on conflict (key) do update set value_json = excluded.value_json;

-- Distingue "se desconectó" de "perdió la señal": al segundo se le sigue
-- avisando y vuelve solo apenas reaparece.
alter table public.driver_current_state
  add column if not exists auto_offline boolean not null default false;

create or replace function public.mark_stale_drivers_offline()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_presence_timeout int := public._dispatch_param('dispatch_presence_timeout_seconds', 300);
  v_count int;
begin
  update public.driver_current_state
     set is_online = false,
         status = 'offline'::public.driver_state,
         auto_offline = true,
         updated_at = now()
   where is_online
     and status <> 'busy'
     and (last_seen_at is null
          or last_seen_at < now() - make_interval(secs => v_presence_timeout));
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.driver_set_online(
  p_online boolean, p_lat numeric default null, p_lng numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  insert into public.driver_current_state (driver_id, status, is_online, last_lat, last_lng, last_seen_at, updated_at)
  values (
    v_uid,
    case when p_online then 'available'::public.driver_state else 'offline'::public.driver_state end,
    p_online, p_lat, p_lng, now(), now()
  )
  on conflict (driver_id) do update
    set is_online = excluded.is_online,
        status = case
                   when not p_online then 'offline'::public.driver_state
                   when public.driver_current_state.current_order_id is not null then 'busy'::public.driver_state
                   else 'available'::public.driver_state
                 end,
        auto_offline = false, -- lo decidió el repartidor
        last_lat = coalesce(excluded.last_lat, public.driver_current_state.last_lat),
        last_lng = coalesce(excluded.last_lng, public.driver_current_state.last_lng),
        last_seen_at = now(),
        updated_at = now();
end $$;

create or replace function public.driver_ping_location(
  p_lat numeric, p_lng numeric, p_order_id uuid default null, p_accuracy numeric default null,
  p_speed numeric default null, p_heading numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  insert into public.driver_locations (driver_id, order_id, lat, lng, accuracy_m, speed_kmh, heading, recorded_at)
  values (v_uid, p_order_id, p_lat, p_lng, p_accuracy, p_speed, p_heading, now());

  update public.driver_current_state
     set last_lat = p_lat, last_lng = p_lng, last_seen_at = now(), updated_at = now(),
         is_online = is_online or auto_offline,
         status = case
                    when not auto_offline then status
                    when current_order_id is not null then 'busy'::public.driver_state
                    else 'available'::public.driver_state
                  end,
         auto_offline = false
   where driver_id = v_uid;
end $$;

-- Al reabrir la app: reconecta solo si la desconexión fue por falta de señal
-- y reciente. Devuelve si cambió algo.
create or replace function public.driver_resume_presence()
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.driver_current_state
     set is_online = true,
         status = case when current_order_id is not null then 'busy'::public.driver_state
                       else 'available'::public.driver_state end,
         auto_offline = false, last_seen_at = now(), updated_at = now()
   where driver_id = auth.uid() and auto_offline and last_seen_at > now() - interval '2 hours';
  return found;
end $$;
revoke all on function public.driver_resume_presence() from public, anon;
grant execute on function public.driver_resume_presence() to authenticated;

-- Lo que depende del reloj: "esta por llegar" y "quedan 2 minutos".
create or replace function public.push_periodic()
returns void language plpgsql security definer set search_path = public as $$
declare
  v record;
  v_eta jsonb;
begin
  -- order_eta solo responde al cliente o al backend; aqui somos el backend.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

  for v in
    select id, customer_id, arrived_at from public.orders
     where status::text in ('picked_up', 'on_the_way') and updated_at > now() - interval '12 hours'
  loop
    begin
      if v.arrived_at is null then
        if exists (select 1 from public.push_outbox where order_id = v.id and kind = 'cerca') then
          continue;
        end if;
        v_eta := public.order_eta(v.id);
        if (v_eta->>'eta_min')::numeric <= 4 and not coalesce((v_eta->>'senal_vieja')::boolean, false) then
          perform public.push_enqueue(v.id, v.customer_id, 'client', 'cerca');
        end if;
      elsif now() >= v.arrived_at + interval '8 minutes' and now() < v.arrived_at + interval '10 minutes' then
        perform public.push_enqueue(v.id, v.customer_id, 'client', 'ultimosMinutos');
      end if;
    exception when others then
      raise warning 'push_periodic %: %', v.id, sqlerrm;
    end;
  end loop;

  -- Pedido sin repartidor: se avisa a quienes perdieron la señal hace poco
  -- (pueden ir manejando). Una vez por pedido y repartidor.
  for v in
    select o.id, s.driver_id
      from public.orders o
      join public.driver_current_state s on s.auto_offline and s.last_seen_at > now() - interval '2 hours'
      join public.drivers d on d.user_id = s.driver_id and d.is_verified
     where o.status::text = 'ready_for_pickup' and o.fulfillment_type::text = 'delivery'
       and not exists (select 1 from public.order_assignments a
                        where a.order_id = o.id and a.status::text in ('assigned', 'accepted'))
  loop
    perform public.push_enqueue(v.id, v.driver_id, 'driver', 'esperando');
  end loop;

  -- Reintento si la funcion no llego a despertar.
  if exists (select 1 from public.push_outbox
              where claimed_at is null and created_at > now() - interval '10 minutes') then
    perform public.push_kick();
  end if;
  delete from public.push_outbox where created_at < now() - interval '30 days';
end $$;

revoke all on function public.push_kick(), public.push_enqueue(uuid, uuid, text, text, text),
  public.push_claim(), public.push_periodic() from public, anon, authenticated;
grant execute on function public.push_claim() to service_role;
revoke all on function public.register_device_token(text, text, text),
  public.remove_device_token(text) from public, anon;
grant execute on function public.register_device_token(text, text, text),
  public.remove_device_token(text) to authenticated;

select cron.schedule('acme_push_periodic', '* * * * *', 'select public.push_periodic();');
