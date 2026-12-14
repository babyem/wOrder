-- 047: Automatiskt utskick via SMS/iMessage från Macen, och ett meddelande per leverantör.
--
-- Servern (api/_lib/orderAutoSend.js) kan inte nå Macen direkt. I stället lägger den SMS:en i
-- mac_sms_jobs, och Mac-hjälparen (scripts/mac-sms-helper) hämtar dem var tionde sekund med
-- mac_sms_poll, skickar via Meddelanden och rapporterar med mac_sms_report. Varje hämtning är
-- också Macens puls (mac_helper.last_seen): har Macen inte hörts av på en stund vid utskickstiden
-- köas inget, och notisen säger att SMS:en inte skickades.
--
-- Hjälparen använder anon-nyckeln och en egen nyckel (token). Bara hashen av nyckeln ligger i
-- databasen, och funktionerna nedan är det enda hjälparen kommer åt.
--
-- Bakåtkompatibel: nya tabeller, funktioner och kolumner med standardvärden. SMS via Macen är av
-- tills den slås på i Settings (order_automation_settings.mac_sms).

alter table public.order_automation_settings add column if not exists mac_sms boolean not null default false;

-- Utskicksraderna: kanal och ett nytt läge, 'queued' = SMS:et väntar på Macen.
alter table public.order_auto_sends add column if not exists channel text not null default 'email';
alter table public.order_auto_sends drop constraint if exists order_auto_sends_status_check;
alter table public.order_auto_sends
  add constraint order_auto_sends_status_check check (status in ('sending', 'queued', 'sent', 'failed', 'dry', 'held'));
alter table public.order_auto_sends drop constraint if exists order_auto_sends_channel_check;
alter table public.order_auto_sends
  add constraint order_auto_sends_channel_check check (channel in ('email', 'sms'));

-- Macen: en rad. token_hash = sha256 (hex) av hjälparens nyckel. Ingen policy: bara funktionerna
-- och servern (service role) läser tabellen. Appen läser pulsen via mac_helper_status().
create table if not exists public.mac_helper (
  id int primary key default 1 check (id = 1),
  token_hash text,
  last_seen timestamptz,
  version int
);
alter table public.mac_helper enable row level security;
insert into public.mac_helper (id) values (1) on conflict (id) do nothing;

-- Kön. Ett jobb = ett meddelande till en leverantör, som kan gälla flera ordrar och butiker.
create table if not exists public.mac_sms_jobs (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  vendor text not null,
  phone text not null,
  contact_label text,
  body text not null,
  order_ids uuid[] not null default '{}',
  location_names text[] not null default '{}',
  -- order_auto_sends-raderna som får resultatet
  auto_send_ids uuid[] not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed')),
  -- "iMessage" eller "SMS", som Meddelanden valde
  service text,
  error text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz,
  -- när backoffice fick veta resultatet (sammanfattningen eller en senare notis)
  notified_at timestamptz
);
create index if not exists mac_sms_jobs_open on public.mac_sms_jobs (status, created_at) where status in ('queued', 'sending');
create index if not exists mac_sms_jobs_unnotified on public.mac_sms_jobs (created_at) where notified_at is null;

alter table public.mac_sms_jobs enable row level security;
drop policy if exists "Authenticated read mac_sms_jobs" on public.mac_sms_jobs;
create policy "Authenticated read mac_sms_jobs" on public.mac_sms_jobs
  for select to authenticated using (true);

create or replace function public.mac_token_ok(p_token text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from mac_helper
     where id = 1
       and token_hash is not null
       and length(coalesce(p_token, '')) >= 32
       and token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  )
$$;
revoke all on function public.mac_token_ok(text) from public, anon, authenticated;

