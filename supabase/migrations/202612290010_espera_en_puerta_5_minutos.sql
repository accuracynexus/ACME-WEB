-- La espera del repartidor en la puerta baja de 10 a 5 minutos: el aviso
-- "quedan 2 minutos" sale a los 3 minutos de haber llegado.
--
-- Ejecutar junto con las apps nuevas (la cuenta atras la pintan ellas) y
-- publicando tambien la funcion `push`, que dice cuantos minutos espera.
-- Rollback: volver a ejecutar push_periodic de 202612140002.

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
      elsif now() >= v.arrived_at + interval '3 minutes' and now() < v.arrived_at + interval '5 minutes' then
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
