// api/_lib/orderFlowRoutes.js — HTTP-delen av beställningsflödet (fas 3).
//
// Ligger i api/new-order.js (?action=...) eftersom Vercel Hobby tillåter högst 12 funktioner.
// vercel.json skriver om de vanliga adresserna hit:
//   /api/order-flow-tick  → flowTick      (pg_cron var 5:e minut, eller admin med ?dry=1)
//   /api/order-remind     → sendReminder  ("Påminn nu" på /admin/orders)
//
// flowTick — klockan bakom "Dagens flöde". Anropas med "Authorization: Bearer <CRON_SECRET>".
//   - Vid påminnelsetiden: den som beställer i dag påminns, för varje butik × leverantör som
//     väntas och saknar både order och "ingen beställning". SMS från Macen om den är på och
//     personen har ett nummer, annars push i mobilen (deliverNotice). Bara leverantörer med
//     "Påminn personalen" på (vendors.remind_staff).
//   - Vid kontrolltiden: det som fortfarande saknas påminns igen, till ansvarig (och dagens
//     beställare). Reserven får den bara när ordinarie inte jobbar i dag enligt schemat.
//     Gick en påminnelse inte att skicka alls får backoffice en notis om vem.
//   - Vid påminnelsetiden, om "Påminn dagen före" är på: ordinarie som jobbar i dag men är ledig
//     i morgon får veta att morgondagens beställning ska läggas redan i dag (steget 'ahead').
//   - Varje anrop: SMS till den som inte öppnat sin push inom 30 minuter (om det fortfarande saknas;
//     bara om 46elks är påslaget, se SMS_FALLBACK_AVAILABLE).
//   - Vid utskickstiden (fas 4): öppna ordrar skickas till leverantören, ett meddelande per
//     leverantör (mail, eller SMS från Macen), eller i torrkörning sparas vad som skulle ha skickats
//     (api/_lib/orderAutoSend.js). Sedan en sammanfattning till backoffice. Leverantörer med egen
//     utskickstid (vendors.send_weekday/send_weekend) skickas på sin tid, som ett eget steg.
//   - Varje anrop när ett utskick är gjort i dag: ordrar som kommit efteråt skickas vid leverantörens
//     sista tid (samlat) eller efter leverantörens antal minuter (planExtraSends, migration 056),
//     med en egen notis (runExtraSend). Körs inte i samma anrop som ett vanligt
//     utskick: funktionen har 60 sekunder på sig, och nästa anrop kommer om fem minuter.
//   - Varje anrop när SMS via Macen är på: notis om SMS som Macen skickat efter sammanfattningen,
//     och SMS som Macen aldrig hämtade markeras som misslyckade. Gällde det en påminnelse går den
//     som push i stället (macSmsFollowUp).
//   Varje steg körs högst en gång per dag (order_flow_runs). ?dry=1 räknar ut allt men skickar
//   och skriver inget; ?now=<ISO-tid> (bara med dry) låtsas att klockan är en annan.
//
// sendReminder — POST { locationId, vendor, recipient?, text? } → { recipient, channel, status, smsStatus, error }
//   Skickar en påminnelse direkt (SMS från Macen, annars push) till den som beställer i dag.
//   `text` = texten från rutan, skickas som den är med länken efter. Utan den: den vanliga texten.
//   status "queued" = SMS:et ligger i kön till Macen, och appen följer raden i order_reminders via
//   token (useSendReminder). Kräver inloggad admin.

import { requireAuth } from "./apiAuth.js";
import {
  loadFlowState, loadDay, waitingPairs, peopleFor, aheadNotices, deliverNotice, smsSweep, claimRun, finishRun, extraSendDue,
} from "./orderFlowServer.js";
import { runAutoSend, runExtraSend, notifyAdmins, notifyExtra, notifyMissedReminders, notifyUnreminded, macSmsFollowUp } from "./orderAutoSend.js";
import { inSendRun, planReminderNotices, remindedOnly, reminderRecipients, unremindedPairs, REMINDER_TEXT_MAX, AHEAD_STEP } from "./orderFlow.gen.js";

