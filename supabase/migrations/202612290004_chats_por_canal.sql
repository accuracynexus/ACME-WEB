-- Mensajeria separada por canal.
--
-- Antes habia UNA conversacion por pedido con cliente, local y repartidor
-- mezclados. Ahora, por pedido:
--   customer_store   cliente    <-> local
--   driver_store     repartidor <-> local
--   customer_driver  cliente    <-> repartidor
-- Un recojo solo tiene customer_driver.
--
-- Las apps ya publicadas siguen escribiendo: si no mandan canal, la base lo pone.
--
-- Rollback: drop de los triggers conversations_set_channel,
-- conversation_participants_channel_guard, orders_chat_driver y messages_push;
-- volver a correr ACME-CLIENT/sql/2026-10-10_chat_participantes.sql y
-- ACME-DRIVER 006_order_chat.sql; alter table conversations drop column channel.

begin;

alter table public.conversations add column if not exists channel text
  check (channel is null or channel in ('customer_store', 'driver_store', 'customer_driver'));

-- Conversaciones existentes: la que abrio el repartidor era con el cliente.
update public.conversations c
   set channel = case
         when o.branch_id = '00000000-ac3e-4ec0-0000-000000000002' then 'customer_driver'
         when c.created_by = o.customer_id then 'customer_store'
         else 'customer_driver'
       end
  from public.orders o
 where o.id = c.order_id and c.channel is null and c.conversation_type::text = 'order_chat';

create index if not exists conversations_order_channel on public.conversations (order_id, channel);
create unique index if not exists conversation_participants_unicos
  on public.conversation_participants (conversation_id, user_id);

create or replace function public.conversations_set_channel()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o public.orders%rowtype;
begin
  if new.order_id is null or new.conversation_type::text <> 'order_chat' then
    return new;
  end if;
  select * into o from public.orders where id = new.order_id;
  if o.branch_id = '00000000-ac3e-4ec0-0000-000000000002' then
    new.channel := 'customer_driver';
  elsif new.channel is null then
    new.channel := case when new.created_by = o.current_driver_id then 'customer_driver' else 'customer_store' end;
  end if;
  return new;
end $$;

drop trigger if exists conversations_set_channel on public.conversations;
create trigger conversations_set_channel before insert on public.conversations
  for each row execute function public.conversations_set_channel();

-- Nadie entra a un canal que no es suyo, lo intente quien lo intente.
create or replace function public.conversation_participants_channel_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_channel text;
begin
  select channel into v_channel from public.conversations where id = new.conversation_id;
  if (v_channel = 'customer_store' and new.participant_role::text = 'driver')
     or (v_channel = 'driver_store' and new.participant_role::text = 'customer')
     or (v_channel = 'customer_driver' and new.participant_role::text = 'merchant') then
    return null;
  end if;
  return new;
end $$;

drop trigger if exists conversation_participants_channel_guard on public.conversation_participants;
create trigger conversation_participants_channel_guard before insert on public.conversation_participants
  for each row execute function public.conversation_participants_channel_guard();

