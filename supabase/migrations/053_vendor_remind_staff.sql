-- 053: vilka leverantörer personalen påminns om.
--
-- Påminnelsen och kontrollen (order_automation_settings) gällde alla leverantörer en butik brukar
-- beställa från den dagen. remind_staff på vendors väljer vilka. Av = inga automatiska påminnelser,
-- men leverantören syns fortfarande som saknad på tavlan och "Påminn nu" fungerar som vanligt.
--
-- Nya leverantörer börjar som av, så att ingen får SMS om något som inte är valt.

alter table vendors add column if not exists remind_staff boolean not null default false;

-- De tre med tidigt utskick (Tony 2026-12-17)
update vendors set remind_staff = true where name in ('Kho', 'Gustav', 'Easy Asia');
