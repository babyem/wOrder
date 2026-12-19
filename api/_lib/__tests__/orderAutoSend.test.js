import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Det automatiska utskicket (fas 4) mot en låtsad Supabase: vad som skickas, torrkörning,
// och att samma order aldrig mailas två gånger till samma leverantör.

const SB = "https://sb.test";
let runAutoSend, macSmsFollowUp, notifyAdmins, flowTick, DEFAULT_FLOW_SETTINGS;

beforeAll(async () => {
  process.env.SUPABASE_URL = SB;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  process.env.SUPABASE_ANON_KEY = "anon-key";
  process.env.CRON_SECRET = "cron-test";
  process.env.N8N_CHEFSCULINAR_WEBHOOK = "https://n8n.test/chefs";
  ({ runAutoSend, macSmsFollowUp, notifyAdmins } = await import("../orderAutoSend.js"));
  ({ flowTick } = await import("../orderFlowRoutes.js"));
  ({ DEFAULT_FLOW_SETTINGS } = await import("../orderFlow.gen.js"));
});

afterEach(() => vi.unstubAllGlobals());

const product = (name, vendor) => ({ id: `p-${name}`, name, vendor, unit: "st", vendor_name: null });
const item = (p, quantity) => ({
  id: `oi-${p.name}`, product_id: p.id, quantity, vendor_override: null, unit_override: null,
  notify_excluded: false, qty_confirmed: null, product: p,
});
const ORDER = {
  id: "o-1", location_id: "L1", status: "pending", deleted_at: null, done_vendors: [], no_order_vendor: null,
  created_at: "2026-12-14T10:00:00Z", location: { id: "L1", name: "Lets Grab" },
  items: [item(product("Gurka", "Gården Malmö"), 2), item(product("Ris", "Kho"), 1)],
};
// En andra butik som beställt från samma leverantörer samma dag
const ORDER_2 = {
  ...ORDER, id: "o-2", location_id: "L2", created_at: "2026-12-14T11:00:00Z", location: { id: "L2", name: "Woso Triangeln" },
  items: [item(product("Tomat", "Gården Malmö"), 3), item(product("Ris", "Kho"), 2)],
};
const VENDORS = [
  { name: "Gården Malmö", contacts: [{ type: "email", value: "order@garden.test" }, { type: "phone", value: "0701" }], extra_minutes: 10 },
  { name: "Kho", contacts: [{ type: "email", value: "kho@test" }, { type: "phone", value: "0702" }], extra_minutes: 10 },
];
const LAST = [
  { vendor_name: "Gården Malmö", channel: "email", contact_value: "order@garden.test" },
  { vendor_name: "Kho", channel: "sms", contact_value: "0702" },
];

/**
 * Låtsad Supabase med en riktig unik nyckel på order_auto_sends (day, order_id, vendor), så att
 * två körningar i rad beter sig som mot databasen.
 */
