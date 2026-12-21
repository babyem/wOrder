// api/_lib/orderAutoSend.js — automatiskt utskick vid utskickstiden (fas 4).
//
// Öppna ordrar sedan gårdagens utskick skickas till leverantören: ett meddelande per leverantör,
// även när flera butiker har beställt (groupAutoSends + autoSendMessage, samma text som Express).
// Vad som skickas och vad som hålls kvar räknas ut av planAutoSend (src/lib/orderFlow.ts), samma
// funktion som tavlan visar.
//
//   Mail: edge-funktionen send-email, samma väg som Order-knappen. Loggas i order_send_log och
//         leverantören markeras klar på varje order (mark_vendor_sent gör ordern klar när alla
//         leverantörer är det).
//   SMS:  bara om "SMS via Macen" är påslaget. Servern når inte Macen, så SMS:et läggs i kön
//         mac_sms_jobs och Mac-hjälparen (scripts/mac-sms-helper) hämtar det, skickar via
//         Meddelanden och rapporterar (mac_sms_report gör loggen och markerar klart). Har Macen
//         inte hörts av på MAC_ONLINE_SECONDS köas inget: notisen säger att SMS:et inte gick.
//         Utskicket väntar en stund på Macen så att sammanfattningen kan säga hur det gick;
//         det som inte hunnit bli klart berättar macSmsFollowUp om senare.
//
//   Chefs Culinar: bara om brytaren är på (chefs_auto). Ordern läggs via samma n8n-webhook som
//         knappen på kortet, en per kundnummer och en i taget (n8n håller en inloggning). Svarar
//         de med ordernummer är den lagd, svarar de med fel är den inte det. Kommer inget tydligt
//         svar står raden kvar som "sending" (oklart) och skickas aldrig om av sig själv.
//
// Torrkörning (order_automation_settings.dry_run): inget skickas, men allt som SKULLE ha skickats
// sparas i order_auto_sends med ämne och text, och visas på tavlan och i Logg.
//
// Aldrig två gånger: varje order × leverantör får en rad i order_auto_sends (unik per dag) INNAN
// något skickas. Finns raden redan är ordern inte med. Går något fel mitt i blir raden kvar som
// "sending": hellre ett missat utskick (syns på tavlan) än en dubbelbeställning. En order som
// fick en rad en tidigare dag är inte heller med, även om leverantörens utskickstid flyttats.
//
// Extra utskick (runExtraSend): ordrar som kommer efter leverantörens utskick skickas för sig,
// samma dag, med samma lås och samma kod. Reglerna ligger i planExtraSends. Utöver de vanliga
// spärrarna skickas inget som loggen säger redan är skickat, och en order med varor som butiken
// redan fått skickade i dag hålls kvar.

import { sbSelect, sbInsert, sbInsertIgnore, sbUpdate, sbRpc } from "./supabaseAdmin.js";
import { claimJob, pushTo, reminderFallback, loadTimeOverrides } from "./orderFlowServer.js";
import { idIn, macHelperOnline, waitForMac } from "./macSms.js";
import {
  autoSendMessage, autoSendWindowStart, autoSendSummary, chefsErrorIsUnclear, chefsOrder, readChefsResponse, extraSendSummary, findDuplicates, findRepeats, flagOrders, groupAutoSends, missedReminders, planAutoSend, unremindedSummary,
  planExtraSends, stockholmInstant, withDayOverrides, HISTORY_SIZE,
} from "./orderFlow.gen.js";

/** Så länge utskicket väntar på att Macen ska skicka SMS:en innan sammanfattningen går */
const MAC_WAIT_MS = 35_000;
/** Köat men aldrig hämtat (Macen somnade), eller hämtat men aldrig rapporterat (hjälparen kraschade) */
const QUEUED_EXPIRE_MS = 15 * 60_000;
const SENDING_EXPIRE_MS = 10 * 60_000;

