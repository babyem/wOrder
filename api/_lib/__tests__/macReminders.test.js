import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Påminnelser till personalen som SMS från Macen. Supabase är en liten låtsad databas och
// web-push är utbytt: inget SMS och ingen push går iväg på riktigt.

const push = vi.hoisted(() => ({ sent: [], fail: false }));
vi.mock("web-push", () => ({
  default: {
    setVapidDetails() {},
    async sendNotification(sub, payload) {
      if (push.fail) throw Object.assign(new Error("nere"), { statusCode: 500 });
      push.sent.push({ to: sub.endpoint, ...JSON.parse(payload) });
    },
  },
}));

const SB = "https://sb.test";
const L1 = { id: "L1", name: "Woso Triangeln" };
let deliverNotice, flowTick, sendReminder, macSmsFollowUp;

beforeAll(async () => {
  Object.assign(process.env, {
    SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: "service-key", CRON_SECRET: "cron-test",
    VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv",
  });
  for (const k of ["SCHEMA_SUPABASE_URL", "VITE_SCHEMA_SUPABASE_URL"]) delete process.env[k];
  ({ deliverNotice } = await import("../orderFlowServer.js"));
  ({ flowTick, sendReminder } = await import("../orderFlowRoutes.js"));
  ({ macSmsFollowUp } = await import("../orderAutoSend.js"));
});

beforeEach(() => { push.sent = []; push.fail = false; });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

const SETTINGS = {
  weekday_remind: "10:00", weekday_check: "13:00", weekday_send: "20:30",
  weekend_remind: "10:00", weekend_check: "11:30", weekend_send: "13:00",
  board_overview: true, reminders_enabled: true, auto_send: false, dry_run: false, mac_sms: true,
};
const STAFF_SUB = { id: "s1", employee_id: "e1", endpoint: "https://push.test/bao", p256dh: "p", auth: "a" };
const OFFICE_SUB = { id: "b1", endpoint: "https://push.test/kontoret", p256dh: "p", auth: "a" };

