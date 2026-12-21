-- Avvikande dagar för hela verksamheter: en dag eller period då valda butiker har stängt eller
-- ska beställa senast en viss tid. Kompletterar order_day_overrides (058), som gäller en butik
-- och en leverantör; finns en sådan rad för samma butik, leverantör och dag vinner den.
--   kind = 'closed' : inget väntas och ingen påminns. order_before = true flyttar det som brukar
--                     beställas de dagarna till den närmast föregående öppna dagen.
--   kind = 'time'   : det som brukar beställas den dagen ska beställas senast order_by, och
--                     leverantörernas utskick går då (som kind = 'order' i 058).
-- Logiken ligger i src/lib/orderFlow.ts (expandDeviations) och testas där.

create table if not exists location_deviations (
  id uuid primary key default gen_random_uuid(),
  location_ids uuid[] not null,
  from_day date not null,
  to_day date not null,
  kind text not null,
  order_by text,
  order_before boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint location_deviations_locations check (cardinality(location_ids) > 0),
  constraint location_deviations_days check (to_day >= from_day),
  constraint location_deviations_kind check (
    (kind = 'closed' and order_by is null)
    or (kind = 'time' and not order_before and order_by is not null and order_by ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  )
);

create index if not exists location_deviations_to_day on location_deviations (to_day);

alter table location_deviations enable row level security;

create policy "Authenticated all location_deviations" on location_deviations
  for all to authenticated using (true) with check (true);

-- updated_at följer ändringen: avgör om en tid som läggs in i dag hinner gälla (vendorSendPhase)
create or replace function location_deviations_touch() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists location_deviations_touch on location_deviations;
create trigger location_deviations_touch before insert or update on location_deviations
  for each row execute function location_deviations_touch();
