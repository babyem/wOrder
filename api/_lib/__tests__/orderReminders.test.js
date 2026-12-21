import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Serverdelen av påminnelserna: SMS via 46elks och att en notis aldrig skickas två gånger.
// fetch stubbas: Supabase REST och 46elks.

const SB = "https://sb.test";
let deliverNotice, sendSms, claimRun, smsEnabled, flowTick;

beforeAll(async () => {
  process.env.SUPABASE_URL = SB;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  process.env.ELKS_API_USERNAME = "u123";
  process.env.ELKS_API_PASSWORD = "p456";
  process.env.ELKS_FROM = "wOrder";
  process.env.CRON_SECRET = "cron-test";
  ({ deliverNotice, claimRun, smsEnabled } = await import("../orderFlowServer.js"));
  ({ flowTick } = await import("../orderFlowRoutes.js"));
  ({ sendSms } = await import("../elks.js"));
});

afterEach(() => vi.unstubAllGlobals());

/** Stubbar fetch och sparar anropen. `insertConflict` = raderna finns redan (unik nyckel). */
function mockFetch({ insertConflict = false, claimed = true } = {}) {
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const method = opts.method ?? "GET";
    calls.push({ url: String(url), method, body: opts.body, headers: opts.headers });
    if (String(url).startsWith("https://api.46elks.com")) {
      return new Response(JSON.stringify({ id: "s1", status: "created" }), { status: 200 });
    }
    if (method === "POST" && String(url).includes("/order_reminders")) {
      if (insertConflict) {
        return new Response(JSON.stringify({ message: 'duplicate key value violates unique constraint "order_reminders_once"' }), { status: 409 });
      }
      return new Response(opts.body, { status: 201 });
    }
    if (method === "POST" && String(url).includes("/order_flow_runs")) {
      return new Response(claimed ? opts.body : "[]", { status: 201 });
    }
    return new Response("[]", { status: 200 });
  }));
  return calls;
}

const ctx = () => ({
  day: "2026-12-14",
  settings: { smsFallback: true, autoSend: false, reminderTexts: { sv: null, vi: null } },
  now: new Date("2026-12-14T10:00:00Z"),
  smsEnabled: true,
  locationById: new Map([["L1", { id: "L1", name: "Woso Triangeln" }]]),
  employees: [{ id: "e1", name: "Bao Nguyen", active: true, location_id: "L1", employee_locations: [] }],
  phoneByEmployee: new Map([["e1", "070-123 45 67"]]),
  subs: [],
  schemaPeople: [],
});

const notice = { locationId: "L1", recipient: "Bao", items: [{ vendor: "Kho", role: "orderer" }] };

