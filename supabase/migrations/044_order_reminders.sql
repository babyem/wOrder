-- Påminnelser till personalen (fas 3 av automatiseringen).
-- Vid påminnelsetiden får den som ska beställa en push (web push), vid kontrolltiden påminns
-- ansvarig och reserv igen. SMS via 46elks är reserv. Bara nya tabeller, funktioner och en ny
-- kolumn med standardvärde: äldre klienter fungerar som förut. Servern (api/order-flow-tick.js)
-- använder service role; beställningssidan saknar inloggning och når bara funktionerna nedan.

-- ── Telefonnummer för SMS ───────────────────────────────────────────────────────
-- Egen tabell: employees läses av beställningssidan utan inloggning, numren ska bara
-- backoffice och servern se.
create table if not exists employee_contacts (
  employee_id uuid primary key references employees(id) on delete cascade,
  phone text,
  updated_at timestamptz not null default now()
);

alter table employee_contacts enable row level security;

create policy "Authenticated all employee_contacts" on employee_contacts
  for all to authenticated using (true) with check (true);

-- ── Push-prenumerationer för personal ───────────────────────────────────────────
-- Skilt från push_subscriptions, som får "ny order"-notiser till backoffice.
create table if not exists staff_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists staff_push_subscriptions_employee on staff_push_subscriptions (employee_id);

alter table staff_push_subscriptions enable row level security;

create policy "Authenticated read staff_push_subscriptions" on staff_push_subscriptions
  for select to authenticated using (true);
create policy "Authenticated delete staff_push_subscriptions" on staff_push_subscriptions
  for delete to authenticated using (true);

-- Beställningssidan sparar prenumerationen via funktioner, så att anon aldrig kan läsa
-- andras endpoints och nycklar.
create or replace function public.register_staff_push(
  p_employee_id uuid, p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from employees where id = p_employee_id and active) then
    raise exception 'Okänd anställd';
  end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then
    raise exception 'Ogiltig endpoint';
  end if;
  insert into staff_push_subscriptions (employee_id, endpoint, p256dh, auth, user_agent)
  values (p_employee_id, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set employee_id = excluded.employee_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent,
        last_seen_at = now();
end;
$$;

create or replace function public.unregister_staff_push(p_endpoint text) returns void
language sql
security definer
set search_path = public
as $$
  delete from staff_push_subscriptions where endpoint = p_endpoint;
$$;

-- Vem en endpoint är registrerad på (null = ingen). Endpointen är hemlig för enheten.
create or replace function public.staff_push_owner(p_endpoint text) returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select employee_id from staff_push_subscriptions where endpoint = p_endpoint;
$$;

revoke all on function public.register_staff_push(uuid, text, text, text, text) from public;
revoke all on function public.unregister_staff_push(text) from public;
revoke all on function public.staff_push_owner(text) from public;
grant execute on function public.register_staff_push(uuid, text, text, text, text) to anon, authenticated;
grant execute on function public.unregister_staff_push(text) to anon, authenticated;
grant execute on function public.staff_push_owner(text) to anon, authenticated;

-- ── Körda steg per dag ──────────────────────────────────────────────────────────
-- Primärnyckeln (day, step) gör att ett steg bara kan köras en gång per dag, även om
-- två anrop kommer samtidigt.
create table if not exists order_flow_runs (
  day date not null,
  step text not null check (step in ('remind', 'check', 'send')),
  status text not null default 'running' check (status in ('running', 'done', 'skipped', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  summary jsonb,
  primary key (day, step)
);

alter table order_flow_runs enable row level security;

create policy "Authenticated read order_flow_runs" on order_flow_runs
  for select to authenticated using (true);

-- ── Varje påminnelse (Logg och SMS-reserven) ───────────────────────────────────
-- En rad per mottagare, butik och leverantör. Rader i samma notis delar token, som
-- länken i notisen/SMS:et bär och som markerar notisen som öppnad.
create table if not exists order_reminders (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  step text not null check (step in ('remind', 'check', 'manual')),
  location_id uuid not null references locations(id) on delete cascade,
  vendor text not null,
  employee_id uuid references employees(id) on delete set null,
  recipient_name text not null,
  role text not null check (role in ('orderer', 'responsible', 'reserve')),
  channel text not null check (channel in ('push', 'sms', 'none')),
  status text not null check (status in ('sent', 'failed', 'no_contact')),
  error text,
  token uuid not null,
  sent_at timestamptz not null default now(),
  opened_at timestamptz,
  sms_at timestamptz,
  sms_status text check (sms_status in ('sent', 'failed', 'no_phone', 'skipped')),
  sms_error text
);

-- Schemalagda steg skickar högst en gång per mottagare, butik och leverantör och dag.
create unique index if not exists order_reminders_once
  on order_reminders (day, step, location_id, vendor, lower(recipient_name))
  where step <> 'manual';
create index if not exists order_reminders_token on order_reminders (token);
create index if not exists order_reminders_day on order_reminders (day);

alter table order_reminders enable row level security;

create policy "Authenticated read order_reminders" on order_reminders
  for select to authenticated using (true);

-- Länken i notisen/SMS:et markerar påminnelsen som öppnad (stoppar SMS-reserven).
create or replace function public.mark_reminder_opened(p_token uuid) returns void
language sql
security definer
set search_path = public
as $$
  update order_reminders set opened_at = now() where token = p_token and opened_at is null;
$$;

revoke all on function public.mark_reminder_opened(uuid) from public;
grant execute on function public.mark_reminder_opened(uuid) to anon, authenticated;

-- ── Inställningar ───────────────────────────────────────────────────────────────
-- sms_fallback: SMS om personen saknar push eller inte öppnat notisen inom 30 minuter.
-- times_changed_at: när tiderna senast ändrades. Ett steg vars tid redan passerat när
-- tiden ändrades körs inte samma dag ("ändringar gäller i dag om tiden inte passerat").
alter table order_automation_settings add column if not exists sms_fallback boolean not null default true;
alter table order_automation_settings add column if not exists times_changed_at timestamptz;