/** `mac` = vad Macen svarar ('sent', 'failed'), null = den hämtar inte. `online` = den hörs av. */
function fakeDb({ mac = "sent", online = true, phone = "070-123 45 67", staffPush = false, queueDown = false, jobs = [], reminders = [], settings = SETTINGS } = {}) {
  const db = { reminders: reminders.map(r => ({ ...r })), jobs: jobs.map(j => ({ ...j })), runs: [], calls: [] };
  // Som mac_sms_report: jobbet och raderna i order_reminders får resultatet
  const macAnswers = () => {
    if (!mac) return;
    for (const j of db.jobs.filter(x => x.status === "queued")) {
      Object.assign(j, { status: mac, error: mac === "failed" ? "Meddelanden svarade inte" : null });
      for (const r of db.reminders) {
        if (r.token === j.reminder_token && r.sms_status === "queued") Object.assign(r, { status: mac, sms_status: mac, error: j.error, sms_error: j.error });
      }
    }
  };
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const u = String(url);
    if (!u.startsWith(`${SB}/rest/v1/`)) throw new Error(`Oväntat anrop: ${u}`);
    const path = decodeURIComponent(u.slice(`${SB}/rest/v1/`.length));
    const table = path.split("?")[0];
    const method = opts.method ?? "GET";
    const body = opts.body ? JSON.parse(opts.body) : null;
    db.calls.push({ method, path, body });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
    const token = path.match(/token=eq\.([^&]+)/)?.[1];

    if (table === "order_reminders") {
      if (method === "POST") { db.reminders.push(...body.map(r => ({ ...r }))); return json(body, 201); }
      const rows = db.reminders.filter(r => r.token === token);
      if (method === "PATCH") for (const r of rows) Object.assign(r, body);
      return json(rows.map(r => ({ ...r, location: L1 })));
    }
    if (table === "mac_sms_jobs") {
      if (method === "POST") {
        if (queueDown) return json({ message: "kön nere" }, 500);
        const rows = body.map(r => ({ ...r, id: `job-${db.jobs.length + 1}`, status: "queued", created_at: new Date().toISOString() }));
        db.jobs.push(...rows);
        return json(rows, 201);
      }
      const ids = path.match(/id=in\.\(([^)]*)\)/)?.[1].split(",") ?? (path.match(/[?&]id=eq\.([^&]+)/) ?? []).slice(1);
      if (method === "GET") macAnswers();
      const rows = db.jobs.filter(j => (!ids.length || ids.includes(j.id)) && (!path.includes("notified_at=is.null") || !j.notified_at));
      const before = rows.map(r => ({ ...r }));
      if (method === "PATCH") for (const j of rows) Object.assign(j, body);
      return json(method === "PATCH" ? rows : before);
    }
    if (table === "order_flow_runs") {
      if (method === "POST") { db.runs.push(...body); return json(body, 201); }
      if (method === "PATCH") { Object.assign(db.runs.at(-1), body); return json(db.runs); }
      return json(db.runs);
    }
    switch (table) {
      case "mac_helper": return json([{ token_hash: "h", last_seen: new Date(Date.now() - (online ? 5_000 : 3_600_000)).toISOString() }]);
      case "order_automation_settings": return json([settings]);
      case "locations": return json([L1]);
      case "employees": return json([{ id: "e1", name: "Bao Nguyen", active: true, location_id: "L1", employee_locations: [] }]);
      case "employee_contacts": return json(phone ? [{ employee_id: "e1", phone }] : []);
      case "staff_push_subscriptions": return json(staffPush ? [STAFF_SUB] : []);
      case "push_subscriptions": return json([OFFICE_SUB]);
      case "order_expectations": return json([{ location_id: "L1", vendor: "Kho", mode: "fixed", weekdays: [1, 2, 3, 4, 5, 6, 7], responsible_id: null, reserve_id: null }]);
      case "order_location_settings": return json([{ location_id: "L1", responsible_id: "e1", reserve_id: null, schema_mode: "auto", schema_restaurant_id: null }]);
      default: return json([]);
    }
  }));
  return db;
}

const ctx = (over = {}) => ({
  day: "2026-12-16", smsEnabled: false, macSms: true, macOnline: true,
  locationById: new Map([["L1", L1]]),
  employees: [{ id: "e1", name: "Bao Nguyen", active: true, location_id: "L1", employee_locations: [] }],
  phoneByEmployee: new Map([["e1", "070-123 45 67"]]),
  subs: [], schemaPeople: [], ...over,
});
const notice = { locationId: "L1", recipient: "Bao", items: [{ vendor: "FDC", role: "orderer" }, { vendor: "Kho", role: "orderer" }] };

