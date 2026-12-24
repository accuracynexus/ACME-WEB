-- En un recojo, el origen es el punto que marco el cliente y no la sucursal
-- "Recojos" (la plaza). Afecta el reparto automatico, la lista de candidatos
-- del administrador y el tiempo estimado. Los pedidos normales no cambian.
--
-- Se modifican las funciones tal como estan hoy en la base, sin reescribirlas.
-- Todo va en una sola transaccion: si alguna no calza, no se cambia nada.
-- Se puede ejecutar mas de una vez.

begin;

create or replace function public.order_pickup_geom(p_order_id uuid)
returns geography
language sql
stable
security definer
set search_path = public, extensions
as $$
  select st_setsrid(st_makepoint(d.pickup_lng::float8, d.pickup_lat::float8), 4326)::geography
  from public.order_delivery_details d
  where d.order_id = p_order_id and d.pickup_lat is not null and d.pickup_lng is not null
  limit 1;
$$;

revoke all on function public.order_pickup_geom(uuid) from public, anon, authenticated;

do $migracion$
declare
  r record;
  v_def text;
  v_nueva text;
begin
  for r in
    select * from (values
      ('public.dispatch_order(uuid)',
       'select\s+b\.geom\s*,\s*o\.order_code',
       'select coalesce(public.order_pickup_geom(o.id), b.geom), o.order_code',
       'order_pickup_geom'),
      ('public.admin_list_drivers_for_order(uuid)',
       'select\s+b\.geom\s+into\s+v_branch_geom',
       'select coalesce(public.order_pickup_geom(o.id), b.geom) into v_branch_geom',
       'order_pickup_geom'),
      -- El paquete ya esta listo: en un recojo no hay tiempo de preparacion.
      ('public.order_eta(uuid)',
       '(where\s+b\.id\s*=\s*v_order\.branch_id\s*;)',
       E'\\1\n'
       || E'  select coalesce(max(d.pickup_lat), v_branch.lat) as lat,\n'
       || E'         coalesce(max(d.pickup_lng), v_branch.lng) as lng,\n'
       || E'         case when count(*) > 0 then 0 else v_branch.prep end as prep\n'
       || E'    into v_branch from public.order_delivery_details d\n'
       || E'   where d.order_id = p_order_id and d.pickup_lat is not null\n'
       || E'     and d.pickup_lng is not null; -- recojo_origen',
       'recojo_origen')
    ) as t(funcion, buscar, reemplazo, marca)
  loop
    v_def := pg_get_functiondef(r.funcion::regprocedure);
    continue when position(r.marca in v_def) > 0;

    v_nueva := regexp_replace(v_def, r.buscar, r.reemplazo, 'i');
    if v_nueva = v_def then
      raise exception 'No se encontro el punto a cambiar en %', r.funcion;
    end if;
    execute v_nueva;
  end loop;
end
$migracion$;

commit;