-- Inscribe a las dos partes del canal (el guard descarta las que sobran).
create or replace function public.enroll_order_conversation(p_conversation_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  c public.conversations%rowtype;
  o public.orders%rowtype;
begin
  select * into c from public.conversations where id = p_conversation_id;
  select * into o from public.orders where id = c.order_id;
  if o.id is null then
    return;
  end if;

  insert into public.conversation_participants (conversation_id, user_id, participant_role)
  select c.id, o.customer_id, 'customer' where o.customer_id is not null
  on conflict do nothing;

  insert into public.conversation_participants (conversation_id, user_id, participant_role)
  select c.id, s.user_id, 'merchant'
    from (select user_id from public.merchant_staff where merchant_id = o.merchant_id and coalesce(is_active, true)
          union
          select user_id from public.merchant_access_accounts where merchant_id = o.merchant_id and is_active) s
   where s.user_id is not null
  on conflict do nothing;

  insert into public.conversation_participants (conversation_id, user_id, participant_role)
  select c.id, o.current_driver_id, 'driver' where o.current_driver_id is not null
  on conflict do nothing;
end $$;
revoke all on function public.enroll_order_conversation(uuid) from public, anon, authenticated;

create or replace function public.autoenroll_conversation_participants()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.order_id is not null then
    perform public.enroll_order_conversation(new.id);
  end if;
  return new;
end $$;

drop trigger if exists conversation_participants_autoenroll on public.conversations;
create trigger conversation_participants_autoenroll after insert on public.conversations
  for each row execute function public.autoenroll_conversation_participants();

-- El repartidor entra cuando acepta (no cuando solo se le ofrece); el anterior sale.
drop trigger if exists conversation_driver_autoenroll on public.order_assignments;

create or replace function public.orders_chat_driver()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    update public.conversation_participants p set left_at = now()
      from public.conversations c
     where c.id = p.conversation_id and c.order_id = new.id and p.participant_role::text = 'driver'
       and p.user_id is distinct from new.current_driver_id and p.left_at is null;

    if new.current_driver_id is not null then
      update public.conversation_participants p set left_at = null
        from public.conversations c
       where c.id = p.conversation_id and c.order_id = new.id and p.user_id = new.current_driver_id;

      insert into public.conversation_participants (conversation_id, user_id, participant_role)
      select c.id, new.current_driver_id, 'driver' from public.conversations c where c.order_id = new.id
      on conflict do nothing;
    end if;
  exception when others then
    raise warning 'orders_chat_driver: %', sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists orders_chat_driver on public.orders;
create trigger orders_chat_driver after update of current_driver_id on public.orders
  for each row when (old.current_driver_id is distinct from new.current_driver_id)
  execute function public.orders_chat_driver();

-- Quien quedo en un canal ajeno deja de verlo.
update public.conversation_participants p set left_at = now()
  from public.conversations c
 where c.id = p.conversation_id and p.left_at is null
   and ((c.channel = 'customer_store' and p.participant_role::text = 'driver')
     or (c.channel = 'driver_store' and p.participant_role::text = 'customer')
     or (c.channel = 'customer_driver' and p.participant_role::text = 'merchant'));

-- Abrir (o crear) el chat de un canal. Lo usan el panel y las dos apps.
drop function if exists public.get_or_create_order_conversation(uuid);
create or replace function public.get_or_create_order_conversation(p_order_id uuid, p_channel text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  o public.orders%rowtype;
  v_channel text := p_channel;
  v_id uuid;
  v_role text;
  v_errand boolean;
begin
  if v_uid is null then
    raise exception 'No autenticado';
  end if;
  select * into o from public.orders where id = p_order_id;
  if o.id is null then
    raise exception 'El pedido no existe';
  end if;
  v_errand := o.branch_id = '00000000-ac3e-4ec0-0000-000000000002';

  if v_channel is null then
    v_channel := case when v_errand or v_uid = o.current_driver_id then 'customer_driver' else 'customer_store' end;
  end if;
  if v_errand and v_channel <> 'customer_driver' then
    raise exception 'Un recojo solo tiene chat entre cliente y repartidor';
  end if;

  if v_uid = o.customer_id and v_channel in ('customer_store', 'customer_driver') then
    v_role := 'customer';
  elsif v_uid = o.current_driver_id and v_channel in ('driver_store', 'customer_driver') then
    v_role := 'driver';
  elsif v_channel in ('customer_store', 'driver_store') and public.is_merchant_member(o.merchant_id) then
    v_role := 'merchant';
  else
    raise exception 'No autorizado para este chat' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_order_id::text || v_channel));
  select id into v_id from public.conversations
   where order_id = p_order_id and channel = v_channel and conversation_type::text = 'order_chat'
   order by created_at limit 1;

  if v_id is null then
    insert into public.conversations (order_id, conversation_type, channel, status, created_by)
    values (p_order_id, 'order_chat', v_channel, 'open', v_uid)
    returning id into v_id;
  else
    perform public.enroll_order_conversation(v_id);
  end if;

  insert into public.conversation_participants (conversation_id, user_id, participant_role)
  select v_id, v_uid, v_role
   where not exists (select 1 from public.conversation_participants where conversation_id = v_id and user_id = v_uid);

  return v_id;
end $$;
revoke all on function public.get_or_create_order_conversation(uuid, text) from public, anon;
grant execute on function public.get_or_create_order_conversation(uuid, text) to authenticated;

-- Push al celular del cliente y del repartidor cuando les escriben.
create or replace function public.messages_push()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  for r in
    select c.order_id, p.user_id, case when p.participant_role::text = 'driver' then 'driver' else 'client' end as app
      from public.conversations c
      join public.conversation_participants p on p.conversation_id = c.id
     where c.id = new.conversation_id and c.order_id is not null and p.left_at is null
       and p.participant_role::text in ('customer', 'driver') and p.user_id <> new.sender_user_id
  loop
    perform public.push_enqueue(r.order_id, r.user_id, r.app, 'mensaje', new.id::text);
  end loop;
  return new;
exception when others then
  raise warning 'messages_push: %', sqlerrm;
  return new;
end $$;

drop trigger if exists messages_push on public.messages;
create trigger messages_push after insert on public.messages
  for each row execute function public.messages_push();

commit;

notify pgrst, 'reload schema';