function fakeDb({ doneVendors = [], emailFails = false, orders = [ORDER], macLastSeen = null, macAnswers = null, jobs = [], vendors = VENDORS, earlier = [], settingsRow = null, chefs = null, tried = () => [], sentLog = [] } = {}) {
  const runs = new Map();
  const autoRows = new Map();
  const macJobs = new Map(jobs.map(j => [j.id, { ...j }]));
  const calls = [];
  const patchRows = (rows, path, body) => {
    const q = path.split("?")[1];
    const ids = q.startsWith("id=in.(") ? q.slice(7, q.indexOf(")")).split(",") : [q.split("&")[0].slice(6)];
    const status = q.match(/&status=eq\.(\w+)/)?.[1];
    const hit = [...rows.values()].filter(r => ids.includes(r.id) && (!status || r.status === status));
    for (const r of hit) Object.assign(r, body);
    return hit;
  };
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const u = String(url);
    const method = opts.method ?? "GET";
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url: u, method, body });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

    if (u.endsWith("/functions/v1/send-email")) {
      return emailFails ? json({ error: { message: "Resend nere" } }, 500) : json({ success: true, id: "mail-1" });
    }
    if (u === "https://n8n.test/chefs") return chefs(body);
    const path = u.slice(`${SB}/rest/v1/`.length);
    if (path.startsWith("orders?select=status")) return json([{ status: "pending", deleted_at: null, done_vendors: doneVendors }]);
    if (path.startsWith("orders?")) return json(path.includes("status=eq.pending") ? orders.filter(o => o.status === "pending") : orders);
    if (path.startsWith("vendors?")) return json(path.includes("&or=") ? vendors.filter(v => v.send_weekday || v.send_weekend) : vendors);
    if (path.startsWith("order_automation_settings")) return json(settingsRow ? [settingsRow] : []);
    if (path.startsWith("order_flow_runs?on_conflict")) {
      const fresh = body.filter(r => !runs.has(r.step));
      for (const r of fresh) runs.set(r.step, { ...r, started_at: new Date().toISOString() });
      return json(fresh, 201);
    }
    if (path.startsWith("order_flow_runs?select")) return json([...runs.values()]);
    if (path.startsWith("order_flow_runs?")) {
      const step = decodeURIComponent(path.match(/step=eq\.([^&]+)/)[1]);
      Object.assign(runs.get(step), body);
      return json([runs.get(step)]);
    }
    if (path.startsWith("order_send_log?select=order_ids")) return json(tried(path));
    if (path.startsWith("order_send_log?select=vendor_name")) return json(sentLog);
    // day=lt. = bara tidigare dagar, annars även dagens rader
    if (path.startsWith("order_auto_sends?select=order_id")) return json(path.includes("day=lt.") ? earlier : [...earlier, ...autoRows.values()]);
    if (path === "rpc/vendor_last_sends") return json(LAST);
    if (path === "rpc/order_item_history") return json([]);
    if (path.startsWith("order_duplicate_dismissals")) return json([]);
    if (path.startsWith("order_auto_sends?on_conflict")) {
      const inserted = body.filter(r => {
        const key = `${r.day}|${r.order_id}|${r.vendor}`;
        if (autoRows.has(key)) return false;
        autoRows.set(key, { ...r, id: `a-${autoRows.size + 1}` });
        return true;
      }).map(r => autoRows.get(`${r.day}|${r.order_id}|${r.vendor}`));
      return json(inserted, 201);
    }
    if (path.startsWith("order_auto_sends?id=")) return json(patchRows(autoRows, path, body));
    if (path.startsWith("mac_helper?")) {
      return json([{ token_hash: macLastSeen ? "hash" : null, last_seen: macLastSeen }]);
    }
    if (path === "mac_sms_jobs" && method === "POST") {
      const rows = body.map(r => ({ ...r, id: `job-${macJobs.size + 1}`, status: "queued", created_at: new Date().toISOString() }));
      for (const r of rows) macJobs.set(r.id, r);
      return json(rows, 201);
    }
    if (path.startsWith("mac_sms_jobs?") && method === "GET") {
      // Macen svarar på allt som köats (som mac_sms_report gör)
      if (macAnswers) for (const j of macJobs.values()) if (j.status === "queued") Object.assign(j, macAnswers);
      if (path.includes("notified_at=is.null")) return json([...macJobs.values()].filter(j => !j.notified_at));
      return json([...macJobs.values()]);
    }
    if (path.startsWith("mac_sms_jobs?") && method === "PATCH") return json(patchRows(macJobs, path, body));
    if (path.startsWith("push_subscriptions")) return json([]);
    if (path === "order_send_log") return json(body, 201);
    if (path === "rpc/mark_vendor_sent") return json(null);
    return json([]);
  }));
  return { calls, autoRows, macJobs, runs, emails: () => calls.filter(c => c.url.endsWith("/send-email")) };
}

const ctx = (dryRun, extra = {}) => ({
  day: "2026-12-14",
  now: new Date("2026-12-14T19:35:00Z"),
  settings: { ...DEFAULT_FLOW_SETTINGS, autoSend: true, dryRun, ...extra },
});
const MAC = { macSms: true };

