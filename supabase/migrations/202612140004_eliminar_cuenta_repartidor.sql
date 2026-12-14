-- Eliminar cuenta: el cliente al momento; el repartidor la SOLICITA.
--
-- El repartidor maneja dinero (cobranzas y liquidaciones), asi que su pedido de
-- baja solo oculta la cuenta. El administrador cuadra los pagos y despues
-- elimina los datos desde su ficha.

-- Borrado de datos personales, comun a los dos casos.
create or replace function private.anonimizar_cuenta(p_uid uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_marca text;
  v_direcciones uuid[];
begin
  -- Pedidos que nunca se pagaron: se cancelan.
  update public.orders
     set status = 'cancelled', cancelled_at = now()
   where customer_id = p_uid
     and status::text not in ('delivered', 'cancelled', 'failed');

  -- Datos de entrega de pedidos pasados.
  update public.order_delivery_details d
     set recipient_name = 'Cuenta eliminada', recipient_phone = null,
         address_snapshot = '[eliminado]', reference_snapshot = null,
         lat = null, lng = null,
         pickup_contact_name = null, pickup_address = null, pickup_reference = null,
         pickup_lat = null, pickup_lng = null
    from public.orders o
   where o.id = d.order_id and o.customer_id = p_uid;

  -- Direcciones guardadas: las que usa algun pedido se anonimizan, el resto se borra.
  select coalesce(array_agg(address_id), '{}') into v_direcciones
    from public.customer_addresses where customer_id = p_uid;
  delete from public.customer_addresses where customer_id = p_uid;
  delete from public.addresses a
   where a.id = any (v_direcciones)
     and not exists (select 1 from public.order_delivery_details d where d.address_id = a.id)
     and not exists (select 1 from public.merchant_branches b where b.address_id = a.id);
  update public.addresses
     set line1 = '[eliminado]', line2 = null, reference = null, lat = null, lng = null
   where id = any (v_direcciones)
     and not exists (select 1 from public.merchant_branches b where b.address_id = addresses.id);

  delete from public.cart_items where cart_id in (select id from public.carts where customer_id = p_uid);
  delete from public.carts where customer_id = p_uid;
  delete from public.customer_favorites where customer_id = p_uid;
  delete from public.customer_payment_methods where customer_id = p_uid;
  delete from public.notifications where user_id = p_uid;
  update public.analytics_events set user_id = null where user_id = p_uid;
  update public.order_ratings set comment = null where customer_id = p_uid;
  update public.messages set body = '[mensaje eliminado]', file_url = null where sender_user_id = p_uid;

  v_marca := 'eliminado+' || p_uid || '@acmepedidos.invalid';

  update public.profiles
     set full_name = 'Cuenta eliminada', email = v_marca, phone = null,
         avatar_url = null, birthday = null, dni = null, is_active = false,
         notifications_enabled = false, location_enabled = false
   where user_id = p_uid;

  -- La sesion y los accesos (correo, Google) dejan de existir.
  delete from auth.identities where user_id = p_uid;
  delete from auth.sessions where user_id = p_uid;
  update auth.users
     set email = v_marca, phone = null, encrypted_password = '',
         raw_user_meta_data = '{}'::jsonb, banned_until = '2999-12-31', updated_at = now()
   where id = p_uid;

  delete from public.device_tokens where user_id = p_uid;
  delete from public.push_outbox where user_id = p_uid;
end;
$$;

revoke all on function private.anonimizar_cuenta(uuid) from public, anon, authenticated;

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'No autenticado';
  end if;

  if exists (select 1 from public.drivers where user_id = v_uid) then
    raise exception 'Esta cuenta es de repartidor. Pide la baja desde la app ACME Driver.';
  end if;

  if (select private.is_admin())
     or exists (select 1 from public.merchant_staff where user_id = v_uid) then
    raise exception 'Esta cuenta es de trabajo. Escribe a soporte@acmepedidos.com para darla de baja.';
  end if;

  if exists (
    select 1 from public.orders
     where customer_id = v_uid
       and payment_status::text = 'paid'
       and status::text not in ('delivered', 'cancelled', 'failed')
  ) then
    raise exception 'Tienes un pedido en curso. Podras eliminar tu cuenta cuando termine.';
  end if;

  perform private.anonimizar_cuenta(v_uid);
end;
$$;

-- El repartidor pide la baja: no se borra nada, la cuenta deja de verse y de
-- operar.
create or replace function public.driver_request_deletion()
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := (select auth.uid());
  r record;
begin
  if v_uid is null then
    raise exception 'No autenticado';
  end if;
  if not exists (select 1 from public.drivers where user_id = v_uid) then
    raise exception 'Esta cuenta no es de repartidor.';
  end if;
  if (select private.is_admin())
     or exists (select 1 from public.merchant_staff where user_id = v_uid) then
    raise exception 'Esta cuenta es de trabajo. Escribe a soporte@acmepedidos.com para darla de baja.';
  end if;
  if exists (select 1 from public.orders
              where current_driver_id = v_uid
                and status::text in ('driver_accepted', 'picked_up', 'on_the_way')) then
    raise exception 'Tienes una entrega en curso. Podras pedir la baja cuando la termines.';
  end if;

  update public.drivers
     set status = 'baja_solicitada', is_verified = false, updated_at = now()
   where user_id = v_uid;
  update public.driver_current_state
     set is_online = false, status = 'offline'::public.driver_state,
         auto_offline = false, online_since = null, updated_at = now()
   where driver_id = v_uid;

  -- Ofertas sin responder: pasan a otro repartidor.
  for r in select id, order_id from public.order_assignments
            where driver_id = v_uid and status = 'assigned' loop
    update public.order_assignments
       set status = 'cancelled', reason = 'El repartidor pidio la baja'
     where id = r.id;
    update public.orders set status = 'ready_for_pickup', updated_at = now()
     where id = r.order_id and status = 'assigned';
    perform public.dispatch_order(r.order_id);
  end loop;

  update public.profiles set is_active = false where user_id = v_uid;
  delete from public.device_tokens where user_id = v_uid;

  -- Ya no puede entrar. Correo y datos quedan para el administrador.
  delete from auth.sessions where user_id = v_uid;
  update auth.users set banned_until = '2999-12-31', updated_at = now() where id = v_uid;
end;
$$;

revoke all on function public.driver_request_deletion() from public, anon;
grant execute on function public.driver_request_deletion() to authenticated;

-- El administrador, ya cuadrados los pagos, elimina los datos.
create or replace function public.admin_delete_driver(p_driver uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'Solo un administrador puede hacer esto.';
  end if;
  if not exists (select 1 from public.drivers where user_id = p_driver and status = 'baja_solicitada') then
    raise exception 'Este repartidor no ha pedido la baja.';
  end if;
  if exists (select 1 from public.driver_settlements
              where driver_id = p_driver and status::text in ('draft', 'generated') and net_payable > 0) then
    raise exception 'Tiene una liquidacion pendiente. Paguela o anulela antes.';
  end if;
  if exists (select 1 from public.orders
              where customer_id = p_driver and payment_status::text = 'paid'
                and status::text not in ('delivered', 'cancelled', 'failed')) then
    raise exception 'Tiene un pedido suyo en curso como cliente.';
  end if;

  delete from public.driver_locations where driver_id = p_driver;
  delete from public.driver_current_state where driver_id = p_driver;
  delete from public.driver_shifts where driver_id = p_driver;
  delete from public.driver_documents where driver_id = p_driver;
  delete from public.vehicles where driver_id = p_driver;
  update public.drivers
     set document_number = null, license_number = null, status = 'deleted', updated_at = now()
   where user_id = p_driver;

  perform private.anonimizar_cuenta(p_driver);
end;
$$;

revoke all on function public.admin_delete_driver(uuid) from public, anon;
grant execute on function public.admin_delete_driver(uuid) to authenticated;

-- Para que el administrador pueda borrar los archivos del repartidor.
drop policy if exists driver_docs_admin_delete on storage.objects;
create policy driver_docs_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'driver-documents' and (select private.is_admin()));