/** Väntan på Chefs Culinar per order, och senast så här långt in i utskicket börjas en ny. Hela
 *  funktionen har 60 s hos Vercel: hellre kvar för hand än avbruten mitt i en beställning. */
const CHEFS_TIMEOUT_MS = 22_000;
const CHEFS_START_LIMIT_MS = 25_000;

const KEY = "day,order_id,vendor";
const isoNow = () => new Date().toISOString();

/** Mailet går via edge-funktionen send-email, precis som när Order-knappen trycks i appen. */
export async function sendOrderEmail({ to, subject, text, bccSubject }) {
  // Samma nyckel som appen använder när Order-knappen trycks (anon), annars service role
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { ok: false, error: "SUPABASE_URL / SUPABASE_ANON_KEY saknas" };
  try {
    const res = await fetch(`${url}/functions/v1/send-email`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ to, subject, text, bccSubject }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.error) {
      const e = data?.error;
      const msg = typeof e === "string" ? e : e?.message ?? e?.name ?? (e ? JSON.stringify(e) : `send-email ${res.status}`);
      return { ok: false, error: String(msg).slice(0, 300) };
    }
    return { ok: true, id: data?.id ?? null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Lägger en order hos Chefs Culinar via n8n. `state`: 'sent' = de gav ett ordernummer,
 * 'failed' = säkert inte lagd, 'unclear' = inget tydligt svar, ordern kan vara lagd.
 */
export async function placeChefsOrder(payload, timeoutMs = CHEFS_TIMEOUT_MS) {
  const url = process.env.N8N_CHEFSCULINAR_WEBHOOK || process.env.VITE_N8N_CHEFSCULINAR_WEBHOOK;
  if (!url) return { state: "failed", error: "Webhooken till Chefs Culinar saknas på servern" };
  let res, body;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    body = await res.json().catch(() => null);
  } catch (err) {
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    return { state: "unclear", error: timedOut ? "Chefs Culinar svarade inte i tid" : `Ingen kontakt med Chefs Culinar: ${err?.message ?? err}` };
  }
  const { orderNumber, total, error } = readChefsResponse(body);
  if (error) return { state: chefsErrorIsUnclear(error) ? "unclear" : "failed", error: error.slice(0, 300) };
  if (orderNumber) return { state: "sent", orderNumber, total };
  // 404 = webhooken är inte påslagen i n8n: inget har körts
  if (res.status === 404) return { state: "failed", error: "Webhooken till Chefs Culinar är inte påslagen i n8n" };
  return { state: "unclear", error: `Inget ordernummer från Chefs Culinar (svar ${res.status})` };
}

/** Ordrar som någon försökt lägga hos Chefs Culinar för hand: de kan vara lagda, så rör dem inte. */
async function chefsTried(filter) {
  const rows = await sbSelect("order_send_log", `select=order_ids&channel=eq.chefs&auto=is.false&${filter}`);
  return new Set(rows.flatMap(r => r.order_ids));
}

const num = v => Number(v);

/**
 * Det extra utskicket behöver också veta vad som redan har gått i dag: varor som skickats till
 * butiken (repeats) och ordrar som loggen säger är skickade (sent). Går det inte att läsa avbryts
 * utskicket, hellre det än en dubbelbeställning.
 */
async function loadSentToday(ctx, orders) {
  if (!orders.length) return { repeats: new Set(), sent: new Set() };
  const dayStart = encodeURIComponent(stockholmInstant(ctx.day, "00:00").toISOString());
  const [todays, log] = await Promise.all([
    sbSelect("orders",
      "select=id,location_id,status,created_at,deleted_at,done_vendors,no_order_vendor," +
      "items:order_items(product_id,quantity,vendor_override,unit_override,notify_excluded,product:products(name,unit,vendor))" +
      `&deleted_at=is.null&created_at=gte.${dayStart}`),
    sbSelect("order_send_log", `select=vendor_name,order_ids&status=eq.sent&order_ids=ov.{${orders.map(o => o.id).join(",")}}`),
  ]);
  return {
    repeats: new Set(findRepeats(todays).keys()),
    sent: new Set(log.flatMap(e => e.order_ids.map(id => `${id}|${e.vendor_name}`))),
  };
}

/** Allt utskicket behöver utöver dagens läge: hela ordrarna, leverantörerna, historiken. */
async function loadSendData(ctx, { extra = false } = {}) {
  const tenDaysAgo = new Date(ctx.now.getTime() - 10 * 86_400_000).toISOString();
  // Fönstret börjar vid gårdagens utskick, och det kan ha varit olika för olika leverantörer
  // Med dagens avvikande tider (en butiks "beställ senast" flyttar hela leverantörens utskick)
  const [vendorRows, dayOverrides] = await Promise.all([sbSelect("vendors", "select=*"), loadTimeOverrides(ctx.day)]);
  const vendors = withDayOverrides(vendorRows, dayOverrides);
  const vendorByName = new Map(vendors.map(v => [v.name, v]));
  const since = vendor => autoSendWindowStart(ctx.settings, ctx.day, vendorByName.get(vendor));
  const earliest = new Date(Math.min(since(null).getTime(), ...vendors.map(v => since(v.name).getTime())));
  const [orders, lastSends, dismissed] = await Promise.all([
    sbSelect("orders",
      "select=*,location:locations(id,name,chefsculinar_customer_id),items:order_items(*,product:products(*))" +
      `&deleted_at=is.null&status=eq.pending&created_at=gte.${encodeURIComponent(earliest.toISOString())}`),
    sbRpc("vendor_last_sends"),
    sbSelect("order_duplicate_dismissals", `select=group_key&created_at=gte.${encodeURIComponent(tenDaysAgo)}`),
  ]);

  // "Ovanligt antal": samma bedömning som tavlan (standardkänslighet)
  const ids = orders.filter(o => !o.no_order_vendor && o.items?.length).map(o => o.id);
  const history = ids.length
    ? (await sbRpc("order_item_history", { p_order_ids: ids, p_limit: HISTORY_SIZE }).catch(() => [])).map(r => ({
        ...r,
        hist_qty: (r.hist_qty ?? []).map(num),
        hist_at: r.hist_at ?? [],
        peers: (r.peers ?? []).map(p => ({ qty: num(p.qty), usual: p.usual == null ? null : num(p.usual) })),
      }))
    : [];
  const qtyFlagged = new Set(flagOrders(orders, history, "normal").map(f => `${f.orderId}|${f.vendor}`));
  const duplicates = findDuplicates(orders, new Set(dismissed.map(d => d.group_key)));
  // Var ordern med i ett utskick en tidigare dag (även kvarhållen eller oklar) skickas den inte nu.
  // Det extra utskicket kommer efter dagens, så där räknas även dagens rader.
  const earlier = orders.length
    ? await sbSelect("order_auto_sends", `select=order_id,vendor&day=${extra ? "lte" : "lt"}.${ctx.day}&order_id=in.(${orders.map(o => o.id).join(",")})`)
    : [];
  const handled = new Set(earlier.map(r => `${r.order_id}|${r.vendor}`));
  // Går det inte att läsa vilka som provats för hand (null) beställs inget från Chefs Culinar nu
  const tried = ctx.settings.chefsAuto
    ? await chefsTried(`sent_at=gte.${encodeURIComponent(earliest.toISOString())}`).catch(() => null)
    : null;
  const sentToday = extra ? await loadSentToday(ctx, orders) : {};
  return { since, earliest, handled, orders, vendors, lastSends, duplicates, qtyFlagged, tried, ...sentToday };
}

const planFlags = (ctx, data) => ({ macSms: !!ctx.settings.macSms, chefs: !!ctx.settings.chefsAuto && !!data.tried });

/** Det extra utskickets plan, även för det som inte är inne än (notisen om en ny order visar den). */
export async function extraPlan(ctx) {
  const data = await loadSendData(ctx, { extra: true });
  return { data, plan: planExtraSends({ ...data, ...planFlags(ctx, data) }, ctx) };
}

/** Ordern kan ha skickats för hand medan klockan räknade. Då rör vi den inte. */
async function stillOpen(orderId, vendor) {
  const [o] = await sbSelect("orders", `select=status,deleted_at,done_vendors&id=eq.${orderId}`);
  return !!o && o.status === "pending" && !o.deleted_at && !(o.done_vendors ?? []).includes(vendor);
}

/**
 * Kör utskicket. `preview` (?dry=1 på klockan) räknar bara ut och skriver ingenting alls.
 * `missing` = butik × leverantör som väntas men saknas (till sammanfattningen).
 * `include` = vilka leverantörer utskicket gäller (egna utskickstider); utelämnad = alla.
 * Returnerar ett resultat per meddelande (och per kvarhållen order) och räknarna till sammanfattningen.
 */
export async function runAutoSend(ctx, { include, ...opts } = {}) {
  const data = await loadSendData(ctx);
  return sendPlan(ctx, data, planAutoSend({ ...data, include, ...planFlags(ctx, data) }), opts);
}

/**
 * Det extra utskicket: ordrar som kommit efter leverantörens utskick i dag och väntat klart.
 * `ctx` = { day, now, settings, runs } (loadFlowState), inget annat av dagens läge behövs.
 */
export async function runExtraSend(ctx, opts = {}) {
  const { data, plan } = await extraPlan(ctx);
  return sendPlan(ctx, data, plan.filter(d => d.at <= ctx.now), opts);
}

/** Skickar planen: en rad per order × leverantör som lås, sedan ett meddelande per leverantör. */
async function sendPlan(ctx, data, plan, { preview = false, missing = 0, macWaitMs = MAC_WAIT_MS } = {}) {
  const dryRun = !!ctx.settings.dryRun;
  const started = Date.now();
  const orderById = new Map(data.orders.map(o => [o.id, o]));
  const vendorByName = new Map(data.vendors.map(v => [v.name, v]));
  // Butikerna i texten i samma ordning som kolumnerna på tavlan (bokstavsordning)
  const rank = Object.fromEntries(
    [...new Set(data.orders.map(o => o.location?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, "sv")).map((n, i) => [n, i]),
  );

  const results = [];
  // Dubblettgrupper som hålls kvar i just det här utskicket
  const heldDup = new Set(plan.filter(d => d.reason === "duplicate").map(d => `${d.orderId}|${d.vendor}`));
  const duplicates = data.duplicates.filter(g => g.orderIds.some(id => heldDup.has(`${id}|${g.vendor}`))).length;
  const counts = { sent: 0, failed: 0, dry: 0, manual: 0, duplicates, missing, smsWaiting: 0, macOff: [], unclear: [] };
  const where = d => orderById.get(d.orderId)?.location?.name ?? "";
  const base = d => ({ day: ctx.day, order_id: d.orderId, location_id: d.locationId, vendor: d.vendor });

  for (const d of plan) {
    if (d.action !== "hold") continue;
    if (d.reason !== "duplicate") counts.manual++;
    results.push({ orderId: d.orderId, location: where(d), vendor: d.vendor, status: "held", reason: d.reason });
    if (!preview) await sbInsertIgnore("order_auto_sends", { ...base(d), status: "held", reason: d.reason }, KEY);
  }

  // Chefs Culinar sist: mailen är iväg och Macen hämtar sina SMS medan de svarar
  const groups = groupAutoSends(plan).sort((a, b) => Number(a.channel === "chefs") - Number(b.channel === "chefs"));
  const compose = (g, ids) => {
    const orders = ids.map(id => orderById.get(id));
    return g.channel === "chefs" ? chefsOrder(g.vendor, orders) : autoSendMessage(g.vendor, orders, vendorByName.get(g.vendor), rank);
  };
  const macOnline = groups.some(g => g.channel === "sms") ? await macHelperOnline() : false;
  const queued = [];
  let queuedAt = 0;

  for (const g of groups) {
    const out = { vendor: g.vendor, channel: g.channel, to: g.contact };

    // Macen är av: SMS:et skickas inte, och sammanfattningen säger det
    if (g.channel === "sms" && !macOnline) {
      counts.macOff.push(g.vendor);
      for (const d of g.decisions) {
        results.push({ ...out, orderIds: [d.orderId], location: where(d), status: "held", reason: "mac_off" });
        if (!preview) {
          await sbInsertIgnore("order_auto_sends",
            { ...base(d), channel: "sms", contact_value: g.contact, status: "held", reason: "mac_off" }, KEY);
        }
      }
      continue;
    }

    if (preview) {
      const msg = compose(g, g.decisions.map(d => d.orderId));
      if (!msg.lines) continue;
      results.push({ ...out, orderIds: g.decisions.map(d => d.orderId), status: dryRun ? "dry" : "would_send", subject: msg.subject });
      if (dryRun) counts.dry++;
      continue;
    }

    if (g.channel === "chefs" && !dryRun && Date.now() - started > CHEFS_START_LIMIT_MS) {
      for (const d of g.decisions) {
        counts.manual++;
        results.push({ ...out, orderIds: [d.orderId], location: where(d), status: "held", reason: "no_time" });
        await sbInsertIgnore("order_auto_sends",
          { ...base(d), channel: "chefs", contact_value: g.contact, status: "held", reason: "no_time" }, KEY);
      }
      continue;
    }

    // Låset: en rad per order × leverantör innan något skickas. Finns den redan är ordern inte med.
    const status = dryRun ? "dry" : g.channel === "sms" ? "queued" : "sending";
    const claimed = [];
    for (const d of g.decisions) {
      const rows = await sbInsertIgnore("order_auto_sends",
        { ...base(d), channel: g.channel, contact_value: g.contact, status }, KEY);
      if (!rows.length) { results.push({ ...out, orderIds: [d.orderId], status: "already" }); continue; }
      if (!dryRun && !await stillOpen(d.orderId, g.vendor)) {
        await sbUpdate("order_auto_sends", `id=eq.${rows[0].id}`, { status: "held", reason: "done", finished_at: isoNow() });
        results.push({ ...out, orderIds: [d.orderId], status: "held", reason: "done" });
        continue;
      }
      claimed.push({ d, id: rows[0].id });
    }
    if (!claimed.length) continue;

    const rowIds = claimed.map(c => c.id);
    const orderIds = claimed.map(c => c.d.orderId);
    const msg = compose(g, orderIds);
    const sentOut = { ...out, orderIds, locations: msg.locations, subject: msg.subject };

    if (dryRun) {
      await sbUpdate("order_auto_sends", idIn(rowIds), { subject: msg.subject, body: msg.body, finished_at: isoNow() });
      counts.dry++;
      results.push({ ...sentOut, status: "dry" });
      continue;
    }

    if (g.channel === "sms") {
      await sbUpdate("order_auto_sends", idIn(rowIds), { body: msg.body });
      const [job] = await sbInsert("mac_sms_jobs", {
        day: ctx.day,
        vendor: g.vendor,
        phone: g.contact,
        contact_label: g.contactLabel,
        body: msg.body,
        order_ids: orderIds,
        location_names: msg.locations,
        auto_send_ids: rowIds,
      });
      queued.push({ id: job.id, out: sentOut });
      queuedAt ||= Date.now();
      continue;
    }

    if (g.channel === "chefs") {
      await sbUpdate("order_auto_sends", idIn(rowIds), { subject: msg.subject, body: msg.body });
      // Någon tryckte på knappen medan mailen gick i väg: låt den beställningen gälla
      const busy = await chefsTried(`order_ids=ov.{${orderIds.join(",")}}`).catch(() => new Set(orderIds));
      if (busy.size) {
        await sbUpdate("order_auto_sends", idIn(rowIds), { status: "held", reason: "tried", finished_at: isoNow() });
        counts.manual += orderIds.length;
        results.push({ ...sentOut, status: "held", reason: "tried" });
        continue;
      }
      const placed = await placeChefsOrder(msg.payload);
      const ok = placed.state === "sent";
      const subject = ok ? `Order #${placed.orderNumber}${placed.total ? ` · ${placed.total} kr` : ""}` : msg.subject;
      const error = ok ? null : placed.state === "unclear" ? `Oklart om ordern är lagd. ${placed.error}` : placed.error;
      await sbUpdate("order_auto_sends", idIn(rowIds), {
        // Oklart: raden står kvar som "sending", kortet säger att man ska kolla hos leverantören
        status: placed.state === "unclear" ? "sending" : placed.state,
        subject, error, finished_at: isoNow(),
      });
      await sbInsert("order_send_log", {
        vendor_name: g.vendor, location_names: msg.locations, channel: "chefs", contact_value: g.contact,
        contact_label: null, order_ids: orderIds, subject, body: msg.body,
        status: ok ? "sent" : "failed", error, auto: true,
      }).catch(err => console.error("[auto-send] order_send_log", err.message));
      if (ok) {
        counts.sent++;
        for (const orderId of orderIds) {
          await sbRpc("mark_vendor_sent", { p_order_id: orderId, p_vendor: g.vendor })
            .catch(err => console.error("[auto-send] mark_vendor_sent", err.message));
        }
      } else if (placed.state === "unclear") counts.unclear.push(g.vendor);
      else counts.failed++;
      results.push({ ...sentOut, subject, status: placed.state, error });
      continue;
    }

    const sent = await sendOrderEmail({ to: g.contact, subject: msg.subject, text: msg.body, bccSubject: msg.bccSubject });
    await sbInsert("order_send_log", {
      vendor_name: g.vendor,
      location_names: msg.locations,
      channel: "email",
      contact_value: g.contact,
      contact_label: g.contactLabel,
      order_ids: orderIds,
      subject: msg.subject,
      body: msg.body,
      status: sent.ok ? "sent" : "failed",
      error: sent.ok ? null : sent.error,
      auto: true,
    }).catch(err => console.error("[auto-send] order_send_log", err.message));
    await sbUpdate("order_auto_sends", idIn(rowIds), {
      status: sent.ok ? "sent" : "failed",
      subject: msg.subject,
      body: msg.body,
      error: sent.ok ? null : sent.error,
      finished_at: isoNow(),
    });
    if (sent.ok) {
      counts.sent++;
      for (const orderId of orderIds) {
        await sbRpc("mark_vendor_sent", { p_order_id: orderId, p_vendor: g.vendor })
          .catch(err => console.error("[auto-send] mark_vendor_sent", err.message));
      }
    } else {
      counts.failed++;
    }
    results.push({ ...sentOut, status: sent.ok ? "sent" : "failed", error: sent.ok ? null : sent.error });
  }

  // SMS:en: vänta en stund på Macen så att sammanfattningen kan säga hur det gick
  if (queued.length) {
    const jobs = await waitForMac(queued.map(q => q.id), macWaitMs - (Date.now() - queuedAt)).catch(() => []);
    const byId = new Map(jobs.map(j => [j.id, j]));
    const reported = [];
    for (const q of queued) {
      const j = byId.get(q.id);
      if (j?.status === "sent") { counts.sent++; reported.push(j.id); }
      else if (j?.status === "failed") { counts.failed++; reported.push(j.id); }
      else counts.smsWaiting++;
      results.push({ ...q.out, status: j?.status === "sent" || j?.status === "failed" ? j.status : "queued", error: j?.error ?? null, service: j?.service ?? null });
    }
    if (reported.length) await sbUpdate("mac_sms_jobs", idIn(reported), { notified_at: isoNow() }).catch(() => {});
  }

  return { dryRun, since: data.earliest.toISOString(), counts, results };
}

/**
 * Sammanfattningen till backoffice (alla enheter som har notiser på): länkar till tavlan.
 * `vendors` = utskicket gällde bara de här leverantörerna (egen tid). Hände ingenting och saknas
 * ingenting skickas då ingen notis.
 */
export async function notifyAdmins(counts, dryRun, vendors = []) {
  const { sent, failed, dry, manual, duplicates, missing, smsWaiting, macOff, unclear } = counts;
  if (vendors.length && !(sent + failed + dry + manual + duplicates + missing + smsWaiting + macOff.length + unclear.length)) {
    return { sent: 0, skipped: true };
  }
  const subs = await sbSelect("push_subscriptions", "select=id,endpoint,p256dh,auth");
  if (!subs.length) return { sent: 0, error: "Inga notiser påslagna i backoffice" };
  const { title, body } = autoSendSummary(counts, dryRun, vendors);
  // Egen tagg per leverantör: kvällens notis ska inte ersätta en tidigare
  const tag = vendors.length ? `auto-send-${vendors.join("-")}` : "auto-send";
  return pushTo(subs, { kind: "summary", title, body, url: "/admin/orders", tag }, "push_subscriptions");
}

/** Påminnelser som ingen fick (Macen av, inget nummer, inga notiser i mobilen): en notis till backoffice. */
export async function notifyMissedReminders(notices) {
  const summary = missedReminders(notices);
  if (!summary) return { sent: 0, skipped: true };
  const subs = await sbSelect("push_subscriptions", "select=id,endpoint,p256dh,auth");
  if (!subs.length) return { sent: 0, error: "Inga notiser påslagna i backoffice" };
  return pushTo(subs, { kind: "summary", ...summary, url: "/admin/orders", tag: "missed-reminders" }, "push_subscriptions");
}

/** Det som saknas men som ingen påminns om (ansvarig ledig och ingen reserv): en notis till backoffice. */
export async function notifyUnreminded(pairs, locations, step) {
  const names = new Map(locations.map(l => [l.id, l.name]));
  const summary = unremindedSummary(pairs, id => names.get(id) ?? "Okänd butik");
  if (!summary) return { sent: 0, skipped: true };
  const subs = await sbSelect("push_subscriptions", "select=id,endpoint,p256dh,auth");
  if (!subs.length) return { sent: 0, error: "Inga notiser påslagna i backoffice" };
  return pushTo(subs, { kind: "summary", ...summary, url: "/admin/orders", tag: `unreminded-${step}` }, "push_subscriptions");
}

/** Notisen efter ett extra utskick. Inget att berätta (t.ex. bara Tingstad för hand): ingen notis. */
export async function notifyExtra(results) {
  const summary = extraSendSummary(results);
  if (!summary) return { sent: 0, skipped: true };
  const subs = await sbSelect("push_subscriptions", "select=id,endpoint,p256dh,auth");
  if (!subs.length) return { sent: 0, error: "Inga notiser påslagna i backoffice" };
  // Egen tagg per klockslag, så att nästa extra utskick inte ersätter en notis du inte läst
  return pushTo(subs, { kind: "summary", ...summary, url: "/admin/orders", tag: `auto-send-extra-${Date.now()}` }, "push_subscriptions");
}

/**
 * Varje klockslag (var 5:e minut) när SMS via Macen är påslaget: SMS som blivit klara efter
 * sammanfattningen får en egen notis, och jobb som Macen aldrig hämtade eller aldrig svarade på
 * markeras som misslyckade (raden på tavlan och loggen säger det, ordern skickas för hand).
 * Påminnelser till personalen ligger i samma kö: de som gick fram nämns inte, och de som inte
 * gick provas som push i mobilen innan backoffice får veta det. En fråga när inget väntar.
 */
export async function macSmsFollowUp({ dry = false, now = Date.now() } = {}) {
  const jobs = await sbSelect("mac_sms_jobs",
    "select=id,kind,reminder_token,vendor,phone,contact_label,body,order_ids,location_names,auto_send_ids,status,error,created_at,claimed_at" +
    "&notified_at=is.null&order=created_at");
  if (!jobs.length) return { reported: 0 };

  const report = [];
  for (const j of jobs) {
    if (j.status === "sent" || j.status === "failed") { report.push(j); continue; }
    const neverFetched = j.status === "queued" && now - new Date(j.created_at).getTime() > QUEUED_EXPIRE_MS;
    const noAnswer = j.status === "sending" && now - new Date(j.claimed_at ?? j.created_at).getTime() > SENDING_EXPIRE_MS;
    if (!neverFetched && !noAnswer) continue;
    const error = neverFetched
      ? "Macen hämtade aldrig SMS:et (av eller i viloläge)"
      : "Macen svarade aldrig. Kolla i Meddelanden om SMS:et gick iväg innan du skickar igen";
    if (dry) { report.push({ ...j, status: "failed", error }); continue; }
    // Bara om läget är detsamma: hann Macen svara under tiden gäller dess svar
    const changed = await sbUpdate("mac_sms_jobs", `id=eq.${j.id}&status=eq.${j.status}`, { status: "failed", error, finished_at: isoNow() });
    if (!changed.length) continue;
    if (j.kind === "reminder") { report.push({ ...j, status: "failed", error }); continue; }
    if (j.auto_send_ids?.length) {
      await sbUpdate("order_auto_sends", idIn(j.auto_send_ids), { status: "failed", error, finished_at: isoNow() }).catch(() => {});
    }
    await sbInsert("order_send_log", {
      vendor_name: j.vendor, location_names: j.location_names ?? [], channel: "sms", contact_value: j.phone,
      contact_label: j.contact_label, order_ids: j.order_ids ?? [], body: j.body, status: "failed", error, auto: true,
    }).catch(err => console.error("[auto-send] order_send_log", err.message));
    report.push({ ...j, status: "failed", error });
  }
  if (!report.length || dry) return { reported: report.length, dry };

  const sent = report.filter(j => j.status === "sent" && j.kind !== "reminder").map(j => j.vendor);
  const failed = report.filter(j => j.status === "failed" && j.kind !== "reminder");
  const missed = [];
  for (const j of report) {
    if (j.kind !== "reminder" || j.status !== "failed" || !await claimJob(j.id)) continue;
    const r = await reminderFallback(j).catch(err => ({ ok: false, recipient: j.contact_label, error: err.message }));
    if (!r.ok) missed.push(`Påminnelsen till ${r.recipient ?? "personalen"} (${j.vendor})`);
  }
  if (!sent.length && !failed.length && !missed.length) {
    await sbUpdate("mac_sms_jobs", idIn(report.map(j => j.id)), { notified_at: isoNow() });
    return { reported: report.length };
  }
  const title = failed.length || missed.length ? "SMS från Macen: något gick inte iväg" : "SMS från Macen skickade";
  const body = [
    sent.length > 0 && `Skickat till ${sent.join(", ")}`,
    ...failed.map(j => `${j.vendor}: skickades inte${j.error ? ` (${j.error})` : ""}`),
    ...missed.map(m => `${m} gick inte fram`),
  ].filter(Boolean).join(" · ");
  const subs = await sbSelect("push_subscriptions", "select=id,endpoint,p256dh,auth");
  const pushed = subs.length
    ? await pushTo(subs, { kind: "summary", title, body, url: "/admin/orders", tag: "auto-send-sms" }, "push_subscriptions")
        .catch(err => ({ sent: 0, error: err.message }))
    : { sent: 0, error: "Inga notiser påslagna i backoffice" };
  await sbUpdate("mac_sms_jobs", idIn(report.map(j => j.id)), { notified_at: isoNow() });
  return { reported: report.length, pushed };
}