describe("runAutoSend", () => {
  it("torrkörning: inget mail, men det som skulle ha skickats sparas med text", async () => {
    const db = fakeDb();
    const r = await runAutoSend(ctx(true), { missing: 2 });
    expect(db.emails()).toHaveLength(0);
    expect(r.counts).toMatchObject({ sent: 0, dry: 1, manual: 1, missing: 2 });
    const rows = [...db.autoRows.values()];
    expect(rows.find(x => x.vendor === "Gården Malmö")).toMatchObject({
      status: "dry", contact_value: "order@garden.test", subject: "Order – Lets Grab",
    });
    expect(rows.find(x => x.vendor === "Gården Malmö").body).toContain("Gurka: 2 st");
    expect(rows.find(x => x.vendor === "Kho")).toMatchObject({ status: "held", reason: "sms" });
    expect(db.calls.some(c => c.url.includes("mark_vendor_sent") || c.url.includes("order_send_log"))).toBe(false);
  });

  it("på riktigt: mailar via send-email, loggar som automatiskt och markerar leverantören klar", async () => {
    const db = fakeDb();
    const r = await runAutoSend(ctx(false));
    expect(r.counts).toMatchObject({ sent: 1, failed: 0, manual: 1 });
    expect(db.emails()).toHaveLength(1);
    expect(db.emails()[0].body).toMatchObject({ to: "order@garden.test", subject: "Order – Lets Grab" });
    const log = db.calls.find(c => c.url.endsWith("/order_send_log"));
    expect(log.body[0]).toMatchObject({ vendor_name: "Gården Malmö", channel: "email", status: "sent", auto: true, order_ids: ["o-1"] });
    expect(db.calls.find(c => c.url.endsWith("rpc/mark_vendor_sent")).body).toEqual({ p_order_id: "o-1", p_vendor: "Gården Malmö" });
    expect([...db.autoRows.values()].find(x => x.vendor === "Gården Malmö").status).toBe("sent");
  });

  it("aldrig två gånger: en andra körning samma dag skickar inget", async () => {
    const db = fakeDb();
    await runAutoSend(ctx(false));
    const again = await runAutoSend(ctx(false));
    expect(db.emails()).toHaveLength(1);
    expect(again.counts.sent).toBe(0);
    expect(again.results.find(x => x.vendor === "Gården Malmö").status).toBe("already");
  });

  it("två körningar samtidigt: bara den ena får skicka", async () => {
    const db = fakeDb();
    await Promise.all([runAutoSend(ctx(false)), runAutoSend(ctx(false))]);
    expect(db.emails()).toHaveLength(1);
  });

  it("skickad för hand under tiden: rörs inte", async () => {
    const db = fakeDb({ doneVendors: ["Gården Malmö"] });
    const r = await runAutoSend(ctx(false));
    expect(db.emails()).toHaveLength(0);
    expect(r.results.find(x => x.vendor === "Gården Malmö")).toMatchObject({ status: "held", reason: "done" });
  });

  it("mailet misslyckas: loggas som misslyckat, leverantören är inte klar och skickas inte igen", async () => {
    const db = fakeDb({ emailFails: true });
    const r = await runAutoSend(ctx(false));
    expect(r.counts).toMatchObject({ sent: 0, failed: 1 });
    expect(db.calls.find(c => c.url.endsWith("/order_send_log")).body[0]).toMatchObject({ status: "failed", error: "Resend nere" });
    expect(db.calls.some(c => c.url.endsWith("rpc/mark_vendor_sent"))).toBe(false);
    await runAutoSend(ctx(false));
    expect(db.emails()).toHaveLength(1);
  });

  it("förhandsvisning (?dry=1): bara läsning, ingenting skrivs", async () => {
    const db = fakeDb();
    const r = await runAutoSend(ctx(false), { preview: true });
    expect(r.results.find(x => x.vendor === "Gården Malmö")).toMatchObject({ status: "would_send", to: "order@garden.test" });
    expect(db.calls.filter(c => c.method !== "GET" && !c.url.includes("/rpc/"))).toEqual([]);
  });

  it("flera butiker till samma leverantör: ett mail, alla ordrar klara", async () => {
    const db = fakeDb({ orders: [ORDER, ORDER_2] });
    const r = await runAutoSend(ctx(false));
    expect(db.emails()).toHaveLength(1);
    expect(r.counts).toMatchObject({ sent: 1, failed: 0, manual: 2 });
    const mail = db.emails()[0].body;
    expect(mail.subject).toBe("Order – Lets Grab, Woso Triangeln");
    expect(mail.text).toBe("Lets Grab\nGurka: 2 st\n\nWoso Triangeln\nTomat: 3 st");
    const log = db.calls.filter(c => c.url.endsWith("/order_send_log"));
    expect(log).toHaveLength(1);
    expect(log[0].body[0]).toMatchObject({ order_ids: ["o-1", "o-2"], location_names: ["Lets Grab", "Woso Triangeln"] });
    expect(db.calls.filter(c => c.url.endsWith("rpc/mark_vendor_sent")).map(c => c.body.p_order_id)).toEqual(["o-1", "o-2"]);
    const garden = [...db.autoRows.values()].filter(x => x.vendor === "Gården Malmö");
    expect(garden.map(x => x.status)).toEqual(["sent", "sent"]);
  });

  it("SMS via Macen, Macen av: inget köas, sammanfattningen säger det", async () => {
    const db = fakeDb({ orders: [ORDER, ORDER_2], macLastSeen: new Date(Date.now() - 10 * 60_000).toISOString() });
    const r = await runAutoSend(ctx(false, MAC));
    expect(r.counts.macOff).toEqual(["Kho"]);
    expect(db.macJobs.size).toBe(0);
    const kho = [...db.autoRows.values()].filter(x => x.vendor === "Kho");
    expect(kho.map(x => [x.status, x.reason])).toEqual([["held", "mac_off"], ["held", "mac_off"]]);
    expect(db.emails()).toHaveLength(1); // Gården Malmö går ändå
  });

  it("SMS via Macen, Macen på: ett SMS per leverantör köas och Macens svar räknas", async () => {
    const db = fakeDb({ orders: [ORDER, ORDER_2], macLastSeen: new Date().toISOString(), macAnswers: { status: "sent", service: "iMessage" } });
    const r = await runAutoSend(ctx(false, MAC), { macWaitMs: 0 });
    expect(db.macJobs.size).toBe(1);
    const job = [...db.macJobs.values()][0];
    expect(job).toMatchObject({ vendor: "Kho", phone: "0702", order_ids: ["o-1", "o-2"], location_names: ["Lets Grab", "Woso Triangeln"] });
    // Kho: Lets Grab skickas som Woso Triangeln, samma vara summeras
    expect(job.body).toBe("Woso Triangeln\nRis: 3 st");
    expect(job.auto_send_ids).toHaveLength(2);
    expect([...db.autoRows.values()].filter(x => x.vendor === "Kho").map(x => [x.status, x.channel])).toEqual([["queued", "sms"], ["queued", "sms"]]);
    expect(r.counts).toMatchObject({ sent: 2, failed: 0, smsWaiting: 0, macOff: [] });
    expect(job.notified_at).toBeTruthy();
  });

  it("SMS via Macen, Macen hinner inte svara: väntar, en senare notis berättar", async () => {
    const db = fakeDb({ orders: [ORDER], macLastSeen: new Date().toISOString() });
    const r = await runAutoSend(ctx(false, MAC), { macWaitMs: 0 });
    expect(r.counts).toMatchObject({ sent: 1, smsWaiting: 1 });
    expect([...db.macJobs.values()][0].notified_at).toBeUndefined();
  });

  it("torrkörning med SMS via Macen: inget köas, texten sparas", async () => {
    const db = fakeDb({ orders: [ORDER], macLastSeen: new Date().toISOString() });
    const r = await runAutoSend(ctx(true, MAC));
    expect(db.macJobs.size).toBe(0);
    expect(r.counts.dry).toBe(2);
    expect([...db.autoRows.values()].find(x => x.vendor === "Kho")).toMatchObject({ status: "dry", channel: "sms", body: "Woso Triangeln\n\nRis: 1 st" });
  });
});