describe("påminnelse via Macen", () => {
  it("läggs i SMS-kön med hälsning och länk, och ingen push går samtidigt", async () => {
    const db = fakeDb();
    const r = await deliverNotice(ctx({ subs: [STAFF_SUB] }), "remind", notice);
    expect(r).toMatchObject({ channel: "sms", status: "queued", smsStatus: "queued", recipient: "Bao" });
    expect(db.jobs).toHaveLength(1);
    expect(db.jobs[0]).toMatchObject({ kind: "reminder", phone: "+46701234567", vendor: "FDC, Kho", location_names: ["Woso Triangeln"] });
    expect(db.jobs[0].body).toContain("Hej Bao! Beställningen till FDC och Kho för Woso Triangeln saknas i dag.");
    expect(db.jobs[0].body).toContain(`paminn=${db.reminders[0].token}`);
    expect(db.jobs[0].reminder_token).toBe(db.reminders[0].token);
    expect(db.reminders.map(x => x.status)).toEqual(["queued", "queued"]);
    expect(push.sent).toEqual([]);
  });

  it("Macen av: push i mobilen i stället", async () => {
    const db = fakeDb();
    const r = await deliverNotice(ctx({ macOnline: false, subs: [STAFF_SUB] }), "remind", notice);
    expect(r).toMatchObject({ channel: "push", status: "sent" });
    expect(db.jobs).toEqual([]);
    expect(push.sent).toHaveLength(1);
  });

  it("Macen av och inga notiser: inget skickas, och raden säger varför", async () => {
    const db = fakeDb();
    const r = await deliverNotice(ctx({ macOnline: false }), "remind", notice);
    expect(r).toMatchObject({ channel: "none", status: "no_contact", macOff: true });
    expect(db.reminders[0]).toMatchObject({ status: "no_contact", sms_status: "skipped", sms_error: "Macen var av" });
  });

  it("nummer saknas: push, annars 'no_phone'", async () => {
    fakeDb();
    const noPhone = { phoneByEmployee: new Map() };
    expect(await deliverNotice(ctx({ ...noPhone, subs: [STAFF_SUB] }), "remind", notice)).toMatchObject({ channel: "push", status: "sent" });
    expect(await deliverNotice(ctx(noPhone), "remind", notice)).toMatchObject({ status: "no_contact", smsStatus: "no_phone", macOff: false });
  });

  it("kön går inte att skriva till: push, och inget kastas", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = fakeDb({ queueDown: true });
    const r = await deliverNotice(ctx({ subs: [STAFF_SUB] }), "remind", notice);
    expect(r).toMatchObject({ channel: "push", status: "sent" });
    expect(db.reminders[0]).toMatchObject({ channel: "push", status: "sent", sms_status: "failed" });
  });

  it("torrkörning: säger SMS men skriver inget", async () => {
    const db = fakeDb();
    expect(await deliverNotice(ctx(), "remind", notice, { dry: true })).toMatchObject({ channel: "sms", dry: true });
    expect(db.calls).toEqual([]);
  });
});

describe('"Påminn nu" väntar på Macens svar', () => {
  const remind = async () => {
    const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await sendReminder({ method: "POST", headers: { authorization: "Bearer cron-test" }, body: { locationId: "L1", vendor: "Kho", recipient: "Bao" } }, res);
    return res;
  };

  it("skickat", async () => {
    const db = fakeDb();
    const res = await remind();
    expect(res.code).toBe(200);
    expect(res.body).toMatchObject({ channel: "sms", status: "sent" });
    expect(db.reminders[0]).toMatchObject({ step: "manual", status: "sent", sms_status: "sent" });
    expect(db.jobs[0].notified_at).toBeTruthy();
  });

  it("misslyckas SMS:et går det som push", async () => {
    const db = fakeDb({ mac: "failed", staffPush: true });
    const res = await remind();
    expect(res.body).toMatchObject({ channel: "push", status: "sent", smsStatus: "failed" });
    expect(push.sent.map(p => p.to)).toEqual([STAFF_SUB.endpoint]);
    expect(db.reminders[0]).toMatchObject({ channel: "push", status: "sent", sms_status: "failed" });
  });

  it("misslyckas SMS:et utan push sägs det", async () => {
    fakeDb({ mac: "failed" });
    expect((await remind()).body).toMatchObject({ channel: "sms", status: "failed", error: "Meddelanden svarade inte" });
  });

  it("Macen hinner inte svara: väntar, inget skickas en gång till", async () => {
    const db = fakeDb({ mac: null });
    const r = await deliverNotice(ctx({ subs: [STAFF_SUB] }), "manual", notice, { waitMs: 1 });
    expect(r).toMatchObject({ channel: "sms", status: "queued" });
    expect(db.jobs).toHaveLength(1);
    expect(push.sent).toEqual([]);
  });
});

