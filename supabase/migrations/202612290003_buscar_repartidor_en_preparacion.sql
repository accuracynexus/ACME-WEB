-- El repartidor se busca desde "en preparacion", no desde "listo".
--
-- El estado del pedido sigue siendo el mismo enum (las apps no cambian). Que el
-- local ya termino se guarda aparte, en orders.ready_at. Mientras ready_at este
-- vacio y haya prep_minutes, el local sigue cocinando aunque ya haya repartidor.
--
-- Rollback:
--   drop trigger orders_prep_ready_marks on public.orders;
--   drop trigger orders_dispatch_on_preparing on public.orders;
--   y volver a crear merchant_mark_order_ready (202609290002) y
--   auto_dispatch_ready_orders (ACME-DRIVER 002_dispatch).

begin;

alter table public.orders add column if not exists ready_at timestamptz;
alter table public.orders add column if not exists prep_minutes integer
  check (prep_minutes is null or prep_minutes between 1 and 240);

-- Lo que ya salio de cocina antes de este cambio cuenta como listo.
update public.orders set ready_at = coalesce(updated_at, now())
 where ready_at is null
   and status::text in ('ready_for_pickup', 'assigned', 'driver_accepted', 'picked_up', 'on_the_way');

create or replace function public.orders_prep_ready_marks()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status and new.status::text = 'ready_for_pickup' then
    -- Una oferta vencida o rechazada devuelve el pedido a "listo"; si el local
    -- todavia cocina, vuelve a "en preparacion".
    if old.status::text = 'assigned' and old.ready_at is null and old.prep_minutes is not null then
      new.status := 'preparing';
    else
      new.ready_at := coalesce(new.ready_at, now());
    end if;
  end if;
  return new;
end $$;

drop trigger if exists orders_prep_ready_marks on public.orders;
create trigger orders_prep_ready_marks before update on public.orders
  for each row execute function public.orders_prep_ready_marks();

create or replace function public.orders_dispatch_on_preparing()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.dispatch_order(new.id);
  exception when others then
    -- Buscar repartidor nunca debe impedir que el local acepte; reintenta el cron.
    raise warning 'despacho al preparar: %', sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists orders_dispatch_on_preparing on public.orders;
create trigger orders_dispatch_on_preparing after update of status on public.orders
  for each row
  when (new.status::text = 'preparing'
        and old.status::text in ('placed', 'pending', 'confirmed')
        and new.fulfillment_type::text = 'delivery'
        and new.prep_minutes is not null)
  execute function public.orders_dispatch_on_preparing();

-- El reintento periodico tambien mira los que se estan preparando.
create or replace function public.auto_dispatch_ready_orders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_count int := 0;
begin
  for r in
    select o.id from public.orders o
    where (o.status = 'ready_for_pickup'
           or (o.status = 'preparing' and o.prep_minutes is not null and o.ready_at is null))
      and o.fulfillment_type = 'delivery'
      and not exists (
        select 1 from public.order_assignments oa
        where oa.order_id = o.id and oa.status in ('assigned', 'accepted')
      )
    order by o.placed_at asc nulls last
    limit 50
  loop
    perform public.dispatch_order(r.id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- "Listo" con repartidor ya en camino: solo se marca, el estado no retrocede.
create or replace function public.merchant_mark_order_ready(p_order_id uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders%rowtype;
begin
  if not public.can_manage_order(p_order_id) then
    raise exception 'No tienes permiso para operar este pedido.' using errcode = 'insufficient_privilege';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;

  if v_order.status::text = 'ready_for_pickup' then
    return;
  end if;

  if v_order.status::text in ('assigned', 'driver_accepted') then
    if v_order.ready_at is not null then
      return;
    end if;
    update public.orders set ready_at = now(), updated_at = now() where id = p_order_id;
  elsif v_order.status::text = any (array['pending_payment', 'placed', 'pending', 'confirmed', 'accepted', 'preparing']) then
    update public.orders set status = 'ready_for_pickup', ready_at = now(), updated_at = now() where id = p_order_id;
  else
    raise exception 'El pedido ya esta en manos del repartidor o cerrado; no se puede marcar listo.'
      using errcode = 'check_violation';
  end if;

  insert into public.order_status_history (order_id, from_status, to_status, actor_user_id, actor_type, note, created_at)
  values (p_order_id, v_order.status, 'ready_for_pickup', auth.uid(), 'merchant_staff', nullif(trim(p_note), ''), now());
end $$;

commit;

notify pgrst, 'reload schema';
