-- El bono de lluvia lo paga el cliente: el repartidor lo recibe solo en los
-- pedidos a los que se les cobro el recargo (queda en pricing_breakdown).
-- Asi no importa si el bono se apaga o enciende entre el pago y la asignacion.
--
-- Ejecutar DESPUES de publicar el servidor de pagos: antes ningun pedido trae
-- el recargo y el bono quedaria en 0.
-- Rollback: volver a ejecutar la funcion de 202612290005.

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
    new.driver_bonus := case
      when exists (
        select 1 from jsonb_array_elements(coalesce(new.pricing_breakdown -> 'concepts', '[]'::jsonb)) c
        where c ->> 'key' = 'weather' and (c ->> 'amount')::numeric > 0
      ) then (v_pay #>> '{bonus,amount}')::numeric
      else 0 end;
  end if;
  return new;
end $$;
