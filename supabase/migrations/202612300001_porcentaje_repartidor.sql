-- El administrador general cambia desde el panel el porcentaje del envio que
-- gana el repartidor (antes fijo en 65%). Lo lee orders_driver_pay al asignar,
-- asi que vale para los pedidos que se tomen desde el cambio.
--
-- Rollback: drop function public.set_driver_commission(numeric);

begin;

create or replace function public.set_driver_commission(p_rate numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.is_portal_admin() then
    raise exception 'Solo el administrador general puede cambiar el porcentaje.' using errcode = 'insufficient_privilege';
  end if;
  if p_rate is null or p_rate < 0 or p_rate > 1 then
    raise exception 'El porcentaje debe estar entre 0 y 100.';
  end if;
  insert into public.system_settings (key, value_json)
  values ('driver_commission_rate', to_jsonb(p_rate))
  on conflict (key) do update set value_json = excluded.value_json, updated_at = now();
  return public.get_driver_pay();
end $$;
revoke all on function public.set_driver_commission(numeric) from public, anon;
grant execute on function public.set_driver_commission(numeric) to authenticated;

commit;

notify pgrst, 'reload schema';
