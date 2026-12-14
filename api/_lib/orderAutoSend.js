// api/_lib/orderAutoSend.js — automatiskt utskick vid utskickstiden (fas 4).
//
// Öppna ordrar sedan gårdagens utskick mailas till leverantören på samma sätt som Order-knappen:
// samma text (orderEmail), samma edge-funktion (send-email), samma logg (order_send_log) och
// leverantören markeras klar på ordern. Bara e-post. Vad som skickas och vad som hålls kvar räknas
// ut av planAutoSend (src/lib/orderFlow.ts), samma funktion som tavlan visar.
//
// Torrkörning (order_automation_settings.dry_run, på som standard): inget skickas, men allt som
// SKULLE ha skickats sparas i order_auto_sends med ämne och text, och visas på tavlan och i Logg.
//
// Aldrig två gånger: varje order × leverantör får en rad i order_auto_sends (unik per dag) INNAN
// mailet går. Finns raden redan skickas inget. Går något fel mitt i blir raden kvar som
// "sending": hellre ett missat utskick (syns på tavlan) än en dubbelbeställning.

import { sbSelect, sbInsert, sbInsertIgnore, sbUpdate, sbRpc } from "./supabaseAdmin.js";
import { pushTo } from "./orderFlowServer.js";
import {
  autoSendWindowStart, autoSendSummary, findDuplicates, flagOrders, orderEmail, planAutoSend, HISTORY_SIZE,
} from "./orderFlow.gen.js";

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

const num = v => Number(v);

/** Allt utskicket behöver utöver dagens läge: hela ordrarna, leverantörerna, historiken. */
async function loadSendData(ctx) {
  const since = autoSendWindowStart(ctx.settings, ctx.day);
  const tenDaysAgo = new Date(ctx.now.getTime() - 10 * 86_400_000).toISOString();
  const [orders, vendors, lastSends, dismissed] = await Promise.all([
    sbSelect("orders",
      "select=*,location:locations(id,name),items:order_items(*,product:products(*))" +
      `&deleted_at=is.null&status=eq.pending&created_at=gte.${encodeURIComponent(since.toISOString())}`),
    sbSelect("vendors", "select=*"),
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
  return { since, orders, vendors, lastSends, duplicates, qtyFlagged };
}

/** Ordern kan ha skickats för hand medan klockan räknade. Då rör vi den inte. */
async function stillOpen(orderId, vendor) {
  const [o] = await sbSelect("orders", `select=status,deleted_at,done_vendors&id=eq.${orderId}`);
  return !!o && o.status === "pending" && !o.deleted_at && !(o.done_vendors ?? []).includes(vendor);
}

/**
 * Kör utskicket. `preview` (?dry=1 på klockan) räknar bara ut och skriver ingenting alls.
 * `missing` = butik × leverantör som väntas men saknas (till sammanfattningen).
 * Returnerar en rad per order × leverantör och räknarna till sammanfattningen.
 */
export async function runAutoSend(ctx, { preview = false, missing = 0 } = {}) {
  const dryRun = !!ctx.settings.dryRun;
  const data = await loadSendData(ctx);
  const plan = planAutoSend(data);
  const orderById = new Map(data.orders.map(o => [o.id, o]));
  const vendorByName = new Map(data.vendors.map(v => [v.name, v]));

  const results = [];
  const counts = { sent: 0, failed: 0, dry: 0, manual: 0, duplicates: data.duplicates.length, missing };

  for (const d of plan) {
    const order = orderById.get(d.orderId);
    const locationName = order?.location?.name ?? "";
    const base = { day: ctx.day, order_id: d.orderId, location_id: d.locationId, vendor: d.vendor };
    const out = { orderId: d.orderId, location: locationName, vendor: d.vendor };

    if (d.action === "hold") {
      if (d.reason !== "duplicate") counts.manual++;
      results.push({ ...out, status: "held", reason: d.reason });
      if (!preview) await sbInsertIgnore("order_auto_sends", { ...base, status: "held", reason: d.reason }, "day,order_id,vendor");
      continue;
    }

    const mail = orderEmail(locationName, d.vendor, order?.items ?? [], vendorByName.get(d.vendor));
    if (mail.lines === 0) continue;
    const row = { ...base, contact_value: d.email, subject: mail.subject, body: mail.body };

    if (preview) {
      results.push({ ...out, status: dryRun ? "dry" : "would_send", to: d.email, subject: mail.subject });
      if (dryRun) counts.dry++;
      continue;
    }

    if (dryRun) {
      const claimed = await sbInsertIgnore("order_auto_sends", { ...row, status: "dry", finished_at: new Date().toISOString() }, "day,order_id,vendor");
      if (claimed.length) counts.dry++;
      results.push({ ...out, status: claimed.length ? "dry" : "already", to: d.email });
      continue;
    }

    // Låset: raden skrivs innan mailet går. Finns den redan har någon annan anrop tagit den.
    const claimed = await sbInsertIgnore("order_auto_sends", { ...row, status: "sending" }, "day,order_id,vendor");
    if (!claimed.length) { results.push({ ...out, status: "already" }); continue; }
    const id = claimed[0].id;

    if (!await stillOpen(d.orderId, d.vendor)) {
      await sbUpdate("order_auto_sends", `id=eq.${id}`, { status: "held", reason: "done", finished_at: new Date().toISOString() });
      results.push({ ...out, status: "held", reason: "done" });
      continue;
    }

    const sent = await sendOrderEmail({ to: d.email, subject: mail.subject, text: mail.body, bccSubject: mail.bccSubject });
    await sbInsert("order_send_log", {
      vendor_name: d.vendor,
      location_names: locationName ? [locationName] : [],
      channel: "email",
      contact_value: d.email,
      contact_label: d.contactLabel,
      order_ids: [d.orderId],
      subject: mail.subject,
      body: mail.body,
      status: sent.ok ? "sent" : "failed",
      error: sent.ok ? null : sent.error,
      auto: true,
    }).catch(err => console.error("[auto-send] order_send_log", err.message));
    await sbUpdate("order_auto_sends", `id=eq.${id}`, {
      status: sent.ok ? "sent" : "failed",
      error: sent.ok ? null : sent.error,
      finished_at: new Date().toISOString(),
    });
    if (sent.ok) {
      counts.sent++;
      await sbRpc("mark_vendor_sent", { p_order_id: d.orderId, p_vendor: d.vendor })
        .catch(err => console.error("[auto-send] mark_vendor_sent", err.message));
    } else {
      counts.failed++;
    }
    results.push({ ...out, status: sent.ok ? "sent" : "failed", to: d.email, error: sent.ok ? null : sent.error });
  }

  return { dryRun, since: data.since.toISOString(), counts, results };
}

/** Sammanfattningen till backoffice (alla enheter som har notiser på): länkar till tavlan. */
export async function notifyAdmins(counts, dryRun) {
  const subs = await sbSelect("push_subscriptions", "select=id,endpoint,p256dh,auth");
  if (!subs.length) return { sent: 0, error: "Inga notiser påslagna i backoffice" };
  const { title, body } = autoSendSummary(counts, dryRun);
  return pushTo(subs, { kind: "summary", title, body, url: "/admin/orders", tag: "auto-send" }, "push_subscriptions");
}