-- Hjälparen, var tionde sekund: pulsen, och SMS att skicka. Bara jobb som köats de senaste
-- 15 minuterna hämtas: en Mac som vaknar nästa morgon skickar inte gårdagens order.
create or replace function public.mac_sms_poll(p_token text, p_version int default null)
returns table (id uuid, phone text, body text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not mac_token_ok(p_token) then
    raise exception 'Fel nyckel' using errcode = '42501';
  end if;
  update mac_helper set last_seen = now(), version = coalesce(p_version, version) where mac_helper.id = 1;
  return query
    with claimed as (
      update mac_sms_jobs j
         set status = 'sending', claimed_at = now()
       where j.status = 'queued'
         and j.created_at > now() - interval '15 minutes'
      returning j.id, j.phone, j.body, j.created_at
    )
    select c.id, c.phone, c.body from claimed c order by c.created_at;
end;
$$;
revoke all on function public.mac_sms_poll(text, int) from public;
grant execute on function public.mac_sms_poll(text, int) to anon, authenticated;

-- Hjälparen, efter varje SMS: resultatet. Lyckat = utskicksraderna blir 'sent', loggen får en
-- rad och leverantören markeras klar på varje order (mark_vendor_sent, som också gör ordern klar
-- när alla leverantörer är det). Misslyckat = raderna blir 'failed' och loggen får felet.
create or replace function public.mac_sms_report(p_token text, p_job_id uuid, p_ok boolean, p_service text default null, p_error text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  j mac_sms_jobs;
  oid uuid;
begin
  if not mac_token_ok(p_token) then
    raise exception 'Fel nyckel' using errcode = '42501';
  end if;
  update mac_sms_jobs
     set status = case when p_ok then 'sent' else 'failed' end,
         service = left(p_service, 20),
         error = case when p_ok then null else left(coalesce(p_error, 'Okänt fel'), 300) end,
         finished_at = now()
   where mac_sms_jobs.id = p_job_id and mac_sms_jobs.status = 'sending'
  returning * into j;
  if not found then return; end if;

  update order_auto_sends
     set status = case when p_ok then 'sent' else 'failed' end,
         error = j.error,
         finished_at = now()
   where id = any (j.auto_send_ids);

  insert into order_send_log (vendor_name, location_names, channel, contact_value, contact_label, order_ids, body, status, error, auto)
  values (j.vendor, j.location_names, 'sms', j.phone, j.contact_label, j.order_ids, j.body,
          case when p_ok then 'sent' else 'failed' end, j.error, true);

  if p_ok then
    foreach oid in array j.order_ids loop
      perform mark_vendor_sent(oid, j.vendor);
    end loop;
  end if;
end;
$$;
revoke all on function public.mac_sms_report(text, uuid, boolean, text, text) from public;
grant execute on function public.mac_sms_report(text, uuid, boolean, text, text) to anon, authenticated;

-- Settings visar när Macen senast hördes av (inte nyckeln).
create or replace function public.mac_helper_status()
returns table (last_seen timestamptz, version int, has_token boolean)
language sql
stable
security definer
set search_path = public
as $$
  select last_seen, version, token_hash is not null from mac_helper where id = 1
$$;
revoke all on function public.mac_helper_status() from public, anon;
grant execute on function public.mac_helper_status() to authenticated;

-- "Koppla den här Macen" i Settings: hjälparen skapar nyckeln och ger bara hashen till sidan,
-- som sparar den här. Nyckeln lämnar aldrig Macen. En ny koppling ersätter den gamla.
create or replace function public.mac_helper_pair(p_token_hash text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Ogiltig nyckel' using errcode = '22023';
  end if;
  update mac_helper set token_hash = p_token_hash, last_seen = null, version = null where id = 1;
end;
$$;
revoke all on function public.mac_helper_pair(text) from public, anon;
grant execute on function public.mac_helper_pair(text) to authenticated;

create or replace function public.mac_helper_unpair()
returns void
language sql
security definer
set search_path = public
as $$
  update mac_helper set token_hash = null, last_seen = null, version = null where id = 1
$$;
revoke all on function public.mac_helper_unpair() from public, anon;
grant execute on function public.mac_helper_unpair() to authenticated;
