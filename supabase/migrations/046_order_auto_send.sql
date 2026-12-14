-- 046: Automatiskt utskick vid utskickstiden (fas 4). Bara e-post, samma väg som Order-knappen
-- (edge-funktionen send-email). Torrkörning är på som standard (order_automation_settings.dry_run).
-- Bakåtkompatibel: bara nya tabeller/funktioner och en ny kolumn med standardvärde.

-- En rad per order × leverantör och dag: vad som skickades, vad som skulle ha skickats
-- (torrkörning) och vad som hölls kvar och varför. Raden skrivs INNAN mailet går iväg och den
-- unika nyckeln gör att samma order aldrig skickas två gånger till samma leverantör samma dag,
-- även om klockan anropas flera gånger. Hellre ett missat utskick (syns på tavlan och i
-- sammanfattningen) än en dubbelbeställning.
create table if not exists public.order_auto_sends (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  order_id uuid not null references public.orders(id) on delete cascade,
  location_id uuid,
  vendor text not null,
  -- sending = låst, mailet på väg; sent/failed = resultat; dry = torrkörning; held = hölls kvar
  status text not null check (status in ('sending', 'sent', 'failed', 'dry', 'held')),
  -- för held: duplicate | qty | sms | no_email | choose | special
  reason text,
  contact_value text,
  subject text,
  body text,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (day, order_id, vendor)
);
create index if not exists order_auto_sends_day on public.order_auto_sends (day);

alter table public.order_auto_sends enable row level security;
drop policy if exists "Authenticated read order_auto_sends" on public.order_auto_sends;
create policy "Authenticated read order_auto_sends" on public.order_auto_sends
  for select to authenticated using (true);

-- Loggen i sidomenyn: utskick som servern gjorde automatiskt
alter table public.order_send_log add column if not exists auto boolean not null default false;

-- Leverantören markeras klar på ordern (samma som Order-knappen gör i appen) och ordern blir
-- klar när alla leverantörer är det. I ett steg i databasen, så att en samtidig ändring i appen
-- inte skrivs över.
create or replace function public.mark_vendor_sent(p_order_id uuid, p_vendor text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_done text[];
begin
  update orders
     set done_vendors = array(select distinct v from unnest(coalesce(done_vendors, '{}') || p_vendor) v)
   where id = p_order_id
  returning done_vendors into v_done;

  update orders o
     set status = 'done', completed_at = now()
   where o.id = p_order_id
     and o.status = 'pending'
     and not exists (
       select 1
         from order_items oi
         left join products p on p.id = oi.product_id
        where oi.order_id = o.id
          and coalesce(oi.vendor_override, p.vendor) is not null
          and not (coalesce(oi.vendor_override, p.vendor) = any (v_done))
     );
end;
$$;
revoke all on function public.mark_vendor_sent(uuid, text) from public, anon, authenticated;
grant execute on function public.mark_vendor_sent(uuid, text) to service_role;

-- Hur varje leverantör senast fick en order skickad för hand (kanal och adress). Avgör om
-- leverantören kan få automatiskt mail: senast via e-post → samma adress; senast via SMS → för hand.
create or replace function public.vendor_last_sends()
returns table (vendor_name text, channel text, contact_value text, sent_at timestamptz)
language sql
stable
security invoker
set search_path = public
as $$
  select distinct on (l.vendor_name) l.vendor_name, l.channel, l.contact_value, l.sent_at
    from order_send_log l
   where l.status = 'sent' and not l.auto
   order by l.vendor_name, l.sent_at desc
$$;
grant execute on function public.vendor_last_sends() to authenticated, service_role;