describe("klockan", () => {
  const tick = async (clock) => {
    vi.useFakeTimers({ now: new Date(clock), toFake: ["Date"] });
    const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await flowTick({ query: {}, method: "POST", headers: { authorization: "Bearer cron-test" } }, res);
    vi.useRealTimers();
    return res;
  };

  it("10:00: SMS i kön en gång, och kontoret störs inte när det gick bra", async () => {
    const db = fakeDb();
    const first = await tick("2026-12-16T09:00:00Z");
    expect(first.code).toBe(200);
    expect(first.body.notices).toMatchObject([{ recipient: "Bao Nguyen", vendors: ["Kho"], status: "queued" }]);
    expect(db.runs.at(-1)).toMatchObject({ step: "remind", status: "done", summary: { waiting: 1, notices: 1, sent: 0, queued: 1 } });
    await tick("2026-12-16T09:05:00Z");
    expect(db.jobs).toHaveLength(1);
    expect(db.jobs[0].notified_at).toBeTruthy();
    expect(db.reminders[0].status).toBe("sent");
    expect(push.sent).toEqual([]);
  });

  it("Macen av: kontoret får veta vem som inte blev påmind", async () => {
    const db = fakeDb({ online: false });
    await tick("2026-12-16T09:00:00Z");
    expect(db.jobs).toEqual([]);
    expect(push.sent).toMatchObject([{
      to: OFFICE_SUB.endpoint, title: "En påminnelse gick inte iväg (Macen är av)", body: "Bao · Woso Triangeln: Kho",
    }]);
  });

  it("SMS via Macen avslaget: push som förut, Macen frågas inte", async () => {
    const db = fakeDb({ settings: { ...SETTINGS, mac_sms: false }, staffPush: true });
    const r = await tick("2026-12-16T09:00:00Z");
    expect(r.body.notices[0]).toMatchObject({ channel: "push", status: "sent" });
    expect(db.calls.some(c => c.path.startsWith("mac_"))).toBe(false);
  });
});

describe("macSmsFollowUp och påminnelser", () => {
  const job = over => ({ id: "j1", kind: "reminder", reminder_token: "t1", vendor: "Kho", contact_label: "Bao", phone: "+46701234567", body: "x", status: "failed", error: "fel", created_at: new Date().toISOString(), ...over });
  const row = { token: "t1", step: "remind", vendor: "Kho", employee_id: "e1", recipient_name: "Bao", channel: "sms", status: "failed", sms_status: "failed" };

  it("misslyckat SMS går som push till personen, utan att kontoret störs", async () => {
    const db = fakeDb({ jobs: [job()], reminders: [row], staffPush: true });
    await macSmsFollowUp();
    expect(push.sent.map(p => p.to)).toEqual([STAFF_SUB.endpoint]);
    expect(db.reminders[0]).toMatchObject({ channel: "push", status: "sent" });
    await macSmsFollowUp();
    expect(push.sent).toHaveLength(1);
  });

  it("utan push får kontoret veta det, och orderloggen rörs inte", async () => {
    const db = fakeDb({ jobs: [job()], reminders: [row] });
    await macSmsFollowUp();
    expect(push.sent).toMatchObject([{ to: OFFICE_SUB.endpoint, title: "SMS från Macen: något gick inte iväg", body: "Påminnelsen till Bao (Kho) gick inte fram" }]);
    expect(db.calls.some(c => c.path.startsWith("order_send_log"))).toBe(false);
  });

  it("aldrig hämtat av Macen: räknas som misslyckat efter en kvart", async () => {
    const old = new Date(Date.now() - 20 * 60_000).toISOString();
    const db = fakeDb({ mac: null, jobs: [job({ status: "queued", error: null, created_at: old })], reminders: [{ ...row, status: "queued", sms_status: "queued" }] });
    await macSmsFollowUp();
    expect(db.jobs[0].status).toBe("failed");
    expect(db.reminders[0]).toMatchObject({ status: "failed", sms_status: "failed" });
    expect(db.calls.some(c => c.path.startsWith("order_send_log"))).toBe(false);
  });
});
