import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Notisen om en ny order när den är en extra beställning eller kommer efter dagens utskick.
// Supabase, Telegram och ntfy är låtsade, inget skickas på riktigt.

const SB = "https://sb.test";
const LOC = "11111111-2222-4333-8444-555555555555";
let handler;

beforeAll(async () => {
  process.env.SUPABASE_URL = SB;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  process.env.SUPABASE_ANON_KEY = "anon-key";
  process.env.TELEGRAM_TOKEN = "tg-test";
  process.env.TELEGRAM_CHAT_ID = "1";
  delete process.env.WEBHOOK_SECRET;
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  vi.resetModules();
  ({ default: handler } = await import("../../new-order.js"));
});

// Tisdag 15 december 14:51 svensk tid: Khos utskick 13:30 har gått, det vanliga 20:30 har inte det
beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-15T13:51:30Z"), toFake: ["Date"] }));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const line = (name, quantity, vendor = "Kho") => ({
  product_id: `p-${name}`, quantity, vendor_override: null, unit_override: null, notify_excluded: false,
  product: { name, unit: "st", vendor },
});
const FIRST = {
  id: "o-1", location_id: LOC, status: "pending", created_at: "2026-12-15T09:54:00Z", deleted_at: null,
  done_vendors: ["Kho"], no_order_vendor: null, items: [line("Lax Bowl", 2), line("Hanh Tim", 1)],
};
const SECOND = {
  id: "o-2", location_id: LOC, status: "pending", created_at: "2026-12-15T13:51:00Z", deleted_at: null,
  done_vendors: [], no_order_vendor: null, items: [line("Lax Bowl", 4), line("Ris", 1)],
  location: { id: LOC, name: "Woso Emporia", chefsculinar_customer_id: null },
};
const NEW_ITEM = { ...SECOND, items: [line("Ris", 1)] };
const SETTINGS = {
  id: 1, weekday_remind: "14:00", weekday_check: "17:00", weekday_send: "20:30", weekend_remind: "10:00", weekend_check: "12:00",
  weekend_send: "13:00", board_overview: true, reminders_enabled: true, auto_send: true, dry_run: false, mac_sms: true, chefs_auto: false,
};

function mockWorld({ order = SECOND, others = [FIRST], settings = SETTINGS, itemsAfter = 0, merged = false, broken = false, ran = true } = {}) {
  const sent = { telegram: [], ntfy: [] };
  const calls = [];
  let itemReads = 0;
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const u = String(url);
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (u.startsWith("https://api.telegram.org/")) { sent.telegram.push(JSON.parse(opts.body)); return json({}); }
    if (u.startsWith("https://ntfy.sh/")) { sent.ntfy.push(JSON.parse(opts.body)); return json({}); }
    const path = u.slice(`${SB}/rest/v1/`.length);
    calls.push({ path, key: opts.headers?.apikey });
    if (path.startsWith("orders?id=eq.")) {
      return json([{ id: SECOND.id, created_at: SECOND.created_at, note: null, no_order_vendor: null, is_merged: merged, locations: { name: "Woso Emporia" }, employees: { name: "Bao" } }]);
    }
    if (path.startsWith("order_items?")) return json(itemReads++ < itemsAfter ? [] : order.items);
    if (broken) return json({ message: "nere" }, 500);
    if (path.startsWith("orders?") && path.includes("&id=eq.")) return json([order]);
    if (path.startsWith("orders?") && path.includes("&id=neq.")) return json(others);
    if (path.startsWith("orders?")) return json(path.includes("status=eq.pending") ? [order] : [order, ...others]);
    if (path.startsWith("order_automation_settings")) return json([settings]);
    if (path.startsWith("order_flow_runs")) return json(ran ? [{ step: "send:v-kho", status: "done", started_at: "2026-12-15T12:30:01Z" }] : []);
    if (path.startsWith("vendors")) {
      return json([
        { id: "v-kho", name: "Kho", contacts: [{ type: "phone", value: "0702" }], send_weekday: "13:30", send_weekend: "13:00", extra_minutes: 10 },
        { id: "v-g", name: "Gården Malmö", contacts: [{ type: "email", value: "order@garden.test" }], extra_minutes: 10 },
      ]);
    }
    if (path === "rpc/vendor_last_sends") return json([{ vendor_name: "Kho", channel: "sms", contact_value: "0702" }]);
    if (path === "rpc/order_item_history" || /^(order_duplicate_dismissals|order_auto_sends|order_send_log|order_day_overrides|location_deviations)\?/.test(path)) return json([]);
    throw new Error(`oväntat anrop ${path}`);
  }));
  return { sent, calls };
}

