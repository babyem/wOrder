-- 056: sena ordrar per leverantör (ordrar som kommer efter leverantörens utskick samma dag).
--
-- last_weekday / last_weekend: leverantörens sista tid för dagen, 'HH:MM' svensk tid. Det som kommit
-- in efter utskicket samlas och skickas som ett meddelande då. Ordrar efter sista tiden följer med
-- nästa dags utskick. null = ingen sista tid.
--
-- extra_minutes: skicka i stället varje sen order för sig, så här många minuter efter att den kom
-- (som förut, då det var 10 minuter för alla). Med en sista tid gäller det fram till den.
-- null = av.
--
-- Varken sista tid eller minuter: sena ordrar följer med nästa dags utskick.

alter table vendors add column if not exists last_weekday text;
alter table vendors add column if not exists last_weekend text;
alter table vendors add column if not exists extra_minutes integer;

alter table vendors drop constraint if exists vendors_late_orders_format;
alter table vendors add constraint vendors_late_orders_format check (
  (last_weekday is null or last_weekday ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  and (last_weekend is null or last_weekend ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  and (extra_minutes is null or extra_minutes between 5 and 240)
);

-- Befintliga leverantörer behåller dagens beteende (10 minuter) tills något annat väljs i Settings
update vendors set extra_minutes = 10 where extra_minutes is null and last_weekday is null and last_weekend is null;
