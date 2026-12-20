-- Avvikande dagar per leverantör: en enstaka dag med andra tider eller annan förväntan än
-- veckans vanliga (t.ex. julveckan). Utan rader här gäller vendors-kolumnerna som förut.
--   send_time  = utskickstid den dagen (null = som vanligt)
--   last_time  = sista tid den dagen (null = som vanligt)
--   expect     = 'normal' (som vanligt), 'none' (ingen beställning den dagen: inget väntas och
--                ingen påminns), 'extra' (en beställning väntas den dagen fast den inte brukar)
-- Logiken ligger i src/lib/orderFlow.ts (dayOverride, resolveExpectations) och testas där.

create table if not exists vendor_day_overrides (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors(id) on delete cascade,
  day date not null,
  send_time text,
  last_time text,
  expect text not null default 'normal',
  note text,
  updated_at timestamptz not null default now(),
  unique (vendor_id, day),
  constraint vendor_day_overrides_expect check (expect in ('normal', 'none', 'extra')),
  constraint vendor_day_overrides_times check (
    (send_time is null or send_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
    and (last_time is null or last_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
    and (send_time is null or last_time is null or last_time > send_time)
  ),
  -- En rad ska ändra något
  constraint vendor_day_overrides_something check (send_time is not null or last_time is not null or expect <> 'normal')
);

create index if not exists vendor_day_overrides_day on vendor_day_overrides (day);

alter table vendor_day_overrides enable row level security;

-- Läses tillsammans med vendors (som alla får läsa); bara inloggade ändrar
create policy "Public read vendor_day_overrides" on vendor_day_overrides
  for select using (true);
create policy "Authenticated write vendor_day_overrides" on vendor_day_overrides
  for all to authenticated using (true) with check (true);

-- updated_at följer ändringen: avgör om en tid som flyttas i dag hinner gälla (vendorSendPhase)
create or replace function vendor_day_overrides_touch() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists vendor_day_overrides_touch on vendor_day_overrides;
create trigger vendor_day_overrides_touch before insert or update on vendor_day_overrides
  for each row execute function vendor_day_overrides_touch();
