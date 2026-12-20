-- "Påminn dagen före" per butik i stället för en brytare för alla (055 lade den i
-- order_automation_settings). Steget körs när påminnelser är på, och bara butiker med
-- remind_day_before = true får meddelandet (aheadNotices i api/_lib/orderFlowServer.js).
--
-- Den gamla brytaren var på när det här skrevs, så alla butiker börjar med den på.
-- order_automation_settings.remind_day_before läses inte längre; kolumnen ligger kvar tills
-- den här versionen är ute, eftersom den förra versionen läser den.

alter table order_location_settings
  add column if not exists remind_day_before boolean not null default false;

insert into order_location_settings (location_id, remind_day_before)
select l.id, true
from locations l
where (select coalesce(bool_or(remind_day_before), false) from order_automation_settings)
on conflict (location_id) do update set remind_day_before = true;
