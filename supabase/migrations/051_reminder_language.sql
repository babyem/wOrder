-- 051: språk per person för påminnelser (svenska eller vietnamesiska).
-- Ligger bredvid numret i employee_contacts, som bara inloggade i backoffice kan läsa.

alter table public.employee_contacts add column if not exists language text not null default 'sv';
alter table public.employee_contacts drop constraint if exists employee_contacts_language_check;
alter table public.employee_contacts add constraint employee_contacts_language_check check (language in ('sv', 'vi'));
