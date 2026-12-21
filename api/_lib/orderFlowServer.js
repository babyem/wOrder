// api/_lib/orderFlowServer.js — påminnelserna på servern (fas 3).
// Hämtar dagens läge (samma data som tavlan på /admin/orders), räknar ut vad som väntar med
// samma logik som appen (orderFlow.gen.js, byggd ur src/lib/orderFlow.ts) och skickar SMS från
// Macen (när den är på och personen har ett nummer) eller push. Används av api/_lib/orderFlowRoutes.js (schemalagt tick och "Påminn nu").

import { randomUUID } from "node:crypto";
import webpush from "web-push";
import { sbSelect, sbInsert, sbInsertIgnore, sbUpdate, sbDelete, sbRpc } from "./supabaseAdmin.js";
import { sendSms, smsConfigured } from "./elks.js";
import { macHelperOnline } from "./macSms.js";
import {
  DEFAULT_FLOW_SETTINGS, stockholmDay, resolveExpectations, buildColumns, pickOrderer, responsibleFor,
  resolveRestaurant, reminderText, reminderTitle, reminderSms, reminderTextFromSms, reminderDeadline, reminderPath, toE164, findByName, smsFallbackDue,
  SMS_FALLBACK_AVAILABLE, dueReminderStep, dueSends, planExtraSends, stockholmInstant,
  dueAheadStep, planAheadNotices, orderedAhead, remindedOnly, addDays, withDayOverrides, expandDeviations,
} from "./orderFlow.gen.js";

const APP_URL = (process.env.PUBLIC_APP_URL || "https://worder.woso.se").replace(/\/$/, "");

// ── Läsa dagens läge ───────────────────────────────────────────────────────────

export function settingsFromRow(r) {
  if (!r) return { ...DEFAULT_FLOW_SETTINGS, timesChangedAt: null };
  return {
    weekday: { remind: r.weekday_remind, check: r.weekday_check, send: r.weekday_send },
    weekend: { remind: r.weekend_remind, check: r.weekend_check, send: r.weekend_send },
    boardOverview: r.board_overview,
    remindersEnabled: r.reminders_enabled,
    autoSend: r.auto_send,
    dryRun: r.dry_run,
    smsFallback: r.sms_fallback ?? false,
    macSms: r.mac_sms ?? false,
    chefsAuto: r.chefs_auto ?? false,
    reminderTexts: { sv: r.reminder_text_sv ?? null, vi: r.reminder_text_vi ?? null },
    timesChangedAt: r.times_changed_at ?? null,
  };
}

/**
 * Avvikande dagar per butik och leverantör (order_day_overrides, migration 058), från i går
 * (gårdagens tid avgör var dagens utskick börjar) och framåt. Går de inte att läsa avbryts
 * anropet: annars hade en dag med "ingen beställning" gett en påminnelse ändå.
 */
export const loadDayOverrides = day =>
  sbSelect("order_day_overrides", `select=location_id,vendor,day,kind,order_by,updated_at&day=gte.${addDays(day, -1)}`);

/** Avvikande dagar för hela verksamheter (location_deviations, migration 060), samma fönster och samma regel vid fel. */
const loadDeviations = day =>
  sbSelect("location_deviations", `select=location_ids,from_day,to_day,kind,order_by,order_before,updated_at&to_day=gte.${addDays(day, -1)}`);

const expectConfigsFrom = rows => rows.map(c => ({
  locationId: c.location_id, vendor: c.vendor, mode: c.mode, weekdays: c.weekdays ?? [],
  responsibleId: c.responsible_id, reserveId: c.reserve_id,
}));

/**
 * Avvikelserna som styr leverantörernas tider i går och i dag. En verksamhets "beställ senast"
 * gäller det som brukar beställas den dagen, så historiken hämtas, men bara när en sådan dag finns.
 */
export async function loadTimeOverrides(day) {
  const [overrides, deviations] = await Promise.all([loadDayOverrides(day), loadDeviations(day)]);
  const days = [addDays(day, -1), day];
  if (!deviations.some(d => d.kind === "time" && days.some(x => d.from_day <= x && d.to_day >= x))) return overrides;
  const [activity, configs] = await Promise.all([
    sbRpc("order_activity", { p_weeks: 12 }),
    sbSelect("order_expectations", "select=location_id,vendor,mode,weekdays,responsible_id,reserve_id"),
  ]);
  return expandDeviations(deviations, overrides, activity, expectConfigsFrom(configs), days);
}

