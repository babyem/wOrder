import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Det automatiska utskicket (fas 4) mot en låtsad Supabase: vad som skickas, torrkörning,
// och att samma order aldrig mailas två gånger till samma leverantör.

const SB = "https://sb.test";
let runAutoSend, DEFAULT_FLOW_SETTINGS;

beforeAll(async () => {
  process.env.SUPABASE_URL = SB;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  process.env.SUPABASE_ANON_KEY = "anon-key";
  ({ runAutoSend } = await import("../orderAutoSend.js"));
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
const VENDORS = [
  { name: "Gården Malmö", contacts: [{ type: "email", value: "order@garden.test" }, { type: "phone", value: "0701" }] },
  { name: "Kho", contacts: [{ type: "email", value: "kho@test" }, { type: "phone", value: "0702" }] },
];
const LAST = [
  { vendor_name: "Gården Malmö", channel: "email", contact_value: "order@garden.test" },
  { vendor_name: "Kho", channel: "sms", contact_value: "0702" },
];

/**
 * Låtsad Supabase med en riktig unik nyckel på order_auto_sends (day, order_id, vendor), så att
 * två körningar i rad beter sig som mot databasen.
 */
function fakeDb({ doneVendors = [], emailFails = false } = {}) {
  const autoRows = new Map();
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const u = String(url);
    const method = opts.method ?? "GET";
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url: u, method, body });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

    if (u.endsWith("/functions/v1/send-email")) {
      return emailFails ? json({ error: { message: "Resend nere" } }, 500) : json({ success: true, id: "mail-1" });
    }
    const path = u.slice(`${SB}/rest/v1/`.length);
    if (path.startsWith("orders?select=status")) return json([{ status: "pending", deleted_at: null, done_vendors: doneVendors }]);
    if (path.startsWith("orders?")) return json([ORDER]);
    if (path.startsWith("vendors?")) return json(VENDORS);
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
    if (path.startsWith("order_auto_sends?id=eq.")) {
      const id = path.split("eq.")[1];
      for (const r of autoRows.values()) if (r.id === id) Object.assign(r, body);
      return json([]);
    }
    if (path === "order_send_log") return json(body, 201);
    if (path === "rpc/mark_vendor_sent") return json(null);
    return json([]);
  }));
  return { calls, autoRows, emails: () => calls.filter(c => c.url.endsWith("/send-email")) };
}

const ctx = (dryRun) => ({
  day: "2026-12-14",
  now: new Date("2026-12-14T19:35:00Z"),
  settings: { ...DEFAULT_FLOW_SETTINGS, autoSend: true, dryRun },
});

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
});
