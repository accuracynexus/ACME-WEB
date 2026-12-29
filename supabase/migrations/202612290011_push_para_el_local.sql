-- Avisos push al local (modo empresa de la app de clientes): pedido nuevo
-- pagado, pedido cancelado y mensaje nuevo.
--
-- El telefono del local ya se registra en `device_tokens` con app = 'client'
-- (es la misma app), asi que aqui solo se decide a quien avisar.
--
-- ORDEN: publicar PRIMERO la funcion `push`, que conoce los avisos
-- `pedido_local`, `cancelado_local` y `mensaje_local`, y despues ejecutar esto.
-- Al reves, los avisos se toman de la cola y se descartan. Idempotente.
--
-- Rollback: drop de los triggers trg_push_local (orders) y messages_push_local
-- (messages), y de las funciones push_on_local, messages_push_local y
-- push_usuarios_del_local.

begin;

-- A quien avisar de una sucursal: las mismas reglas con las que la app decide
-- quien la ve. Dueno y encargado, todas; el resto, solo las suyas; una cuenta de
-- acceso sin fila de personal, todas; una cuenta desactivada, ninguna.
create or replace function public.push_usuarios_del_local(p_merchant uuid, p_branch uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select s.user_id
    from public.merchant_staff s
   where s.merchant_id = p_merchant
     and coalesce(s.is_active, true)
     and not exists (
       select 1 from public.merchant_access_accounts a
        where a.user_id = s.user_id and not a.is_active)
     and (
       lower(coalesce(to_jsonb(s)->>'staff_role', to_jsonb(s)->>'role', '')) in ('owner', 'manager')
       or to_jsonb(s)->>'branch_id' = p_branch::text
       or exists (
         select 1 from public.merchant_staff_branches b
          where b.merchant_staff_id = s.id and b.branch_id = p_branch)
     )
  union
  select a.user_id
    from public.merchant_access_accounts a
   where a.merchant_id = p_merchant
     and a.is_active
     and not exists (
       select 1 from public.merchant_staff s
        where s.merchant_id = p_merchant and s.user_id = a.user_id)
$$;
revoke all on function public.push_usuarios_del_local(uuid, uuid) from public, anon, authenticated;

-- Pedido nuevo (queda `placed` y pagado, en cualquier orden) y cancelacion.
create or replace function public.push_on_local()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_kind text;
  v_usuario uuid;
  v_antes_estado text;
  v_antes_pago text;
begin
  if tg_op = 'UPDATE' then
    v_antes_estado := old.status::text;
    v_antes_pago := old.payment_status::text;
  end if;

  if new.status::text = 'placed' and new.payment_status::text = 'paid'
     and (v_antes_estado is distinct from 'placed' or v_antes_pago is distinct from 'paid') then
    v_kind := 'pedido_local';
  -- Un pedido sin pagar nunca llego al local: su cancelacion no le importa.
  elsif new.status::text = 'cancelled' and v_antes_estado is distinct from 'cancelled'
        and v_antes_pago = 'paid' then
    v_kind := 'cancelado_local';
  else
    return new;
  end if;

  for v_usuario in
    select public.push_usuarios_del_local(new.merchant_id, new.branch_id)
  loop
    -- Quien lo cancelo ya lo sabe.
    if v_kind = 'cancelado_local' and v_usuario is not distinct from auth.uid() then
      continue;
    end if;
    perform public.push_enqueue(new.id, v_usuario, 'client', v_kind);
  end loop;
  return new;
exception when others then
  raise warning 'push_on_local: %', sqlerrm;
  return new;
end $$;

drop trigger if exists trg_push_local on public.orders;
create trigger trg_push_local after insert or update of status, payment_status on public.orders
  for each row execute function public.push_on_local();

-- Mensajes al local (chat con el cliente o con el repartidor). El trigger
-- `messages_push` sigue avisando a cliente y repartidor sin cambios.
create or replace function public.messages_push_local()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  for r in
    select c.order_id, p.user_id
      from public.conversations c
      join public.orders o on o.id = c.order_id
      join public.conversation_participants p on p.conversation_id = c.id
     where c.id = new.conversation_id and p.left_at is null
       and p.participant_role::text = 'merchant' and p.user_id <> new.sender_user_id
       and p.user_id in (select public.push_usuarios_del_local(o.merchant_id, o.branch_id))
       -- Si escribe alguien del propio local, sus companeros no reciben aviso.
       and new.sender_user_id not in (
         select public.push_usuarios_del_local(o.merchant_id, o.branch_id))
  loop
    perform public.push_enqueue(r.order_id, r.user_id, 'client', 'mensaje_local', new.id::text);
  end loop;
  return new;
exception when others then
  raise warning 'messages_push_local: %', sqlerrm;
  return new;
end $$;

drop trigger if exists messages_push_local on public.messages;
create trigger messages_push_local after insert on public.messages
  for each row execute function public.messages_push_local();

commit;