describe("egen utskickstid per leverantör", () => {
  const GARDEN_ID = "11111111-1111-4111-8111-111111111111";
  const EARLY = [{ ...VENDORS[0], id: GARDEN_ID, send_weekday: "14:00", send_weekend: null }, VENDORS[1]];
  const SETTINGS = {
    weekday_remind: "10:00", weekday_check: "13:00", weekday_send: "20:30",
    weekend_remind: "10:00", weekend_check: "11:30", weekend_send: "13:00",
    board_overview: true, reminders_enabled: false, auto_send: true, dry_run: false, mac_sms: false,
  };
  const tick = async clock => {
    vi.useFakeTimers({ now: new Date(clock), toFake: ["Date"] });
    const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    try { await flowTick({ query: {}, method: "POST", headers: { authorization: "Bearer cron-test" } }, res); }
    finally { vi.useRealTimers(); }
    return res;
  };

  it("leverantören skickas 14:00, resten 20:30, och ingen två gånger", async () => {
    const db = fakeDb({ vendors: EARLY, settingsRow: SETTINGS });
    expect((await tick("2026-12-14T12:55:00Z")).body.idle).toBe(true);

    const first = await tick("2026-12-14T13:00:00Z");
    expect(first.code).toBe(200);
    expect(db.emails()).toHaveLength(1);
    expect(first.body.send.counts).toMatchObject({ sent: 1, manual: 0 });
    expect([...db.autoRows.values()].map(r => r.vendor)).toEqual(["Gården Malmö"]);
    expect(db.runs.get(`send:${GARDEN_ID}`)).toMatchObject({ status: "done" });
    expect(db.runs.has("send")).toBe(false);

    expect((await tick("2026-12-14T13:05:00Z")).body.idle).toBe(true);

    const evening = await tick("2026-12-14T19:30:00Z");
    expect(db.emails()).toHaveLength(1);
    expect(evening.body.send.counts).toMatchObject({ sent: 0, manual: 1 });
    expect(db.runs.get("send")).toMatchObject({ status: "done" });
    expect([...db.autoRows.values()].map(r => r.vendor)).toEqual(["Gården Malmö", "Kho"]);
  });

  it("går tiderna inte att läsa skickas ingenting", async () => {
    const db = fakeDb({ vendors: EARLY, settingsRow: SETTINGS });
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((url, opts) => (String(url).includes("/vendors?")
      ? Promise.resolve(new Response(JSON.stringify({ message: "nere" }), { status: 500 }))
      : inner(url, opts))));
    expect((await tick("2026-12-14T19:30:00Z")).code).toBe(500);
    expect(db.emails()).toHaveLength(0);
    expect(db.runs.size).toBe(0);
  });

  it("order som var med i ett tidigare utskick skickas inte när tiden flyttas", async () => {
    const db = fakeDb({ vendors: EARLY, earlier: [{ order_id: "o-1", vendor: "Gården Malmö" }] });
    const r = await runAutoSend(ctx(false), { include: v => v === "Gården Malmö" });
    expect(db.emails()).toHaveLength(0);
    expect(r.results).toEqual([]);
  });

  it("ingen notis när leverantörens utskick var tomt och inget saknas", async () => {
    const db = fakeDb();
    const zero = { sent: 0, failed: 0, dry: 0, manual: 0, duplicates: 0, missing: 0, smsWaiting: 0, macOff: [], unclear: [] };
    expect(await notifyAdmins(zero, false, ["Gården Malmö"])).toMatchObject({ skipped: true });
    expect(db.calls).toHaveLength(0);
  });
});

