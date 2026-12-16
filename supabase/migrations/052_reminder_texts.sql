-- 052: egen text i påminnelserna till personalen, en per språk (Settings → Beställningsflöde).
-- null = standardtexten (DEFAULT_REMINDER_TEXTS i src/lib/orderFlow.ts). Fält som {namn} och
-- {leverantör} fylls i när påminnelsen skickas (reminderText).

alter table public.order_automation_settings add column if not exists reminder_text_sv text;
alter table public.order_automation_settings add column if not exists reminder_text_vi text;
alter table public.order_automation_settings drop constraint if exists order_automation_settings_reminder_texts;
alter table public.order_automation_settings add constraint order_automation_settings_reminder_texts check (
  (reminder_text_sv is null or char_length(btrim(reminder_text_sv)) between 1 and 300) and
  (reminder_text_vi is null or char_length(btrim(reminder_text_vi)) between 1 and 300)
);
