-- 049: Chefs Culinar i det automatiska utskicket.
--
-- Chefs Culinar får ordern via n8n-webhooken (samma som knappen "Skicka till ChefsCulinar"), inte
-- via mail eller SMS. Kanalen heter 'chefs'. Ordern läggs direkt på butikens kundnummer, så
-- brytaren är av tills den slås på i Settings.

alter table order_automation_settings add column if not exists chefs_auto boolean not null default false;

alter table order_auto_sends drop constraint if exists order_auto_sends_channel_check;
alter table order_auto_sends
  add constraint order_auto_sends_channel_check check (channel in ('email', 'sms', 'chefs'));

alter table order_send_log drop constraint if exists order_send_log_channel_check;
alter table order_send_log
  add constraint order_send_log_channel_check check (channel in ('email', 'sms', 'chefs'));