describe("extra utskick: en order som kommer efter utskicket", () => {
  const KHO_ID = "22222222-2222-4222-8222-222222222222";
  const EARLY = [VENDORS[0], { ...VENDORS[1], id: KHO_ID, send_weekday: "13:30", send_weekend: null }];
  const SETTINGS = {
    weekday_remind: "10:00", weekday_check: "13:00", weekday_send: "20:30",
    weekend_remind: "10:00", weekend_check: "11:30", weekend_send: "13:00",
    board_overview: true, reminders_enabled: false, auto_send: true, dry_run: false, mac_sms: true,
  };
  // Svensk tid = UTC + 1. Khos utskick går 13:30 med den första ordern.
  const FIRST = { ...ORDER, id: "o-1", created_at: "2026-12-14T09:54:00Z", items: [item(product("Ris", "Kho"), 1)] };
  const LATE = { ...ORDER, id: "o-9", created_at: "2026-12-14T12:52:00Z", items: [item(product("Nudlar", "Kho"), 3)] };
  const ON = { vendors: EARLY, settingsRow: SETTINGS, macAnswers: { status: "sent", service: "iMessage" } };
  const tick = async (clock, query = {}) => {
    vi.useFakeTimers({ now: new Date(clock), toFake: ["Date"] });
    const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    try { await flowTick({ query, method: "POST", headers: { authorization: "Bearer cron-test" } }, res); }
    finally { vi.useRealTimers(); }
    return res;
  };
  /** Kör dagens utskick 13:30 och lägger sedan den sena ordern */
  const afterMain = async (late = [LATE], over = {}) => {
    const orders = [{ ...FIRST }];
    const db = fakeDb({ ...ON, orders, macLastSeen: "2026-12-14T12:29:55Z", ...over });
    const main = await tick("2026-12-14T12:30:00Z");
    expect(main.body.send.counts.sent).toBe(1);
    orders[0].done_vendors = ["Kho"];
    orders[0].status = "done";
    orders.push(...late);
    return db;
  };
  const texts = db => [...db.macJobs.values()].map(j => j.body);

  it("väntar 10 minuter, skickas för sig och aldrig en gång till", async () => {
    const db = await afterMain([LATE], { macLastSeen: "2099-01-01T00:00:00Z" });
    expect((await tick("2026-12-14T12:55:00Z")).body).toMatchObject({ idle: true, extra: null });
    expect((await tick("2026-12-14T13:00:00Z")).body.idle).toBe(true);
    expect(db.macJobs.size).toBe(1);

    const sent = await tick("2026-12-14T13:05:00Z");
    expect(sent.code).toBe(200);
    expect(sent.body.extra.counts).toMatchObject({ sent: 1, failed: 0, manual: 0 });
    expect(db.macJobs.size).toBe(2);
    expect(texts(db)[1]).toContain("Nudlar: 3 st");
    expect(texts(db)[1]).not.toContain("Ris");
    expect([...db.autoRows.values()].at(-1)).toMatchObject({ order_id: "o-9", vendor: "Kho", status: "queued", channel: "sms" });

    expect((await tick("2026-12-14T13:10:00Z")).body.idle).toBe(true);
    expect(db.macJobs.size).toBe(2);
  });

  it("två samtidiga anrop: bara ett SMS", async () => {
    const db = await afterMain([LATE], { macLastSeen: "2099-01-01T00:00:00Z" });
    vi.useFakeTimers({ now: new Date("2026-12-14T13:05:00Z"), toFake: ["Date"] });
    const res = () => ({ status() { return this; }, json() { return this; } });
    const req = { query: {}, method: "POST", headers: { authorization: "Bearer cron-test" } };
    try { await Promise.all([flowTick(req, res()), flowTick(req, res())]); } finally { vi.useRealTimers(); }
    expect(db.macJobs.size).toBe(2);
  });

  it("samma vara igen: skickas inte, hålls kvar och frågas om en gång", async () => {
    const db = await afterMain([{ ...LATE, items: [item(product("Ris", "Kho"), 1)] }], { macLastSeen: "2099-01-01T00:00:00Z" });
    const r = await tick("2026-12-14T13:05:00Z");
    expect(db.macJobs.size).toBe(1);
    expect(r.body.extra.results).toEqual([{ orderId: "o-9", location: "Lets Grab", vendor: "Kho", status: "held", reason: "repeat" }]);
    expect([...db.autoRows.values()].at(-1)).toMatchObject({ order_id: "o-9", status: "held", reason: "repeat" });
    expect((await tick("2026-12-14T13:10:00Z")).body.idle).toBe(true);
  });

  it("redan skickad enligt loggen (öppnad igen): rörs inte", async () => {
    const db = await afterMain([LATE], { macLastSeen: "2099-01-01T00:00:00Z", sentLog: [{ vendor_name: "Kho", order_ids: ["o-9"] }] });
    const r = await tick("2026-12-14T13:05:00Z");
    expect(r.body.extra.results).toEqual([]);
    expect(db.macJobs.size).toBe(1);
  });

  it("går loggen inte att läsa skickas inget, och nästa anrop försöker igen", async () => {
    const db = await afterMain([LATE], { macLastSeen: "2099-01-01T00:00:00Z" });
    const inner = globalThis.fetch;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn((url, opts) => (String(url).includes("order_send_log?select=vendor_name")
      ? Promise.resolve(new Response(JSON.stringify({ message: "nere" }), { status: 500 }))
      : inner(url, opts))));
    const r = await tick("2026-12-14T13:05:00Z");
    expect(r.code).toBe(200);
    expect(r.body.extra.error).toContain("nere");
    expect(db.macJobs.size).toBe(1);
    vi.stubGlobal("fetch", inner);
    await tick("2026-12-14T13:10:00Z");
    expect(db.macJobs.size).toBe(2);
    error.mockRestore();
  });

  it("torrkörning och ?dry=1: inget skickas", async () => {
    const db = await afterMain([LATE], { macLastSeen: "2099-01-01T00:00:00Z" });
    const before = db.calls.length;
    const r = await tick("2026-12-14T13:05:00Z", { dry: "1" });
    expect(r.body.extra.results[0]).toMatchObject({ vendor: "Kho", status: "would_send" });
    expect(db.calls.slice(before).filter(c => c.method !== "GET" && !c.url.includes("/rpc/"))).toEqual([]);
    expect(db.macJobs.size).toBe(1);
  });

  it("före dagens första utskick ställs inga extra frågor", async () => {
    const db = fakeDb({ ...ON, orders: [LATE] });
    expect((await tick("2026-12-14T12:25:00Z")).body.idle).toBe(true);
    expect(db.calls.some(c => c.url.includes("/orders?"))).toBe(false);
  });
});

