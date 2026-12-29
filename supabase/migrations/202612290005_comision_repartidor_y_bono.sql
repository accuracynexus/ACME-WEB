-- El repartidor gana por comision: 65% del envio, mas el bono si esta activo.
-- La tarifa de servicio y los productos no cuentan. La propina sigue siendo
-- integra. El bono lo paga ACME (al cliente no se le cobra mas).
--
-- Se fija cuando el repartidor toma el pedido: apagar el bono despues no le
-- quita lo que ya se le prometio.
--
-- Rollback: drop trigger orders_driver_pay on public.orders; drop function
-- public.set_driver_bonus(boolean, text), public.get_driver_pay(),
-- public.orders_driver_pay(); las columnas pueden quedarse.

begin;

alter table public.orders add column if not exists driver_commission numeric(10,2);
alter table public.orders add column if not exists driver_bonus numeric(10,2) not null default 0;

-- Lo entregado antes de este cambio fue con sueldo: sin comision.
update public.orders set driver_commission = 0
 where driver_commission is null and status::text = 'delivered';

insert into public.system_settings (key, value_json)
values ('driver_commission_rate', to_jsonb(0.65)),
       ('driver_bonus', jsonb_build_object('active', false, 'amount', 3, 'reason', ''))
on conflict (key) do nothing;

create or replace function public.get_driver_pay()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'commission_rate', coalesce((select (value_json #>> '{}')::numeric from public.system_settings where key = 'driver_commission_rate'), 0.65),
    'bonus', coalesce((select value_json from public.system_settings where key = 'driver_bonus'),
                      jsonb_build_object('active', false, 'amount', 3, 'reason', ''))
  );
$$;
revoke all on function public.get_driver_pay() from public, anon;
grant execute on function public.get_driver_pay() to authenticated;

create or replace function public.set_driver_bonus(p_active boolean, p_reason text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.is_portal_admin() then
    raise exception 'Solo el administrador general puede cambiar el bono.' using errcode = 'insufficient_privilege';
  end if;
  insert into public.system_settings (key, value_json)
  values ('driver_bonus', jsonb_build_object(
    'active', p_active, 'amount', 3, 'reason', coalesce(trim(p_reason), ''),
    'changed_at', now(), 'changed_by', auth.uid()))
  on conflict (key) do update set value_json = excluded.value_json, updated_at = now();
  return public.get_driver_pay();
end $$;
revoke all on function public.set_driver_bonus(boolean, text) from public, anon;
grant execute on function public.set_driver_bonus(boolean, text) to authenticated;

create or replace function public.orders_driver_pay()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_pay jsonb;
begin
  if new.current_driver_id is null then
    new.driver_commission := null;
    new.driver_bonus := 0;
  elsif tg_op = 'INSERT' or old.current_driver_id is distinct from new.current_driver_id then
    v_pay := public.get_driver_pay();
    new.driver_commission := round(coalesce(new.delivery_fee, 0) * (v_pay ->> 'commission_rate')::numeric, 2);
    new.driver_bonus := case when (v_pay #>> '{bonus,active}')::boolean then (v_pay #>> '{bonus,amount}')::numeric else 0 end;
  end if;
  return new;
end $$;

drop trigger if exists orders_driver_pay on public.orders;
create trigger orders_driver_pay before insert or update of current_driver_id on public.orders
  for each row execute function public.orders_driver_pay();

commit;

notify pgrst, 'reload schema';