describe("sendSms", () => {
  it("skickar till 46elks med inloggning och formulärfält", async () => {
    const calls = mockFetch();
    const r = await sendSms("+46701234567", "Hej");
    expect(r).toEqual({ ok: true, id: "s1" });
    const call = calls[0];
    expect(call.url).toBe("https://api.46elks.com/a1/sms");
    expect(call.headers.Authorization).toBe(`Basic ${Buffer.from("u123:p456").toString("base64")}`);
    expect(Object.fromEntries(new URLSearchParams(call.body))).toEqual({ from: "wOrder", to: "+46701234567", message: "Hej" });
  });

  it("ger fel i stället för att kasta när 46elks saknas", async () => {
    const user = process.env.ELKS_API_USERNAME;
    delete process.env.ELKS_API_USERNAME;
    const calls = mockFetch();
    const r = await sendSms("+46701234567", "Hej");
    process.env.ELKS_API_USERNAME = user;
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe("SMS av (46elks används inte än)", () => {
  it("smsEnabled är av även med 46elks inställt och reglaget på", () => {
    expect(smsEnabled({ smsFallback: true })).toBe(false);
  });

  it("utan push loggas 'ingen push' och inget SMS skickas", async () => {
    const calls = mockFetch();
    const c = ctx();
    c.smsEnabled = false;
    const r = await deliverNotice(c, "remind", notice);
    expect(r).toMatchObject({ channel: "none", status: "no_contact", smsStatus: "skipped" });
    expect(calls.some(x => x.url.startsWith("https://api.46elks.com"))).toBe(false);
  });
});

describe("deliverNotice (SMS-vägen, när den slås på)", () => {
  it("utan push går påminnelsen som SMS och loggas", async () => {
    const calls = mockFetch();
    const r = await deliverNotice(ctx(), "remind", notice);
    expect(r).toMatchObject({ recipient: "Bao", channel: "sms", status: "sent", smsStatus: "sent" });

    const insert = calls.find(c => c.method === "POST" && c.url.includes("/order_reminders"));
    const [row] = JSON.parse(insert.body);
    expect(row).toMatchObject({ step: "remind", vendor: "Kho", employee_id: "e1", recipient_name: "Bao" });

    const sms = calls.find(c => c.url.startsWith("https://api.46elks.com"));
    const message = new URLSearchParams(sms.body).get("message");
    expect(message).toContain('Hej Bao! Kho saknas i dag. Beställ nu eller tryck "Ingen beställning".\n');
    expect(message).toContain(`/order/woso-triangeln?leverantor=Kho&anstalld=e1&paminn=${row.token}`);
    expect(new URLSearchParams(sms.body).get("to")).toBe("+46701234567");

    const update = calls.find(c => c.method === "PATCH" && c.url.includes(`token=eq.${row.token}`));
    expect(JSON.parse(update.body)).toMatchObject({ channel: "sms", status: "sent", sms_status: "sent" });
  });

  it("skickar inget när samma påminnelse redan finns i dag", async () => {
    const calls = mockFetch({ insertConflict: true });
    const r = await deliverNotice(ctx(), "remind", notice);
    expect(r.status).toBe("already_sent");
    expect(calls.some(c => c.url.startsWith("https://api.46elks.com"))).toBe(false);
    expect(calls.some(c => c.method === "PATCH")).toBe(false);
  });

  it("utan push och telefon loggas att kontakt saknas", async () => {
    const calls = mockFetch();
    const c = ctx();
    c.phoneByEmployee = new Map();
    const r = await deliverNotice(c, "check", notice);
    expect(r).toMatchObject({ channel: "none", status: "no_contact", smsStatus: "no_phone" });
    expect(calls.some(x => x.url.startsWith("https://api.46elks.com"))).toBe(false);
  });

  it("torrkörning skriver och skickar inget", async () => {
    const calls = mockFetch();
    const r = await deliverNotice(ctx(), "remind", notice, { dry: true });
    expect(r).toMatchObject({ channel: "sms", dry: true });
    expect(calls).toHaveLength(0);
  });
});

describe("flowTick", () => {
  const call = async () => {
    const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
    await flowTick({ query: {}, method: "POST", headers: { authorization: "Bearer cron-test" } }, res);
    return res;
  };

  it("utan något att göra: fem små frågor och sedan klart", async () => {
    const calls = mockFetch();
    const res = await call();
    expect(res.code).toBe(200);
    expect(res.body).toMatchObject({ idle: true, step: null, remindersEnabled: false });
    expect(calls.map(c => new URL(c.url).pathname)).toEqual([
      "/rest/v1/order_automation_settings",
      "/rest/v1/order_flow_runs",
      "/rest/v1/vendors",
      "/rest/v1/order_day_overrides",
      "/rest/v1/location_deviations",
    ]);
  });

  it("påminner bara om leverantörer med Påminn personalen på", async () => {
    const tables = {
      order_automation_settings: [{
        id: 1, reminders_enabled: true, auto_send: false, mac_sms: false,
        weekday_remind: "11:00", weekday_check: "13:00", weekday_send: "19:30",
        weekend_remind: "11:00", weekend_check: "11:30", weekend_send: "13:00",
      }],
      locations: [{ id: "L1", name: "Woso Triangeln" }],
      employees: [{ id: "e1", name: "Bao", active: true, location_id: "L1", employee_locations: [] }],
      // Båda väntas på torsdagar och ingen av dem är beställd
      order_expectations: ["Kho", "Gården Malmö"].map(vendor => ({ location_id: "L1", vendor, mode: "fixed", weekdays: [4], responsible_id: null, reserve_id: null })),
      "rpc/location_orderers": [{ location_id: "L1", employee_name: "Bao" }],
    };
    const run = async (now, vendors) => {
      vi.stubGlobal("fetch", vi.fn(async url => {
        const path = new URL(String(url)).pathname.replace("/rest/v1/", "");
        return new Response(JSON.stringify(path === "vendors" ? vendors : tables[path] ?? []), { status: 200 });
      }));
      const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
      await flowTick({ query: { dry: "1", now }, method: "POST", headers: { authorization: "Bearer cron-test" } }, res);
      return res.body;
    };
    const vendors = [{ id: "v1", name: "Kho", remind_staff: true }, { id: "v2", name: "Gården Malmö", remind_staff: false }];

    for (const [now, step] of [["2026-12-17T10:02:00Z", "remind"], ["2026-12-17T12:02:00Z", "check"]]) {
      const body = await run(now, vendors);
      expect(body.step).toBe(step);
      expect(body.notices.map(n => [n.recipient, n.vendors])).toEqual([["Bao", ["Kho"]]]);
    }
    const off = await run("2026-12-17T10:02:00Z", vendors.map(v => ({ ...v, remind_staff: false })));
    expect(off).toMatchObject({ step: "remind", notices: [] });

    // Stängt den dagen: ingen påminns. Med "beställ dagen före" påminns de på onsdagen i stället.
    const closed = { location_ids: ["L1"], from_day: "2026-12-17", to_day: "2026-12-17", kind: "closed", order_by: null, order_before: false };
    tables.location_deviations = [closed];
    expect(await run("2026-12-17T10:02:00Z", vendors)).toMatchObject({ step: "remind", notices: [] });
    expect(await run("2026-12-16T10:02:00Z", vendors)).toMatchObject({ step: "remind", notices: [] });
    tables.location_deviations = [{ ...closed, order_before: true }];
    expect(await run("2026-12-17T10:02:00Z", vendors)).toMatchObject({ step: "remind", notices: [] });
    const before = await run("2026-12-16T10:02:00Z", vendors);
    expect(before.notices.map(n => [n.recipient, n.vendors])).toEqual([["Bao", ["Kho"]]]);
  });

  it("verksamhetens beställ senast flyttar leverantörens utskick", async () => {
    const tables = {
      order_automation_settings: [{
        id: 1, reminders_enabled: false, auto_send: true,
        weekday_remind: "11:00", weekday_check: "13:00", weekday_send: "19:30",
        weekend_remind: "11:00", weekend_check: "11:30", weekend_send: "13:00",
      }],
      vendors: [{ id: "v1", name: "Kho" }, { id: "v2", name: "FDC" }],
      order_expectations: [{ location_id: "L1", vendor: "Kho", mode: "fixed", weekdays: [4] }],
      location_deviations: [{ location_ids: ["L1"], from_day: "2026-12-17", to_day: "2026-12-17", kind: "time", order_by: "10:00", order_before: false }],
    };
    vi.stubGlobal("fetch", vi.fn(async url => {
      const path = new URL(String(url)).pathname.replace("/rest/v1/", "");
      return new Response(JSON.stringify(tables[path] ?? []), { status: 200 });
    }));
    const { loadFlowState } = await import("../orderFlowServer.js");
    const { sendTimes } = await loadFlowState(new Date("2026-12-17T08:00:00Z"));
    expect(sendTimes.map(v => v.day_overrides.map(o => o.send_time))).toEqual([["10:00"], []]);
  });

  it("kräver CRON_SECRET eller inloggad admin", async () => {
    mockFetch();
    const res = { code: 0, status(c) { this.code = c; return this; }, json() { return this; }, end() { return this; } };
    await flowTick({ query: {}, method: "POST", headers: {} }, res);
    expect(res.code).toBe(401);
  });
});

describe("claimRun", () => {
  it("bara det första anropet får köra steget", async () => {
    mockFetch({ claimed: true });
    expect(await claimRun("2026-12-14", "remind")).toBe(true);
    const calls = mockFetch({ claimed: false });
    expect(await claimRun("2026-12-14", "remind")).toBe(false);
    expect(calls[0].url).toContain("order_flow_runs?on_conflict=day,step");
    expect(calls[0].headers.Prefer).toContain("ignore-duplicates");
  });
});