async function call(req) {
  const out = { status: 0, body: undefined, headers: {} };
  const res = {
    setHeader: (k, v) => { out.headers[k] = v; },
    status: s => { out.status = s; return res; },
    json: b => { out.body = b; return res; },
    end: () => res,
  };
  await handler({ headers: {}, query: {}, ...req }, res);
  return out;
}
const newOrder = () => call({ method: "POST", body: { record: { id: SECOND.id } } });

describe("notisen om en ny order", () => {
  it("är en egen notis när butiken redan har fått en order skickad i dag", async () => {
    const { sent } = mockWorld();
    expect((await newOrder()).status).toBe(200);
    expect(sent.ntfy[0].title).toBe("Extra beställning ⚠️");
    expect(sent.telegram[0].text).toContain("Extra beställning — Woso Emporia");
    for (const text of [sent.ntfy[0].message, sent.telegram[0].text]) {
      expect(text).toContain("⚠️ Beställde även 10:54, redan skickat");
      expect(text).toContain("⚠️ Samma varor då: Lax Bowl 2");
      expect(text).toContain("⚠️ Skickas inte av sig själv, kolla på tavlan");
      expect(text).toContain("Ris");
    }
  });

  it("bara nya varor: säger när den extra beställningen går", async () => {
    const { sent } = mockWorld({ order: NEW_ITEM });
    await newOrder();
    expect(sent.ntfy[0].title).toBe("Extra beställning ⚠️");
    expect(sent.ntfy[0].message).toContain("⚠️ Beställde även 10:54, redan skickat\n⚠️ Skickas automatiskt ca 15:05");
  });

  it("före dagens utskick, eller i torrkörning: inget om när den går", async () => {
    const early = mockWorld({ order: NEW_ITEM, ran: false });
    await newOrder();
    expect(early.sent.ntfy[0].message).not.toContain("Skickas");
    expect(early.calls.some(c => c.path.startsWith("order_duplicate_dismissals"))).toBe(false);
    const dry = mockWorld({ order: NEW_ITEM, settings: { ...SETTINGS, dry_run: true } });
    await newOrder();
    expect(dry.sent.ntfy[0].message).not.toContain("Skickas");
  });

  it("dagens första order efter utskicket: vanlig notis som säger när den går", async () => {
    const { sent } = mockWorld({ others: [] });
    await newOrder();
    expect(sent.ntfy[0].title).toBe("New Order 🛒");
    expect(sent.ntfy[0].message).toContain("⚠️ Skickas automatiskt ca 15:05");
    expect(sent.ntfy[0].message).not.toContain("Beställde även");
  });

  it("går iväg som vanligt när läget inte går att läsa", async () => {
    const { sent } = mockWorld({ broken: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await newOrder()).status).toBe(200);
    expect(sent.ntfy[0].title).toBe("New Order 🛒");
    expect(sent.ntfy[0].message).toContain("Lax Bowl 4 st");
    expect(sent.ntfy[0].message).not.toContain("⚠️");
  });

  it("väntar in raderna när webhooken hinner före dem", async () => {
    const { sent } = mockWorld({ itemsAfter: 1 });
    await newOrder();
    expect(sent.ntfy[0].message).toContain("Lax Bowl 4 st");
  });

  it("en ihopslagen order är ingen extra beställning", async () => {
    const { sent } = mockWorld({ merged: true });
    await newOrder();
    expect(sent.ntfy[0].title).toBe("New Order 🛒");
  });
});
