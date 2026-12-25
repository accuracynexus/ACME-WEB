-- Recojos: avisa al cliente cuando el repartidor sale a recoger el paquete.
--
-- Requiere orders.heading_to_pickup_at (ACME-DRIVER, migracion 013). Solo agrega
-- ese caso a push_on_order; la llegada y la propina quedan igual. Publicar antes
-- la funcion `push` que conoce el aviso `va_a_recoger`. Idempotente.

begin;

create or replace function public.push_on_order()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.arrived_at is null and new.arrived_at is not null then
    perform public.push_enqueue(new.id, new.customer_id, 'client', 'llego');
  end if;
  if coalesce(new.tip_amount, 0) > coalesce(old.tip_amount, 0) then
    perform public.push_enqueue(new.id, new.current_driver_id, 'driver', 'propina', new.tip_amount::text);
  end if;
  -- Solo en recojos (sucursal "ACME Recojos"). El repartidor va en `ref`: si el
  -- pedido cambia de manos, la salida del nuevo tambien se avisa.
  if old.heading_to_pickup_at is null and new.heading_to_pickup_at is not null
     and new.branch_id = '00000000-ac3e-4ec0-0000-000000000002' then
    perform public.push_enqueue(new.id, new.customer_id, 'client', 'va_a_recoger',
      coalesce(new.current_driver_id::text, ''));
  end if;
  return new;
exception when others then
  raise warning 'push_on_order: %', sqlerrm;
  return new;
end $$;

drop trigger if exists trg_push_order on public.orders;
create trigger trg_push_order after update of arrived_at, tip_amount, heading_to_pickup_at on public.orders
  for each row execute function public.push_on_order();

commit;