export async function flowTick(req, res) {
  if (!(await requireAuth(req, res))) return;

  const dry = req.query?.dry === "1";
  const now = dry && req.query?.now ? new Date(String(req.query.now)) : new Date();
  if (Number.isNaN(now.getTime())) return res.status(400).json({ error: "Ogiltig tid i now" });

  try {
    // Några små frågor avgör om något ska göras. De flesta anrop (var 5:e minut) slutar här.
    const state = await loadFlowState(now);
    const { due } = state;
    const result = {
      day: state.day,
      dry,
      remindersEnabled: state.settings.remindersEnabled,
      step: due.run,
      skipped: due.skip,
      notices: [],
      ahead: state.aheadDue ? [] : null,
      sms: [],
      send: null,
      extra: null,
      macSms: null,
      idle: false,
    };

    // SMS från Macen som blev klara (eller aldrig hämtades) sedan förra anropet
    if (state.settings.macSms) {
      result.macSms = await macSmsFollowUp({ dry }).catch(err => ({ error: err.message }));
    }

    if (!dry) for (const step of due.skip) await claimRun(state.day, step, "skipped");
    // Går det fel stoppar det inte påminnelserna. Nästa anrop försöker igen, med samma lås.
    if (!state.sendDue.steps.length) {
      try {
        if (await extraSendDue(state)) {
          result.extra = await runExtraSend(state, { preview: dry });
          if (!dry) result.extra.notified = await notifyExtra(result.extra.results).catch(err => ({ sent: 0, error: err.message }));
        }
      } catch (err) {
        console.error("[order-flow-tick] extra", err);
        result.extra = { error: err.message };
      }
    }
    if (!due.run && !state.aheadDue && !state.sms && !state.sendDue.steps.length) return res.status(200).json({ ...result, idle: !result.extra });

    const ctx = await loadDay(now);
    result.schemaError = ctx.schemaError;

    if (due.run && (dry || await claimRun(ctx.day, due.run))) {
      try {
        const waiting = remindedOnly(waitingPairs(ctx), ctx.sendTimes);
        const notices = planReminderNotices(due.run, waiting, (l, v) => peopleFor(ctx, l, v));
        // Ansvarig ledig och ingen reserv: ingen påminns, backoffice får veta
        const unreminded = unremindedPairs(due.run, waiting, (l, v) => peopleFor(ctx, l, v));
        result.unreminded = unreminded;
        for (const n of notices) result.notices.push(await deliverNotice(ctx, due.run, n, { dry }));
        if (!dry) {
          await notifyMissedReminders(result.notices).catch(err => console.error("[order-flow-tick] missed", err.message));
          await notifyUnreminded(unreminded, ctx.locations, due.run).catch(err => console.error("[order-flow-tick] unreminded", err.message));
          await finishRun(ctx.day, due.run, "done", {
            waiting: waiting.length,
            notices: result.notices.length,
            unreminded: unreminded.length,
            sent: result.notices.filter(n => n.status === "sent").length,
            // Väntar på Macen; order_reminders säger hur det gick
            queued: result.notices.filter(n => n.status === "queued").length,
          });
        }
      } catch (err) {
        if (!dry) await finishRun(ctx.day, due.run, "failed", { error: err.message }).catch(() => {});
        throw err;
      }
    }

    // Dagen före: går det fel (t.ex. schemat) stoppar det inte utskicket nedan
    if (state.aheadDue && (dry || await claimRun(ctx.day, AHEAD_STEP))) {
      try {
        for (const n of await aheadNotices(ctx)) result.ahead.push(await deliverNotice(ctx, AHEAD_STEP, n, { dry }));
        if (!dry) {
          await finishRun(ctx.day, AHEAD_STEP, "done", {
            notices: result.ahead.length,
            sent: result.ahead.filter(n => n.status === "sent").length,
            queued: result.ahead.filter(n => n.status === "queued").length,
          });
        }
      } catch (err) {
        console.error("[order-flow-tick] ahead", err);
        result.ahead = { error: err.message };
        if (!dry) await finishRun(ctx.day, AHEAD_STEP, "failed", { error: err.message }).catch(() => {});
      }
    }

    result.sms = await smsSweep(ctx, { dry });

    // Utskicket: varje steg ('send', och 'send:<id>' per leverantör med egen tid) en gång per dag
    // (order_flow_runs), och varje order × leverantör en gång (order_auto_sends). Är flera steg inne
    // samtidigt blir det ett utskick och en sammanfattning.
    const steps = [];
    for (const step of state.sendDue.steps) if (dry || await claimRun(ctx.day, step)) steps.push(step);
    if (steps.length) {
      const timeOf = new Map(state.sendTimes.map(v => [v.name, v]));
      const include = vendor => inSendRun(steps, timeOf.get(vendor), ctx.day);
      // Bara leverantörer med egen tid: notisen säger vilka den gäller
      const only = steps.includes("send") ? [] : state.sendDue.vendors.filter(include);
      const finish = (status, summary) => Promise.all(steps.map(step => finishRun(ctx.day, step, status, summary)));
      try {
        const missing = waitingPairs(ctx).filter(w => include(w.vendor)).length;
        result.send = await runAutoSend(ctx, { preview: dry, missing, include });
        if (!dry) {
          result.send.notified = await notifyAdmins(result.send.counts, result.send.dryRun, only)
            .catch(err => ({ sent: 0, error: err.message }));
          await finish("done", { dryRun: result.send.dryRun, ...result.send.counts });
        }
      } catch (err) {
        if (!dry) await finish("failed", { error: err.message }).catch(() => {});
        throw err;
      }
    }
    return res.status(200).json(result);
  } catch (err) {
    console.error("[order-flow-tick]", err);
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

export async function sendReminder(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!(await requireAuth(req, res))) return;

  const { locationId, vendor, recipient, text } = req.body ?? {};
  if (typeof locationId !== "string" || typeof vendor !== "string" || !vendor.trim()) {
    return res.status(400).json({ error: "locationId och vendor krävs" });
  }
  if (text != null && (typeof text !== "string" || text.length > REMINDER_TEXT_MAX)) {
    return res.status(400).json({ error: `Texten får vara högst ${REMINDER_TEXT_MAX} tecken` });
  }

  try {
    const ctx = await loadDay(new Date());
    if (!ctx.locationById.has(locationId)) return res.status(404).json({ error: "Okänd butik" });

    const name = typeof recipient === "string" && recipient.trim()
      ? recipient.trim()
      : reminderRecipients("manual", peopleFor(ctx, locationId, vendor))[0]?.name;
    if (!name) return res.status(422).json({ error: "Vet inte vem som beställer i dag" });

    const result = await deliverNotice(ctx, "manual", {
      locationId,
      recipient: name,
      items: [{ vendor, role: "orderer" }],
      text: text?.trim(),
    });
    return res.status(200).json(result);
  } catch (err) {
    console.error("[order-remind]", err);
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}
