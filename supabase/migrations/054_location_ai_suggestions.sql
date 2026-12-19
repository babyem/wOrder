-- 054: AI-förslaget "Att beställa i dag" kan stängas av per butik.
--
-- Av = personalsidan visar bara senaste beställningar och alla varor, utan förslag och utan
-- knappen "Lägg till det vanliga". Påminnelser och utskick påverkas inte.

alter table locations add column if not exists ai_suggestions boolean not null default true;