describe("Chefs Culinar", () => {
  const CC = "Chefs Culinar";
  const art = (name, id) => ({ ...product(name, CC), chefsculinar_id: id, chefsculinar_unit: "st", chefsculinar_unit_qty: 1 });
  const cc = (id, store, customer, items) => ({
    ...ORDER, id, location_id: `L-${store}`, location: { id: `L-${store}`, name: store, chefsculinar_customer_id: customer }, items,
  });
  const ONE = [cc("o-1", "Lets Grab", "4659", [item(art("Bo", "158"), 2)])];
  const vendors = [...VENDORS, { name: CC, contacts: [] }];
  const CHEFS = { chefsAuto: true };
  const reply = (data, status = 200) => () => new Response(JSON.stringify(data), { status });
  const placed = db => db.calls.filter(c => c.url === "https://n8n.test/chefs");
  const marked = db => db.calls.filter(c => c.url.endsWith("rpc/mark_vendor_sent"));
  const logged = db => db.calls.filter(c => c.url.endsWith("/order_send_log")).flatMap(c => c.body);

  it("brytaren av: inget beställs", async () => {
    const db = fakeDb({ orders: ONE, vendors, chefs: reply([{ OrderNumber: 1 }]) });
    const r = await runAutoSend(ctx(false));
    expect(placed(db)).toHaveLength(0);
    expect(r.counts).toMatchObject({ sent: 0, manual: 1 });
  });

  it("ordernummer: skickad, loggad, klar, och aldrig en gång till samma dag", async () => {
    const db = fakeDb({ orders: ONE, vendors, chefs: reply([{ OrderNumber: 777, Total: 1234 }]) });
    const r = await runAutoSend(ctx(false, CHEFS));
    expect(r.counts).toMatchObject({ sent: 1, failed: 0, unclear: [] });
    expect(placed(db)[0].body).toMatchObject({ customer_id: "4659", products: [{ chefsculinar_id: "158", quantity: 2 }] });
    expect([...db.autoRows.values()][0]).toMatchObject({ status: "sent", channel: "chefs", subject: "Order #777 · 1234 kr" });
    expect(logged(db)[0]).toMatchObject({ channel: "chefs", status: "sent", contact_value: "4659", auto: true });
    expect(marked(db)).toHaveLength(1);
    await runAutoSend(ctx(false, CHEFS));
    expect(placed(db)).toHaveLength(1);
  });

  it("samma kundnummer: en beställning; annat kundnummer: en till, en i taget", async () => {
    let open = 0, most = 0;
    const orders = [
      cc("o-1", "Woso Emporia", "6133", [item(art("Bo", "158"), 2)]),
      cc("o-2", "Izakai Emporia", "6133", [item(art("Bo", "158"), 1)]),
      cc("o-3", "Lets Grab", "4659", [item(art("Bo", "158"), 5)]),
    ];
    const db = fakeDb({ orders, vendors, chefs: async () => {
      most = Math.max(most, ++open);
      await new Promise(r => setTimeout(r, 5));
      open--;
      return new Response(JSON.stringify({ OrderNumber: 1 }));
    } });
    const r = await runAutoSend(ctx(false, CHEFS));
    expect(placed(db).map(c => [c.body.customer_id, c.body.products[0].quantity])).toEqual([["6133", 3], ["4659", 5]]);
    expect(most).toBe(1);
    expect(r.counts.sent).toBe(2);
    expect(marked(db)).toHaveLength(3);
  });

  it("de svarar med fel: misslyckad, inte klar", async () => {
    const db = fakeDb({ orders: ONE, vendors, chefs: reply({ error: "Product X is not available" }) });
    const r = await runAutoSend(ctx(false, CHEFS));
    expect(r.counts).toMatchObject({ sent: 0, failed: 1, unclear: [] });
    expect([...db.autoRows.values()][0]).toMatchObject({ status: "failed", error: "Product X is not available" });
    expect(marked(db)).toHaveLength(0);
  });

  it("inget tydligt svar: oklart, inte klar och skickas aldrig om", async () => {
    for (const chefs of [reply({}), reply("trasigt", 502), reply({ error: "timeout of 20000ms exceeded" }), reply({ error: "Request failed with status code 502" }), () => Promise.reject(Object.assign(new Error("slut"), { name: "TimeoutError" }))]) {
      const db = fakeDb({ orders: ONE, vendors, chefs });
      const r = await runAutoSend(ctx(false, CHEFS));
      expect(r.counts).toMatchObject({ sent: 0, failed: 0, unclear: [CC] });
      expect([...db.autoRows.values()][0].status).toBe("sending");
      expect([...db.autoRows.values()][0].error).toMatch(/^Oklart om ordern är lagd/);
      expect(marked(db)).toHaveLength(0);
      await runAutoSend(ctx(false, CHEFS));
      expect(placed(db)).toHaveLength(1);
    }
  });

  it("redan provad för hand, före eller under utskicket: rörs inte", async () => {
    const before = fakeDb({ orders: ONE, vendors, chefs: reply([{ OrderNumber: 1 }]), tried: () => [{ order_ids: ["o-1"] }] });
    expect((await runAutoSend(ctx(false, CHEFS))).counts).toMatchObject({ sent: 0, manual: 1 });
    expect(placed(before)).toHaveLength(0);
    expect([...before.autoRows.values()][0]).toMatchObject({ status: "held", reason: "tried" });

    const during = fakeDb({ orders: ONE, vendors, chefs: reply([{ OrderNumber: 1 }]), tried: p => (p.includes("ov.") ? [{ order_ids: ["o-1"] }] : []) });
    expect((await runAutoSend(ctx(false, CHEFS))).counts).toMatchObject({ sent: 0, manual: 1 });
    expect(placed(during)).toHaveLength(0);
    expect([...during.autoRows.values()][0]).toMatchObject({ status: "held", reason: "tried" });
  });

  it("går det inte att läsa loggen beställs inget", async () => {
    const db = fakeDb({ orders: ONE, vendors, chefs: reply([{ OrderNumber: 1 }]), tried: () => { throw new Error("nere"); } });
    expect((await runAutoSend(ctx(false, CHEFS))).counts).toMatchObject({ sent: 0, manual: 1 });
    expect(placed(db)).toHaveLength(0);
  });

  it("torrkörning och förhandsvisning: inget beställs", async () => {
    const db = fakeDb({ orders: ONE, vendors, chefs: reply([{ OrderNumber: 1 }]) });
    expect((await runAutoSend(ctx(false, CHEFS), { preview: true })).results[0]).toMatchObject({ status: "would_send", channel: "chefs" });
    expect((await runAutoSend(ctx(true, CHEFS))).counts.dry).toBe(1);
    expect(placed(db)).toHaveLength(0);
    expect([...db.autoRows.values()][0]).toMatchObject({ status: "dry", body: "Bo: 2 st · art.nr 158" });
  });
});

describe("macSmsFollowUp", () => {
  it("SMS som Macen aldrig hämtade blir misslyckade och loggas", async () => {
    const old = new Date(Date.now() - 20 * 60_000).toISOString();
    const db = fakeDb({ jobs: [{ id: "job-1", vendor: "Kho", phone: "0702", body: "x", order_ids: ["o-1"], location_names: ["Lets Grab"], auto_send_ids: ["a-1"], status: "queued", created_at: old }] });
    const r = await macSmsFollowUp();
    expect(r.reported).toBe(1);
    expect(db.macJobs.get("job-1")).toMatchObject({ status: "failed" });
    expect(db.macJobs.get("job-1").notified_at).toBeTruthy();
    expect(db.calls.find(c => c.url.endsWith("/order_send_log")).body[0]).toMatchObject({ channel: "sms", status: "failed", auto: true });
  });

  it("inget väntar: en fråga, ingen notis", async () => {
    const db = fakeDb();
    expect(await macSmsFollowUp()).toEqual({ reported: 0 });
    expect(db.calls).toHaveLength(1);
  });
});
