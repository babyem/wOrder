-- Beställningsflödet, fas 2: förväntade beställningar, ansvarig/reserv och koppling till schemat.
-- Bara nya tabeller: inget befintligt ändras. Utan rader här gäller fas 1 som förut
-- (förväntat räknas ur historiken, beställaren är den som oftast beställer, schemat matchas på namn).
-- Logiken ligger i src/lib/orderFlow.ts och testas där.

-- ── Per butik: ansvarig, reserv och vilken restaurang i Schema-appen butiken är ──
-- schema_mode: 'auto' = matcha på namn, 'manual' = schema_restaurant_id, 'none' = finns inte i schemat.
-- schema_restaurant_id är Schema-appens restaurants.id (annan databas, därför ingen främmande nyckel).
create table if not exists order_location_settings (
  location_id uuid primary key references locations(id) on delete cascade,
  responsible_id uuid references employees(id) on delete set null,
  reserve_id uuid references employees(id) on delete set null,
  schema_mode text not null default 'auto',
  schema_restaurant_id text,
  updated_at timestamptz not null default now(),
  constraint order_location_settings_schema_mode check (schema_mode in ('auto', 'manual', 'none')),
  constraint order_location_settings_schema_id check (schema_mode <> 'manual' or schema_restaurant_id is not null),
  constraint order_location_settings_distinct check (responsible_id is null or reserve_id is null or responsible_id <> reserve_id)
);

alter table order_location_settings enable row level security;

create policy "Authenticated all order_location_settings" on order_location_settings
  for all to authenticated using (true) with check (true);

-- ── Per butik och leverantör: när beställningen väntas och (valfritt) egen ansvarig ──
-- mode: 'auto' = vid behov (veckodagarna räknas ur historiken), 'fixed' = fasta veckodagar,
-- 'off' = väntas aldrig. weekdays: 0 = söndag … 6 = lördag (som Date.getUTCDay).
-- responsible_id/reserve_id ersätter butikens ansvarig/reserv för just den här leverantören.
create table if not exists order_expectations (
  location_id uuid not null references locations(id) on delete cascade,
  vendor text not null,
  mode text not null default 'auto',
  weekdays smallint[] not null default '{}',
  responsible_id uuid references employees(id) on delete set null,
  reserve_id uuid references employees(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (location_id, vendor),
  constraint order_expectations_mode check (mode in ('auto', 'fixed', 'off')),
  constraint order_expectations_weekdays check (weekdays <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]),
  constraint order_expectations_fixed_days check (mode <> 'fixed' or cardinality(weekdays) > 0),
  constraint order_expectations_distinct check (responsible_id is null or reserve_id is null or responsible_id <> reserve_id)
);

alter table order_expectations enable row level security;

create policy "Authenticated all order_expectations" on order_expectations
  for all to authenticated using (true) with check (true);
