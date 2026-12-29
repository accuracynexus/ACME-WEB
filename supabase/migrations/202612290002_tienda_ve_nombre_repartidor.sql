-- La tienda ve el primer nombre del repartidor de SUS pedidos.
--
-- Sin esto la bandeja no puede leer el perfil del repartidor (RLS: cada uno ve
-- solo el suyo). No abre la tabla: devuelve solo el nombre, y solo al personal
-- del comercio dueno del pedido (is_merchant_member).
--
-- Aditiva. Rollback: drop function public.merchant_order_drivers(uuid[]);

create or replace function public.merchant_order_drivers(p_order_ids uuid[])
returns table (order_id uuid, driver_name text)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, split_part(btrim(p.full_name), ' ', 1)
  from orders o
  join profiles p on p.user_id = o.current_driver_id
  where o.id = any(p_order_ids)
    and public.is_merchant_member(o.merchant_id);
$$;

revoke all on function public.merchant_order_drivers(uuid[]) from public, anon;
grant execute on function public.merchant_order_drivers(uuid[]) to authenticated;

notify pgrst, 'reload schema';
