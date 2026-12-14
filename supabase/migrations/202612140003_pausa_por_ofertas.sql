-- La oferta dura 60 s y, tras 3 seguidas sin responder, se pausa al repartidor
-- (olvido desconectarse): asi no sigue frenando pedidos. Se reconecta el mismo.

insert into public.system_settings (key, value_json)
values ('dispatch_offer_timeout_seconds', to_jsonb(60)),
       ('dispatch_max_ignored_offers', to_jsonb(3))
on conflict (key) do update set value_json = excluded.value_json;

-- Desde cuando esta conectado por decision propia: el conteo arranca ahi.
alter table public.driver_current_state
  add column if not exists online_since timestamptz;
update public.driver_current_state set online_since = now() where online_since is null;

create or replace function public.driver_set_online(
  p_online boolean, p_lat numeric default null, p_lng numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  insert into public.driver_current_state
    (driver_id, status, is_online, last_lat, last_lng, last_seen_at, updated_at, online_since)
  values (
    v_uid,
    case when p_online then 'available'::public.driver_state else 'offline'::public.driver_state end,
    p_online, p_lat, p_lng, now(), now(), now()
  )
  on conflict (driver_id) do update
    set is_online = excluded.is_online,
        status = case
                   when not p_online then 'offline'::public.driver_state
                   when public.driver_current_state.current_order_id is not null then 'busy'::public.driver_state
                   else 'available'::public.driver_state
                 end,
        auto_offline = false, -- lo decidio el repartidor
        online_since = case when p_online then now() else public.driver_current_state.online_since end,
        last_lat = coalesce(excluded.last_lat, public.driver_current_state.last_lat),
        last_lng = coalesce(excluded.last_lng, public.driver_current_state.last_lng),
        last_seen_at = now(),
        updated_at = now();
end $$;

create or replace function public.expire_stale_offers()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_timeout int := public._dispatch_param('dispatch_offer_timeout_seconds', 60)::int;
  v_max int := public._dispatch_param('dispatch_max_ignored_offers', 3)::int;
  r record;
  v_count int := 0;
  v_ignoradas int;
begin
  for r in
    select id, order_id, driver_id from public.order_assignments
    where status = 'assigned'
      and assigned_at < now() - make_interval(secs => v_timeout)
  loop
    update public.order_assignments
       set status = 'cancelled', reason = 'Tiempo de oferta agotado'
     where id = r.id;

    -- Ultimas ofertas desde que se conecto. Aceptar o rechazar corta la racha.
    select count(*) filter (where t.status::text = 'cancelled'
                              and t.reason = 'Tiempo de oferta agotado')
      into v_ignoradas
      from (select a.status, a.reason
              from public.order_assignments a
              join public.driver_current_state s on s.driver_id = a.driver_id
             where a.driver_id = r.driver_id
               and a.assigned_at >= coalesce(s.online_since, '-infinity')
             order by a.assigned_at desc
             limit v_max) t;

    if v_max > 0 and v_ignoradas >= v_max then
      update public.driver_current_state
         set is_online = false, status = 'offline'::public.driver_state,
             auto_offline = false, updated_at = now()
       where driver_id = r.driver_id and is_online and status <> 'busy';
      if found then
        begin
          perform public.push_enqueue(r.order_id, r.driver_id, 'driver', 'pausado', r.id::text);
        exception when others then
          raise warning 'aviso de pausa: %', sqlerrm;
        end;
      end if;
    end if;

    update public.orders set status = 'ready_for_pickup', updated_at = now()
     where id = r.order_id and status = 'assigned';

    perform public.dispatch_order(r.order_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
