import { afterEach, describe, expect, it, vi } from "vitest";
import { createPurchaseList, createSession, listUrl, pickAccount } from "../tingstad.js";

afterEach(() => vi.unstubAllGlobals());

function response(status, body, cookies = []) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { getSetCookie: () => cookies, get: () => null },
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    json: async () => body,
  };
}

// Fake tingstad.com: `known` article numbers can be added, everything else answers 500.
function mockTingstad({ known = [], loginWorks = true } = {}) {
  const calls = [];
  let loggedIn = false;
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const path = new URL(url).pathname;
    const body = opts.body && opts.headers["Content-Type"]?.includes("json") ? JSON.parse(opts.body) : null;
    calls.push({ path, body, cookie: opts.headers.Cookie });
    if (path === "/se-sv") return response(200, "<html>", ["CartNode=abc; path=/"]);
    if (path === "/se-sv/fixed/login") {
      loggedIn = loginWorks;
      return response(200, { status: loginWorks ? "ok" : "error" }, loginWorks ? ["Login=tok; path=/; HttpOnly"] : []);
    }
    if (path === "/UserLogin/LoginUser") return response(200, "<html>");
    if (path === "/se-sv/fixed/getlogindetails") {
      return response(200, [{ Key: "user_id", Value: "1" }, { Key: "successful_login", Value: loggedIn }]);
    }
    if (path.endsWith("/createlistandaddproduct")) {
      return known.includes(body.productNumber)
        ? response(200, { status: "ok", data: { listId: 4711, listName: body.name } })
        : response(500, "<div>Internt fel</div>");
    }
    if (path.endsWith("/addtolist")) {
      return known.includes(body.productNumber) ? response(200, { status: "ok" }) : response(500, "<div>Internt fel</div>");
    }
    return response(404, "");
  }));
  return calls;
}

describe("pickAccount", () => {
  const raw = JSON.stringify({
    "Woso Emporia": { username: "emporia", password: "x" },
    default: { username: "main", password: "y" },
  });

  it("matches the location name case-insensitively", () => {
    expect(pickAccount(raw, { locationName: "woso emporia" }).username).toBe("emporia");
  });

  it("falls back to default", () => {
    expect(pickAccount(raw, { locationName: "Chao Centralen" }).username).toBe("main");
  });

  it("throws when nothing matches and there is no default", () => {
    const only = JSON.stringify({ "Woso Emporia": { username: "emporia", password: "x" } });
    expect(() => pickAccount(only, { locationName: "T7" })).toThrow(/Inget Tingstad-konto/);
  });

  it("throws when the env variable is missing", () => {
    expect(() => pickAccount(undefined, { locationName: "T7" })).toThrow(/TINGSTAD_ACCOUNTS saknas/);
  });
});

describe("login", () => {
  it("keeps cookies between requests", async () => {
    const calls = mockTingstad();
    const session = createSession();
    await session.login({ username: "u", password: "p" });
    const check = calls.find((c) => c.path === "/se-sv/fixed/getlogindetails");
    expect(check.cookie).toContain("CartNode=abc");
    expect(check.cookie).toContain("Login=tok");
  });

  it("throws when Tingstad does not report a successful login", async () => {
    mockTingstad({ loginWorks: false });
    await expect(createSession().login({ username: "u", password: "bad" })).rejects.toThrow(/misslyckades/);
  });
});

describe("createPurchaseList", () => {
  it("creates the list with the first article and adds the rest", async () => {
    const calls = mockTingstad({ known: ["7981", "143138"] });
    const result = await createPurchaseList(createSession(), "wOrder Emporia", [
      { name: "Servett", quantity: 2, tingstad_id: "7981", tingstad_alt_id: null },
      { name: "Bägare", quantity: 5, tingstad_id: "143138", tingstad_alt_id: null },
    ]);
    expect(result.listId).toBe(4711);
    expect(result.url).toBe(listUrl(4711));
    expect(result.added.map((a) => a.artnr)).toEqual(["7981", "143138"]);
    expect(result.failed).toEqual([]);
    const add = calls.find((c) => c.path.endsWith("/addtolist"));
    expect(add.body).toEqual({ id: 4711, productNumber: "143138", quantity: 5, ticketId: "" });
  });

  it("falls back to the alternative article and reports what failed", async () => {
    mockTingstad({ known: ["ALT1", "7981"] });
    const result = await createPurchaseList(createSession(), "wOrder", [
      { name: "Slut", quantity: 1, tingstad_id: "GONE", tingstad_alt_id: "ALT1" },
      { name: "Finns ej", quantity: 1, tingstad_id: "NOPE", tingstad_alt_id: null },
      { name: "Servett", quantity: 3, tingstad_id: "7981", tingstad_alt_id: null },
      { name: "Omappad", quantity: 1, tingstad_id: null, tingstad_alt_id: null },
    ]);
    expect(result.added).toEqual([
      { name: "Slut", artnr: "ALT1", quantity: 1, usedAlt: true },
      { name: "Servett", artnr: "7981", quantity: 3, usedAlt: false },
    ]);
    expect(result.failed.map((f) => f.name)).toEqual(["Finns ej", "Omappad"]);
  });

  it("returns no list when nothing could be added", async () => {
    mockTingstad({ known: [] });
    const result = await createPurchaseList(createSession(), "wOrder", [
      { name: "Finns ej", quantity: 1, tingstad_id: "NOPE", tingstad_alt_id: null },
    ]);
    expect(result.listId).toBeNull();
    expect(result.url).toBeNull();
    expect(result.failed).toHaveLength(1);
  });
});
