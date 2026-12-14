-- 045: SMS-reserven via 46elks är av tills vidare (Tony 2026-12-14: 46elks används inte än).
-- Koden skickar inga SMS så länge SMS_FALLBACK_AVAILABLE i src/lib/orderFlow.ts är false. Här sätts
-- även inställningen till av, så att den inte slår på sig själv den dag flaggan ändras.

alter table public.order_automation_settings alter column sms_fallback set default false;
update public.order_automation_settings set sms_fallback = false where sms_fallback;
