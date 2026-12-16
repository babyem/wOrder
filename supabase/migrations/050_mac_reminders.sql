-- 050: Påminnelser till personalen som SMS från Macen.
--
-- Samma kö som leverantörernas SMS (mac_sms_jobs, migration 047), och samma Mac-hjälpare: den
-- behöver inte uppdateras. Ett jobb av sorten 'reminder' hör till en påminnelse (order_reminders,
-- via token) i stället för till ordrar, och rör varken order_send_log eller någon order.
--
-- Bakåtkompatibel: nya kolumner med standardvärden, fler tillåtna lägen, och mac_sms_report gör
-- exakt som förut för leverantörernas SMS.

alter table public.mac_sms_jobs add column if not exists kind text not null default 'order';
alter table public.mac_sms_jobs drop constraint if exists mac_sms_jobs_kind_check;
alter table public.mac_sms_jobs add constraint mac_sms_jobs_kind_check check (kind in ('order', 'reminder'));
alter table public.mac_sms_jobs add column if not exists reminder_token uuid;

-- 'queued' = SMS:et väntar på Macen
alter table public.order_reminders drop constraint if exists order_reminders_status_check;
alter table public.order_reminders
  add constraint order_reminders_status_check check (status in ('sent', 'failed', 'no_contact', 'queued'));
alter table public.order_reminders drop constraint if exists order_reminders_sms_status_check;
alter table public.order_reminders
  add constraint order_reminders_sms_status_check check (sms_status in ('sent', 'failed', 'no_phone', 'skipped', 'queued'));

create or replace function public.mac_sms_report(p_token text, p_job_id uuid, p_ok boolean, p_service text default null, p_error text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  j mac_sms_jobs;
  oid uuid;
begin
  if not mac_token_ok(p_token) then
    raise exception 'Fel nyckel' using errcode = '42501';
  end if;
  update mac_sms_jobs
     set status = case when p_ok then 'sent' else 'failed' end,
         service = left(p_service, 20),
         error = case when p_ok then null else left(coalesce(p_error, 'Okänt fel'), 300) end,
         finished_at = now()
   where mac_sms_jobs.id = p_job_id and mac_sms_jobs.status = 'sending'
  returning * into j;
  if not found then return; end if;

  -- Påminnelse till personalen: bara raderna i order_reminders. Gick den inte försöker servern
  -- med push i stället (macSmsFollowUp eller "Påminn nu").
  if j.kind = 'reminder' then
    update order_reminders
       set status = j.status, error = j.error,
           sms_status = j.status, sms_error = j.error, sms_at = now()
     where token = j.reminder_token and sms_status = 'queued';
    return;
  end if;

  update order_auto_sends
     set status = case when p_ok then 'sent' else 'failed' end,
         error = j.error,
         finished_at = now()
   where id = any (j.auto_send_ids);

  insert into order_send_log (vendor_name, location_names, channel, contact_value, contact_label, order_ids, body, status, error, auto)
  values (j.vendor, j.location_names, 'sms', j.phone, j.contact_label, j.order_ids, j.body,
          case when p_ok then 'sent' else 'failed' end, j.error, true);

  if p_ok then
    foreach oid in array j.order_ids loop
      perform mark_vendor_sent(oid, j.vendor);
    end loop;
  end if;
end;
$$;
revoke all on function public.mac_sms_report(text, uuid, boolean, text, text) from public;
grant execute on function public.mac_sms_report(text, uuid, boolean, text, text) to anon, authenticated;
