-- 048: egen utskickstid per leverantör.
--
-- Vissa leverantörer vill ha ordern tidigare (eller senare) än det vanliga utskicket.
-- send_weekday / send_weekend på vendors: 'HH:MM' svensk tid, null = den vanliga tiden i
-- order_automation_settings. Vardag och helg var för sig.
--
-- Leverantörer med egen tid körs som ett eget steg i order_flow_runs, 'send:<vendor-id>', så att
-- varje leverantör skickas högst en gång per dag oberoende av de andra. Steget 'send' tar alla
-- som inte har en egen tid den dagen.

alter table vendors add column if not exists send_weekday text;
alter table vendors add column if not exists send_weekend text;
-- När tiden senast ändrades: flyttas den i dag till ett klockslag som redan passerat väntar
-- utskicket till i morgon (samma regel som order_automation_settings.times_changed_at)
alter table vendors add column if not exists send_changed_at timestamptz;

alter table vendors drop constraint if exists vendors_send_times_format;
alter table vendors add constraint vendors_send_times_format check (
  (send_weekday is null or send_weekday ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  and (send_weekend is null or send_weekend ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);

-- Databasen sätter klockslaget själv, så att det inte kan glömmas eller skrivas fel av en klient
create or replace function public.vendors_stamp_send_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.send_weekday is distinct from old.send_weekday or new.send_weekend is distinct from old.send_weekend then
    new.send_changed_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists vendors_stamp_send_change on vendors;
create trigger vendors_stamp_send_change before update on vendors
  for each row execute function public.vendors_stamp_send_change();

alter table order_flow_runs drop constraint if exists order_flow_runs_step_check;
alter table order_flow_runs add constraint order_flow_runs_step_check check (
  step in ('remind', 'check', 'send') or step ~ '^send:[0-9a-f-]{36}$'
);