/** 46elks, inte Macen: SMS går bara om funktionen finns (flaggan), är påslagen i Settings och 46elks är inställt. */
export function smsEnabled(settings) {
  return SMS_FALLBACK_AVAILABLE && !!settings.smsFallback && smsConfigured();
}

/**
 * Det lilla som behövs för att avgöra om klockan har något att göra: inställningarna, dagens
 * körda steg, leverantörernas tider och avvikande dagar (fem små frågor). Resten (loadDay) hämtas
 * bara när ett steg faktiskt ska köras. Går tiderna inte att läsa avbryts anropet: annars hade
 * en leverantör med egen tid kunnat följa med i det vanliga utskicket.
 */
export async function loadFlowState(now = new Date()) {
  const day = stockholmDay(now);
  const [settingsRows, runs, vendorRows, dayOverrides] = await Promise.all([
    sbSelect("order_automation_settings", "select=*&id=eq.1"),
    sbSelect("order_flow_runs", `select=step,status,started_at&day=eq.${day}`),
    sbSelect("vendors",
      "select=id,name,send_weekday,send_weekend,send_changed_at,last_weekday,last_weekend,extra_minutes"),
    loadTimeOverrides(day),
  ]);
  // Leverantörernas tider med dagens avvikelser inräknade
  const sendTimes = withDayOverrides(vendorRows, dayOverrides);
  const settings = settingsFromRow(settingsRows[0]);
  const handled = new Set(runs.map(r => r.step));
  const due = dueReminderStep(settings, now, handled, settings.timesChangedAt);
  const sendDue = dueSends(settings, now, handled, settings.timesChangedAt, sendTimes);
  const aheadDue = dueAheadStep(settings, now, handled, settings.timesChangedAt);
  return { day, now, settings, runs: sendRuns(runs), due, aheadDue, sendDue, sendTimes, sms: smsEnabled(settings) };
}

/** Dagens gjorda utskick: steg → när det kördes. Ett utskick som avbröts räknas inte. */
export const sendRuns = runs => new Map(
  runs.filter(r => r.status === "done" && /^send(:|$)/.test(r.step)).map(r => [r.step, r.started_at ?? null]));

/**
 * Har det kommit en order efter leverantörens utskick som väntat klart? Två små frågor, och bara
 * när något utskick är gjort i dag. Frågar inte om ordern får skickas: det avgör runExtraSend.
 */
export async function extraSendDue({ day, now, settings, runs, sendTimes }) {
  if (!settings.autoSend || !runs.size) return false;
  const dayStart = encodeURIComponent(stockholmInstant(day, "00:00").toISOString());
  const [orders, rows] = await Promise.all([
    sbSelect("orders",
      "select=id,location_id,status,created_at,deleted_at,done_vendors,no_order_vendor,is_merged," +
      "items:order_items(product_id,quantity,vendor_override,notify_excluded,product:products(vendor))" +
      `&deleted_at=is.null&status=eq.pending&created_at=gte.${dayStart}`),
    sbSelect("order_auto_sends", `select=order_id,vendor&day=eq.${day}`),
  ]);
  return planExtraSends({
    orders, handled: new Set(rows.map(r => `${r.order_id}|${r.vendor}`)), vendors: sendTimes, lastSends: [],
    duplicates: [], qtyFlagged: new Set(), repeats: new Set(), sent: new Set(),
  }, { settings, now, runs }).some(d => d.at <= now);
}

