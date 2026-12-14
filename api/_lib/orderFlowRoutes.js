// api/_lib/orderFlowRoutes.js — HTTP-delen av beställningsflödet (fas 3).
//
// Ligger i api/new-order.js (?action=...) eftersom Vercel Hobby tillåter högst 12 funktioner.
// vercel.json skriver om de vanliga adresserna hit:
//   /api/order-flow-tick  → flowTick      (pg_cron var 5:e minut, eller admin med ?dry=1)
//   /api/order-remind     → sendReminder  ("Påminn nu" på /admin/orders)
//
// flowTick — klockan bakom "Dagens flöde". Anropas med "Authorization: Bearer <CRON_SECRET>".
//   - Vid påminnelsetiden: push till den som beställer i dag, för varje butik × leverantör som
//     väntas och saknar både order och "ingen beställning".
//   - Vid kontrolltiden: det som fortfarande saknas påminns igen, till ansvarig och reserv.
//   - Varje anrop: SMS till den som inte öppnat sin push inom 30 minuter (om det fortfarande saknas;
//     bara om SMS är påslaget, se SMS_FALLBACK_AVAILABLE).
//   - Vid utskickstiden (fas 4): öppna ordrar skickas till leverantören, ett meddelande per
//     leverantör (mail, eller SMS från Macen), eller i torrkörning sparas vad som skulle ha skickats
//     (api/_lib/orderAutoSend.js). Sedan en sammanfattning till backoffice.
//   - Varje anrop när SMS via Macen är på: notis om SMS som Macen skickat efter sammanfattningen,
//     och SMS som Macen aldrig hämtade markeras som misslyckade (macSmsFollowUp).
//   Varje steg körs högst en gång per dag (order_flow_runs). ?dry=1 räknar ut allt men skickar
//   och skriver inget; ?now=<ISO-tid> (bara med dry) låtsas att klockan är en annan.
//
// sendReminder — POST { locationId, vendor, recipient? } → { recipient, channel, status, smsStatus, error }
//   Skickar en påminnelse direkt (push, annars SMS) till den som beställer i dag. Kräver inloggad admin.

import { requireAuth } from "./apiAuth.js";
import {
  loadFlowState, loadDay, waitingPairs, peopleFor, deliverNotice, smsSweep, claimRun, finishRun,
} from "./orderFlowServer.js";
import { runAutoSend, notifyAdmins, macSmsFollowUp } from "./orderAutoSend.js";
import { planReminderNotices, reminderRecipients } from "./orderFlow.gen.js";

export async function flowTick(req, res) {
  if (!(await requireAuth(req, res))) return;

  const dry = req.query?.dry === "1";
  const now = dry && req.query?.now ? new Date(String(req.query.now)) : new Date();
  if (Number.isNaN(now.getTime())) return res.status(400).json({ error: "Ogiltig tid i now" });

  try {
    // Två små frågor avgör om något ska göras. De flesta anrop (var 5:e minut) slutar här.
    const state = await loadFlowState(now);
    const { due } = state;
    const result = {
      day: state.day,
      dry,
      remindersEnabled: state.settings.remindersEnabled,
      step: due.run,
      skipped: due.skip,
      notices: [],
      sms: [],
      send: null,
      macSms: null,
      idle: false,
    };

    // SMS från Macen som blev klara (eller aldrig hämtades) sedan förra anropet
    if (state.settings.macSms) {
      result.macSms = await macSmsFollowUp({ dry }).catch(err => ({ error: err.message }));
    }

    if (!dry) for (const step of due.skip) await claimRun(state.day, step, "skipped");
    if (!due.run && !state.sms && !state.sendDue) return res.status(200).json({ ...result, idle: true });

    const ctx = await loadDay(now);
    result.schemaError = ctx.schemaError;

    if (due.run && (dry || await claimRun(ctx.day, due.run))) {
      try {
        const waiting = waitingPairs(ctx);
        const notices = planReminderNotices(due.run, waiting, (l, v) => peopleFor(ctx, l, v));
        for (const n of notices) result.notices.push(await deliverNotice(ctx, due.run, n, { dry }));
        if (!dry) {
          await finishRun(ctx.day, due.run, "done", {
            waiting: waiting.length,
            notices: result.notices.length,
            sent: result.notices.filter(n => n.status === "sent").length,
          });
        }
      } catch (err) {
        if (!dry) await finishRun(ctx.day, due.run, "failed", { error: err.message }).catch(() => {});
        throw err;
      }
    }

    result.sms = await smsSweep(ctx, { dry });

    // Utskicket: en gång per dag (order_flow_runs) och per order × leverantör (order_auto_sends)
    if (state.sendDue && (dry || await claimRun(ctx.day, "send"))) {
      try {
        result.send = await runAutoSend(ctx, { preview: dry, missing: waitingPairs(ctx).length });
        if (!dry) {
          result.send.notified = await notifyAdmins(result.send.counts, result.send.dryRun)
            .catch(err => ({ sent: 0, error: err.message }));
          await finishRun(ctx.day, "send", "done", { dryRun: result.send.dryRun, ...result.send.counts });
        }
      } catch (err) {
        if (!dry) await finishRun(ctx.day, "send", "failed", { error: err.message }).catch(() => {});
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

  const { locationId, vendor, recipient } = req.body ?? {};
  if (typeof locationId !== "string" || typeof vendor !== "string" || !vendor.trim()) {
    return res.status(400).json({ error: "locationId och vendor krävs" });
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
    });
    return res.status(200).json(result);
  } catch (err) {
    console.error("[order-remind]", err);
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}
