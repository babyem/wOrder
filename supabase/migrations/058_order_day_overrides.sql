-- Avvikande dagar per butik och leverantör (ersätter vendor_day_overrides från 057, som låg
-- per leverantör): en enstaka dag som avviker från veckans vanliga.
--   kind = 'none'  : ingen beställning den dagen (inget väntas, ingen påminns)
--   kind = 'order' : beställ den dagen, senast order_by. Dagen väntas även om den inte är en av
--                    veckodagarna, och hela leverantörens utskick går vid den tidigaste
--                    order_by-tiden bland butikerna den dagen (withDayOverrides).
-- vendor är leverantörens namn, som i order_expectations.
-- Logiken ligger i src/lib/orderFlow.ts (resolveExpectations, withDayOverrides) och testas där.
--
-- vendor_day_overrides (057) används inte längre av koden. Tabellen ligger kvar tills den här
-- versionen är ute, eftersom den förra versionen läser den tillsammans med vendors.

create table if not exists order_day_overrides (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references locations(id) on delete cascade,
  vendor text not null,
  day date not null,
  kind text not null,
  order_by text,
  updated_at timestamptz not null default now(),
  unique (location_id, vendor, day),
  constraint order_day_overrides_kind check (kind in ('none', 'order')),
  constraint order_day_overrides_time check (
    (kind = 'order' and order_by ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
    or (kind = 'none' and order_by is null)
  )
);

create index if not exists order_day_overrides_day on order_day_overrides (day);

alter table order_day_overrides enable row level security;

create policy "Authenticated all order_day_overrides" on order_day_overrides
  for all to authenticated using (true) with check (true);

-- updated_at följer ändringen: avgör om en tid som läggs in i dag hinner gälla (vendorSendPhase)
create or replace function order_day_overrides_touch() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists order_day_overrides_touch on order_day_overrides;
create trigger order_day_overrides_touch before insert or update on order_day_overrides
  for each row execute function order_day_overrides_touch();
