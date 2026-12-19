-- 055: påminnelse dagen före, när ordinarie är ledig i morgon (Settings → "Påminn dagen före").
--
-- Väntas en beställning i morgon men ordinarie (ansvarig, annars den som oftast beställer) jobbar i
-- dag och är ledig i morgon enligt schemat, får hen ett meddelande i dag vid påminnelsetiden: lägg
-- beställningen redan i dag. Eget steg 'ahead' i order_flow_runs och order_reminders. Av från början.

alter table public.order_automation_settings add column if not exists remind_day_before boolean not null default false;

alter table order_flow_runs drop constraint if exists order_flow_runs_step_check;
alter table order_flow_runs add constraint order_flow_runs_step_check check (
  step in ('remind', 'check', 'send', 'ahead') or step ~ '^send:[0-9a-f-]{36}$'
);

alter table order_reminders drop constraint if exists order_reminders_step_check;
alter table order_reminders add constraint order_reminders_step_check check (step in ('remind', 'check', 'manual', 'ahead'));
