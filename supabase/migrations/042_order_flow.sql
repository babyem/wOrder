-- Dagens beställningsflöde på /admin/orders (fas 1 av automatiseringen).
-- Bara nya tabeller och funktioner: inget befintligt ändras, så äldre klienter fungerar som förut.
-- Bedömningarna (förväntade leverantörer, dubbletter, vem som beställer) görs i
-- src/lib/orderFlow.ts och testas där; databasen levererar bara fakta.

-- ── Inställningar: en enda rad (id = 1) ────────────────────────────────────────
-- Tider som 'HH:MM' i Europe/Stockholm. Vardag = mån–fre, helg = lör–sön.
-- Allt som skickar något är avstängt som standard; auto_send körs i torrkörning tills
-- dry_run stängs av för hand.
create table if not exists order_automation_settings (
  id int primary key default 1 check (id = 1),
  weekday_remind text not null default '10:00',
  weekday_check  text not null default '13:00',
  weekday_send   text not null default '20:30',
  weekend_remind text not null default '10:00',
  weekend_check  text not null default '11:30',
  weekend_send   text not null default '13:00',
  board_overview    boolean not null default true,
  reminders_enabled boolean not null default false,
  auto_send         boolean not null default false,
  dry_run           boolean not null default true,
  updated_at timestamptz not null default now(),
  constraint order_automation_settings_time_format check (
    weekday_remind ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and weekday_check ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and weekday_send ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and weekend_remind ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and weekend_check ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and weekend_send ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  ),
  -- 'HH:MM' jämförs rätt som text
  constraint order_automation_settings_time_order check (
    weekday_remind < weekday_check and weekday_check < weekday_send
    and weekend_remind < weekend_check and weekend_check < weekend_send
  )
);

insert into order_automation_settings (id) values (1) on conflict (id) do nothing;

alter table order_automation_settings enable row level security;

create policy "Authenticated read order_automation_settings" on order_automation_settings
  for select to authenticated using (true);
create policy "Authenticated update order_automation_settings" on order_automation_settings
  for update to authenticated using (true) with check (true);

-- ── "Behåll båda": en dubblettflagga som backoffice har godkänt ─────────────────
-- group_key = '<leverantör>|<order-id sorterade, kommaseparerade>'. Kommer det in en
-- order till i samma grupp ändras nyckeln och flaggan visas igen.
create table if not exists order_duplicate_dismissals (
  group_key text primary key,
  location_id uuid not null references locations(id) on delete cascade,
  vendor text not null,
  order_ids uuid[] not null,
  created_at timestamptz not null default now()
);

alter table order_duplicate_dismissals enable row level security;

create policy "Authenticated all order_duplicate_dismissals" on order_duplicate_dismissals
  for all to authenticated using (true) with check (true);

-- ── Historik per butik/leverantör/dag ──────────────────────────────────────────
-- En rad per butik, leverantör och dag (Stockholm) med första ordertiden, både för
-- ordrar ('order') och "ingen beställning"-besked ('no_order').
create or replace function public.order_activity(p_weeks int default 12)
returns table (
  location_id uuid,
  vendor text,
  day date,
  first_time text,
  kind text
)
language sql
stable
security invoker
set search_path = public
as $$
  select o.location_id,
         coalesce(oi.vendor_override, p.vendor) as vendor,
         (o.created_at at time zone 'Europe/Stockholm')::date as day,
         to_char(min((o.created_at at time zone 'Europe/Stockholm')::time), 'HH24:MI') as first_time,
         'order'::text as kind
  from orders o
  join order_items oi on oi.order_id = o.id
  left join products p on p.id = oi.product_id
  where o.deleted_at is null
    and o.created_at > now() - make_interval(days => p_weeks * 7 + 1)
    and coalesce(oi.vendor_override, p.vendor) is not null
  group by 1, 2, 3
  union all
  select o.location_id,
         o.no_order_vendor,
         (o.created_at at time zone 'Europe/Stockholm')::date,
         to_char(min((o.created_at at time zone 'Europe/Stockholm')::time), 'HH24:MI'),
         'no_order'::text
  from orders o
  where o.deleted_at is null
    and o.no_order_vendor is not null
    and o.created_at > now() - make_interval(days => p_weeks * 7 + 1)
  group by 1, 2, 3;
$$;

revoke all on function public.order_activity(int) from public;
grant execute on function public.order_activity(int) to authenticated;

-- ── Vem som brukar beställa per butik ──────────────────────────────────────────
-- Används för "Beställer i dag" tills ansvarig/reserv ställs in per butik (fas 2).
create or replace function public.location_orderers(p_weeks int default 12)
returns table (
  location_id uuid,
  employee_name text,
  orders int,
  last_day date
)
language sql
stable
security invoker
set search_path = public
as $$
  select o.location_id,
         e.name,
         count(*)::int,
         max((o.created_at at time zone 'Europe/Stockholm')::date)
  from orders o
  join employees e on e.id = o.employee_id
  where o.deleted_at is null
    and o.no_order_vendor is null
    and o.created_at > now() - make_interval(days => p_weeks * 7)
  group by 1, 2
  order by 1, 3 desc, 4 desc;
$$;

revoke all on function public.location_orderers(int) from public;
grant execute on function public.location_orderers(int) to authenticated;