// Schema-appen (PersonalKollen) läses bara, med anon-nyckeln: dagens pass, restaurangerna och
// personalens telefonnummer. null = schemat går inte att läsa (då gäller ansvarig/historiken).
async function loadSchemaDay(day) {
  const url = process.env.SCHEMA_SUPABASE_URL || process.env.VITE_SCHEMA_SUPABASE_URL;
  const key = process.env.SCHEMA_SUPABASE_ANON_KEY || process.env.VITE_SCHEMA_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  const get = async path => {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!res.ok) throw new Error(`Schema ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  };
  const [shifts, restaurants, people] = await Promise.all([
    get(`shifts?select=restaurant_id,start_time,end_time,employees(name)&date=eq.${day}&employee_id=not.is.null`),
    get("restaurants?select=id,name"),
    get("employees?select=name,phone").catch(() => []),
  ]);
  const byRestaurant = new Map();
  for (const s of shifts) {
    const emp = Array.isArray(s.employees) ? s.employees[0] : s.employees;
    if (!emp?.name) continue;
    const rows = byRestaurant.get(s.restaurant_id) ?? [];
    rows.push({ name: emp.name, start: String(s.start_time).slice(0, 5), end: String(s.end_time).slice(0, 5) });
    byRestaurant.set(s.restaurant_id, rows);
  }
  return { restaurants, byRestaurant, people: people.filter(p => p?.name) };
}

/** Allt som behövs för att räkna ut och skicka dagens påminnelser. */
export async function loadDay(now = new Date()) {
  const day = stockholmDay(now);
  const since = encodeURIComponent(new Date(now.getTime() - 36 * 3600_000).toISOString());
  const [
    settingsRows, locations, employees, contacts, subs, activity, configs, locSettings, orderers, orders, gaps, runs, vendorRows, aheadRows, pairOverrides, deviations,
  ] = await Promise.all([
    sbSelect("order_automation_settings", "select=*&id=eq.1"),
    sbSelect("locations", "select=id,name&order=name"),
    sbSelect("employees", "select=id,name,active,location_id,employee_locations(location_id)"),
    sbSelect("employee_contacts", "select=employee_id,phone,language"),
    sbSelect("staff_push_subscriptions", "select=id,employee_id,endpoint,p256dh,auth"),
    sbRpc("order_activity", { p_weeks: 12 }),
    sbSelect("order_expectations", "select=location_id,vendor,mode,weekdays,responsible_id,reserve_id"),
    sbSelect("order_location_settings", "select=location_id,responsible_id,reserve_id,schema_mode,schema_restaurant_id,remind_day_before"),
    sbRpc("location_orderers", { p_weeks: 12 }),
    sbSelect("orders",
      `select=id,location_id,created_at,status,deleted_at,no_order_vendor,items:order_items(vendor_override,product:products(vendor))&deleted_at=is.null&created_at=gte.${since}`),
    sbSelect("order_gap_dismissals", `select=location_id,vendor&day=eq.${day}`),
    sbSelect("order_flow_runs", `select=step,status&day=eq.${day}`),
    // Vilka leverantörer som påminner personalen, och tiden i påminnelsens text. Går de inte att
    // läsa avbryts anropet innan steget är taget, och klockan försöker igen om fem minuter.
    sbSelect("vendors", "select=id,name,send_weekday,send_weekend,remind_staff"),
    // Gårdagens påminnelser dagen före: det som då beställdes i förväg saknas inte i dag
    sbSelect("order_reminders", `select=location_id,vendor&step=eq.ahead&day=eq.${addDays(day, -1)}`),
    loadDayOverrides(day),
    loadDeviations(day),
  ]);
  const expectConfigs = expectConfigsFrom(configs);
  // I går (utskickets fönster), i dag och i morgon (påminnelsen dagen före)
  const dayOverrides = expandDeviations(deviations, pairOverrides, activity, expectConfigs, [-1, 0, 1].map(n => addDays(day, n)));
  const sendTimes = withDayOverrides(vendorRows, dayOverrides);

  let schema = null;
  let schemaError = null;
  try { schema = await loadSchemaDay(day); } catch (err) { schemaError = err.message; }

  const locSettingById = new Map(locSettings.map(s => [s.location_id, s]));
  // Butikens pass en dag enligt schemat; null = butiken finns inte i schemat (eller schemat gick inte att läsa)
  const shiftsFrom = sch => {
    const map = new Map();
    for (const loc of locations) {
      const s = locSettingById.get(loc.id);
      const r = sch ? resolveRestaurant(loc.name, sch.restaurants, s?.schema_mode ?? "auto", s?.schema_restaurant_id ?? null) : null;
      map.set(loc.id, r ? (sch.byRestaurant.get(r.id) ?? []) : null);
    }
    return map;
  };
  const shifts = shiftsFrom(schema);

  const regulars = new Map();
  for (const r of orderers) regulars.set(r.location_id, [...(regulars.get(r.location_id) ?? []), r.employee_name]);

  const settings = settingsFromRow(settingsRows[0]);
  return {
    now, day,
    settings,
    smsEnabled: smsEnabled(settings),
    // "SMS via Macen" är påslaget, och Macen har hört av sig nyss
    macSms: !!settings.macSms,
    macOnline: !!settings.macSms && await macHelperOnline(),
    locations,
    locationById: new Map(locations.map(l => [l.id, l])),
    employees,
    phoneByEmployee: new Map(contacts.map(c => [c.employee_id, c.phone])),
    languageByEmployee: new Map(contacts.map(c => [c.employee_id, c.language])),
    sendTimes,
    dayOverrides,
    subs,
    activity,
    expectConfigs,
    locSettingById,
    regulars,
    orders,
    hiddenGaps: new Set([
      ...gaps.map(g => `${g.location_id}|${g.vendor}`),
      ...orderedAhead(aheadRows, orders, day),
    ]),
    runs,
    shifts,
    // Morgondagens pass, för påminnelsen dagen före. Hämtas bara när den ska köras (aheadNotices).
    loadShiftsTomorrow: async () => shiftsFrom(await loadSchemaDay(addDays(day, 1))),
    schemaPeople: schema?.people ?? [],
    schemaError,
  };
}

/** Par (butik × leverantör) som väntas i dag och saknar både order och besked. */
export function waitingPairs(ctx) {
  const expectations = resolveExpectations(ctx.activity, ctx.day, ctx.expectConfigs, undefined, ctx.dayOverrides);
  const columns = buildColumns({
    locationIds: ctx.locations.map(l => l.id),
    orders: ctx.orders,
    expectations,
    hiddenGaps: ctx.hiddenGaps,
    duplicates: [],
    today: ctx.day,
  });
  return [...columns.values()].flatMap(c => c.waiting.map(w => ({ locationId: c.locationId, vendor: w.vendor })));
}

/** Samma personer som tavlan visar: ansvarig/reserv (inställt), schemat och historiken. */
export function peopleFor(ctx, locationId, vendor) {
  const nameOf = id => ctx.employees.find(e => e.id === id)?.name ?? null;
  const loc = ctx.locSettingById.get(locationId);
  const cfg = ctx.expectConfigs.find(c => c.locationId === locationId && c.vendor === vendor);
  const { responsible, reserve } = responsibleFor(
    loc ? { responsibleId: loc.responsible_id, reserveId: loc.reserve_id } : null,
    cfg ? { responsibleId: cfg.responsibleId, reserveId: cfg.reserveId } : null,
    nameOf,
  );
  const regulars = ctx.regulars.get(locationId) ?? [];
  const pick = pickOrderer({ responsible, reserve, regulars, shifts: ctx.shifts.get(locationId) ?? null });
  return { orderer: pick.name, regularOff: pick.regularOff, responsible, reserve, regulars };
}

/**
 * Påminnelserna dagen före: det som väntas i morgon (bara leverantörer med "Påminn personalen"
 * på, och bara butiker med "Påminn dagen före" på) där ordinarie jobbar i dag men är ledig i morgon. Läser morgondagens schema; går det inte
 * att läsa kastas felet och steget markeras som misslyckat.
 */
export async function aheadNotices(ctx) {
  const tomorrowDay = addDays(ctx.day, 1);
  const tomorrow = remindedOnly(
    resolveExpectations(ctx.activity, tomorrowDay, ctx.expectConfigs, undefined, ctx.dayOverrides).map(e => ({ locationId: e.locationId, vendor: e.vendor })),
    ctx.sendTimes,
  ).filter(p => ctx.locSettingById.get(p.locationId)?.remind_day_before);
  if (!tomorrow.length) return [];
  const columns = buildColumns({
    locationIds: ctx.locations.map(l => l.id),
    orders: ctx.orders,
    expectations: resolveExpectations(ctx.activity, ctx.day, ctx.expectConfigs, undefined, ctx.dayOverrides),
    hiddenGaps: new Set(),
    duplicates: [],
    today: ctx.day,
  });
  // Väntas eller är redan beställt (eller avböjt) i dag
  const today = new Set([...columns.values()].flatMap(c => c.vendors.map(v => `${c.locationId}|${v.vendor}`)));
  const shiftsTomorrow = await ctx.loadShiftsTomorrow();
  return planAheadNotices({
    tomorrow,
    today,
    regularFor: (l, v) => { const p = peopleFor(ctx, l, v); return p.responsible || p.regulars[0] || null; },
    shiftsToday: l => ctx.shifts.get(l) ?? null,
    shiftsTomorrow: l => shiftsTomorrow.get(l) ?? null,
  });
}

/** wOrder-personen bakom ett namn (butikens personal först), deras push-enheter, telefon och språk. */
export function contactFor(ctx, name, locationId) {
  const active = ctx.employees.filter(e => e.active !== false);
  const local = active.filter(e => e.location_id === locationId || e.employee_locations?.some(l => l.location_id === locationId));
  const emp = findByName(name, local) ?? findByName(name, active);
  const subs = emp ? ctx.subs.filter(s => s.employee_id === emp.id) : [];
  const phone = toE164(emp ? ctx.phoneByEmployee.get(emp.id) : null) ?? toE164(findByName(name, ctx.schemaPeople)?.phone);
  const language = emp && ctx.languageByEmployee?.get(emp.id) === "vi" ? "vi" : "sv";
  return { employeeId: emp?.id ?? null, subs, phone, language };
}

/** Texten från Settings (eller standardtexten) ifylld för en person, på personens språk. */
function textFor(ctx, kind, loc, vendors, recipient, contact) {
  const times = ctx.sendTimes && vendors.map(v => ctx.sendTimes.find(t => t.name === v) ?? { name: v });
  const deadline = times ? reminderDeadline(ctx.settings, times, ctx.now) : null;
  return reminderText({
    kind, vendors, recipient, locationName: loc.name, language: contact.language, deadline, texts: ctx.settings.reminderTexts,
  });
}

// ── Skicka ─────────────────────────────────────────────────────────────────────

let vapidReady = false;
function setupVapid() {
  if (vapidReady) return true;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@woso.se", pub, priv);
  vapidReady = true;
  return true;
}

/**
 * Push till alla enheterna i `subs`. Döda prenumerationer (404/410) tas bort ur `table`
 * (personalens staff_push_subscriptions, eller backoffice push_subscriptions).
 */
export async function pushTo(subs, payload, table = "staff_push_subscriptions") {
  if (!setupVapid()) return { sent: 0, error: "VAPID-nycklar saknas" };
  let sent = 0;
  let error = null;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        { TTL: 4 * 3600, urgency: "high" },
      );
      sent++;
    } catch (err) {
      error = `push ${err.statusCode ?? ""} ${err.message ?? ""}`.trim();
      if (err.statusCode === 404 || err.statusCode === 410) {
        await sbDelete(table, `id=eq.${sub.id}`).catch(() => {});
      }
    }
  }
  return { sent, error: sent ? null : error };
}

/** Pushen till personens mobil. Taggen per butik: en ny påminnelse ersätter den förra. */
function pushReminder(subs, kind, loc, vendors, employeeId, token, text) {
  const url = reminderPath(loc.name, { vendors, employeeId, token });
  return pushTo(subs, { kind: "reminder", title: reminderTitle(kind, loc.name), body: text, url, token, tag: `remind-${loc.id}` });
}

/**
 * Skickar en notis (en mottagare, en butik, en eller flera leverantörer) och loggar den i
 * order_reminders. Raderna skrivs först: finns de redan (samma steg, dag, butik, leverantör och
 * person) har någon annan skickat och inget skickas.
 *
 * Är Macen på och personen har ett nummer går påminnelsen som SMS/iMessage från Macen: den läggs i
 * kön (status "queued") och mac_sms_report skriver hur det gick. Annars push i mobilen. Här väntar
 * ingen på Macen: den hämtar var tionde sekund, och macSmsFollowUp tar hand om ett SMS som inte gick.
 *
 * `notice.text` = texten som skrevs i "Påminn nu". Utan den används den vanliga (textFor).
 */
export async function deliverNotice(ctx, kind, notice, { dry = false } = {}) {
  const loc = ctx.locationById.get(notice.locationId);
  const vendors = notice.items.map(i => i.vendor);
  const contact = contactFor(ctx, notice.recipient, notice.locationId);
  const summary = {
    location: loc?.name ?? notice.locationId,
    recipient: notice.recipient,
    vendors,
    push: contact.subs.length > 0,
    phone: !!contact.phone,
    // Hade fått SMS om Macen varit på
    macOff: !!contact.phone && !!ctx.macSms && !ctx.macOnline,
  };
  const viaMac = !!contact.phone && !!ctx.macOnline;
  if (dry || !loc) {
    return { ...summary, channel: viaMac ? "sms" : contact.subs.length ? "push" : contact.phone && ctx.smsEnabled ? "sms" : "none", dry: true };
  }

  const token = randomUUID();
  const rows = notice.items.map(i => ({
    day: ctx.day,
    step: kind,
    location_id: notice.locationId,
    vendor: i.vendor,
    employee_id: contact.employeeId,
    recipient_name: notice.recipient,
    role: i.role,
    channel: "none",
    status: "no_contact",
    token,
  }));
  try {
    await sbInsert("order_reminders", rows);
  } catch (err) {
    // Unik nyckel: redan påmind i dag för det här steget
    if (String(err.message).includes("order_reminders_once") || String(err.message).includes("duplicate")) {
      return { ...summary, channel: "none", status: "already_sent" };
    }
    throw err;
  }

  const url = APP_URL + reminderPath(loc.name, { vendors, employeeId: contact.employeeId, token });
  const text = notice.text || textFor(ctx, kind, loc, vendors, notice.recipient, contact);
  const patch = { channel: "none", status: "no_contact", error: null };

  if (viaMac) {
    // Raden först: Macen kan hinna svara innan insättningen är klar här
    await sbUpdate("order_reminders", `token=eq.${token}`,
      { channel: "sms", status: "queued", sms_status: "queued", sms_at: new Date().toISOString() });
    try {
      await sbInsert("mac_sms_jobs", {
        day: ctx.day,
        kind: "reminder",
        reminder_token: token,
        vendor: vendors.join(", "),
        phone: contact.phone,
        contact_label: notice.recipient,
        body: reminderSms(text, url),
        location_names: [loc.name],
      });
      return { ...summary, channel: "sms", status: "queued", smsStatus: "queued", error: null, token };
    } catch (err) {
      // Kön gick inte att skriva till: push i stället, som när Macen är av
      console.error("[reminder] mac_sms_jobs", err.message);
      Object.assign(patch, { sms_status: "failed", sms_error: err.message.slice(0, 300) });
    }
  }

  if (contact.subs.length) {
    const r = await pushReminder(contact.subs, kind, loc, vendors, contact.employeeId, token, text);
    if (r.sent) Object.assign(patch, { channel: "push", status: "sent" });
    else Object.assign(patch, { status: "failed", error: r.error });
  }

  if (patch.status !== "sent" && !viaMac) {
    if (!ctx.smsEnabled) {
      patch.sms_status = ctx.macSms && !contact.phone ? "no_phone" : "skipped";
      if (summary.macOff) patch.sms_error = "Macen var av";
    } else if (!contact.phone) {
      patch.sms_status = "no_phone";
    } else {
      const s = await sendSms(contact.phone, reminderSms(text, url));
      Object.assign(patch, { sms_at: new Date().toISOString(), sms_status: s.ok ? "sent" : "failed", sms_error: s.ok ? null : s.error });
      if (s.ok) Object.assign(patch, { channel: "sms", status: "sent" });
      else Object.assign(patch, { channel: "sms", status: "failed", error: s.error });
    }
  }

  await sbUpdate("order_reminders", `token=eq.${token}`, patch);
  return { ...summary, channel: patch.channel, status: patch.status, smsStatus: patch.sms_status ?? null, error: patch.error ?? null };
}

/** Tar hand om ett SMS-jobb som inte gick: kommer två anrop samtidigt får bara ett av dem raden. */
export async function claimJob(jobId) {
  const [job] = await sbUpdate("mac_sms_jobs", `id=eq.${jobId}&notified_at=is.null`, { notified_at: new Date().toISOString() });
  return job ?? null;
}

/**
 * SMS:et från Macen gick inte iväg: samma text går som push i stället, om personen har det.
 * `job` = raden i mac_sms_jobs. ok = personen har fått påminnelsen på annat sätt.
 */
export async function reminderFallback(job) {
  const rows = await sbSelect("order_reminders",
    `select=step,vendor,employee_id,recipient_name,location:locations(id,name)&token=eq.${job.reminder_token}`);
  const first = rows[0];
  if (!first?.location) return { ok: false, recipient: job.contact_label };
  const subs = first.employee_id
    ? await sbSelect("staff_push_subscriptions", `select=id,employee_id,endpoint,p256dh,auth&employee_id=eq.${first.employee_id}`)
    : [];
  const r = subs.length
    ? await pushReminder(subs, first.step, first.location, rows.map(x => x.vendor), first.employee_id, job.reminder_token, reminderTextFromSms(job.body))
    : { sent: 0 };
  await sbUpdate("order_reminders", `token=eq.${job.reminder_token}`, {
    sms_status: "failed", sms_error: job.error,
    ...(r.sent ? { channel: "push", status: "sent", error: null } : { status: "failed", error: job.error }),
  });
  return { ok: r.sent > 0, recipient: first.recipient_name };
}

/**
 * SMS-reserven (46elks): pushar som inte öppnats inom 30 minuter får ett SMS, om leverantören
 * fortfarande väntar. Raden låses först (sms_at sätts), så att två anrop inte skickar två SMS.
 */
export async function smsSweep(ctx, { dry = false } = {}) {
  if (!ctx.smsEnabled) return [];
  const rows = await sbSelect("order_reminders",
    `select=token,location_id,vendor,channel,status,sent_at,opened_at,sms_at,recipient_name,employee_id,step&day=eq.${ctx.day}&channel=eq.push&opened_at=is.null&sms_at=is.null`);
  if (!rows.length) return [];
  const waiting = new Set(waitingPairs(ctx).map(p => `${p.locationId}|${p.vendor}`));
  const due = smsFallbackDue(rows, ctx.now, (l, v) => waiting.has(`${l}|${v}`));
  const out = [];
  for (const [token, vendors] of due) {
    const first = rows.find(r => r.token === token);
    const loc = ctx.locationById.get(first.location_id);
    const contact = contactFor(ctx, first.recipient_name, first.location_id);
    const summary = { location: loc?.name, recipient: first.recipient_name, vendors, phone: !!contact.phone };
    if (dry) { out.push({ ...summary, dry: true }); continue; }

    const claimed = await sbUpdate("order_reminders", `token=eq.${token}&sms_at=is.null`,
      { sms_at: new Date().toISOString(), sms_status: "skipped" });
    if (!claimed.length) continue;
    if (!contact.phone || !loc) {
      await sbUpdate("order_reminders", `token=eq.${token}`, { sms_status: "no_phone" });
      out.push({ ...summary, smsStatus: "no_phone" });
      continue;
    }
    const kind = first.step === "check" ? "check" : "remind";
    const url = APP_URL + reminderPath(loc.name, { vendors, employeeId: contact.employeeId, token });
    const s = await sendSms(contact.phone, reminderSms(textFor(ctx, kind, loc, vendors, first.recipient_name, contact), url));
    await sbUpdate("order_reminders", `token=eq.${token}`, { sms_status: s.ok ? "sent" : "failed", sms_error: s.ok ? null : s.error });
    out.push({ ...summary, smsStatus: s.ok ? "sent" : "failed", error: s.ok ? null : s.error });
  }
  return out;
}

// ── Körningar per dag och steg ─────────────────────────────────────────────────

/** true = det här anropet fick steget; false = det är redan kört (eller körs) i dag. */
export async function claimRun(day, step, status = "running") {
  const rows = await sbInsertIgnore("order_flow_runs",
    { day, step, status, ...(status !== "running" && { finished_at: new Date().toISOString() }) }, "day,step");
  return rows.length > 0;
}

export function finishRun(day, step, status, summary) {
  return sbUpdate("order_flow_runs", `day=eq.${day}&step=eq.${step}`, {
    status, summary, finished_at: new Date().toISOString(),
  });
}
