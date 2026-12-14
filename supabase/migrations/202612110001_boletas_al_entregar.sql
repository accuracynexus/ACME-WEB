-- Boletas al final del flujo del pedido.
--
-- 1) boletas_config.momento: 'entrega' (por defecto) la boleta sale cuando el
--    pedido se entrega; 'pago' la saca al confirmarse el pago (como antes).
-- 2) Cuando un pedido pagado pasa a 'delivered', la base le avisa al backend de
--    pagos (acme-pagos-api) para que emita la boleta en ese momento. El backend
--    vuelve a revisar todo (pagado, entregado, cobros de ACME) y solo emite una
--    vez; si el aviso se pierde, el cron diario la saca igual.
--    El aviso va por pg_net (asincrono): nunca frena ni rompe la entrega.

alter table if exists public.boletas_config
  add column if not exists momento text not null default 'entrega';

do $$
begin
  if to_regclass('public.boletas_config') is not null and not exists (
    select 1 from pg_constraint where conname = 'boletas_config_momento_check'
  ) then
    alter table public.boletas_config
      add constraint boletas_config_momento_check check (momento in ('entrega', 'pago'));
  end if;
end $$;

create extension if not exists pg_net;

create or replace function public.avisar_boleta_pedido_entregado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status::text = 'delivered'
     and old.status::text is distinct from 'delivered'
     and new.payment_status::text = 'paid' then
    begin
      perform net.http_post(
        url := 'https://acme-pagos-api.vercel.app/api/boletas/pedido-entregado/' || new.id::text,
        body := '{}'::jsonb,
        headers := '{"Content-Type": "application/json"}'::jsonb,
        timeout_milliseconds := 10000
      );
    exception when others then
      raise warning 'boleta: no se pudo avisar la entrega del pedido %: %', new.id, sqlerrm;
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_boleta_al_entregar on public.orders;
create trigger orders_boleta_al_entregar
  after update of status on public.orders
  for each row
  execute function public.avisar_boleta_pedido_entregado();
