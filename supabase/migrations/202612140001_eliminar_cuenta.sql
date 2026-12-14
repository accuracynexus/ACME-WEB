-- ACME - 14 de diciembre
-- El cliente puede eliminar su cuenta (requisito de Google Play y App Store).
--
-- No se borra la fila de auth.users: los pedidos cuelgan de ella y hay que
-- conservarlos por contabilidad. Se borran o anonimizan los datos personales y
-- la cuenta queda inutilizable. Si la persona vuelve a entrar con el mismo
-- correo o con Google, se crea una cuenta nueva desde cero.
--
-- Se conserva: montos y productos de los pedidos, y el Libro de
-- Reclamaciones (la ley obliga a guardarlo).

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_marca text;
  v_direcciones uuid[];
begin
  if v_uid is null then
    raise exception 'No autenticado';
  end if;

  -- Cuentas del negocio: se dan de baja a mano, borrarlas solas dejaria
  -- locales o repartos sin responsable.
  if (select private.is_admin())
     or exists (select 1 from public.drivers where user_id = v_uid)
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

  -- Pedidos que nunca se pagaron: se cancelan.
  update public.orders
     set status = 'cancelled', cancelled_at = now()
   where customer_id = v_uid
     and status::text not in ('delivered', 'cancelled', 'failed');

  -- Datos de entrega de pedidos pasados.
  update public.order_delivery_details d
     set recipient_name = 'Cuenta eliminada', recipient_phone = null,
         address_snapshot = '[eliminado]', reference_snapshot = null,
         lat = null, lng = null,
         pickup_contact_name = null, pickup_address = null, pickup_reference = null,
         pickup_lat = null, pickup_lng = null
    from public.orders o
   where o.id = d.order_id and o.customer_id = v_uid;

  -- Direcciones guardadas: las que usa algun pedido se anonimizan, el resto se borra.
  select coalesce(array_agg(address_id), '{}') into v_direcciones
    from public.customer_addresses where customer_id = v_uid;
  delete from public.customer_addresses where customer_id = v_uid;
  delete from public.addresses a
   where a.id = any (v_direcciones)
     and not exists (select 1 from public.order_delivery_details d where d.address_id = a.id)
     and not exists (select 1 from public.merchant_branches b where b.address_id = a.id);
  update public.addresses
     set line1 = '[eliminado]', line2 = null, reference = null, lat = null, lng = null
   where id = any (v_direcciones)
     and not exists (select 1 from public.merchant_branches b where b.address_id = addresses.id);

  delete from public.cart_items where cart_id in (select id from public.carts where customer_id = v_uid);
  delete from public.carts where customer_id = v_uid;
  delete from public.customer_favorites where customer_id = v_uid;
  delete from public.customer_payment_methods where customer_id = v_uid;
  delete from public.notifications where user_id = v_uid;
  update public.analytics_events set user_id = null where user_id = v_uid;
  update public.order_ratings set comment = null where customer_id = v_uid;
  update public.messages set body = '[mensaje eliminado]', file_url = null where sender_user_id = v_uid;

  v_marca := 'eliminado+' || v_uid || '@acmepedidos.invalid';

  update public.profiles
     set full_name = 'Cuenta eliminada', email = v_marca, phone = null,
         avatar_url = null, birthday = null, dni = null, is_active = false,
         notifications_enabled = false, location_enabled = false
   where user_id = v_uid;

  -- La sesion y los accesos (correo, Google) dejan de existir.
  delete from auth.identities where user_id = v_uid;
  delete from auth.sessions where user_id = v_uid;
  update auth.users
     set email = v_marca, phone = null, encrypted_password = '',
         raw_user_meta_data = '{}'::jsonb, banned_until = '2999-12-31', updated_at = now()
   where id = v_uid;
end;
$$;

comment on function public.delete_my_account() is
  'El cliente elimina su propia cuenta: borra/anonimiza datos personales y bloquea el acceso.';

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
