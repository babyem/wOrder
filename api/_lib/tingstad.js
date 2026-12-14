// api/_lib/tingstad.js — server-side client for tingstad.com (Litium B2B shop).
//
// Tingstad's CART is bound to the browser session, so a server can never fill the cart
// the user sees. Their purchase LISTS ("favoritlistor") are bound to the account, so
// we log in here, create a list with the order's articles, and the user opens that
// list on tingstad.com in their own session, buys all and checks out (incl. choosing
// delivery address) themselves.
//
// Endpoints (taken from Tingstad's own tingstad-dashboard.js, verified 2026-12-14):
//   POST /se-sv/fixed/login                                   { username, password, rememberMe }
//   GET  /se-sv/fixed/getlogindetails                         → [{ Key, Value }], successful_login: true
//   POST /se-sv/fixed/customerproductlists/createlistandaddproduct { name, productNumber, quantity }
//        → { status: "ok", data: { listId, listName } }
//   POST /se-sv/fixed/customerproductlists/addtolist          { id, productNumber, quantity, ticketId }
//        → { status: "ok" }; unknown article → HTTP 500

const BASE = "https://www.tingstad.com";
const PREFIX = "/se-sv";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export function listUrl(listId) {
  return `${BASE}${PREFIX}/nya-mina-sidor/favoritlistor/lista?listId=${encodeURIComponent(listId)}`;
}

// Picks the Tingstad login for a store. TINGSTAD_ACCOUNTS is JSON keyed by location
// name or location id, with an optional "default":
//   { "Woso Emporia": { "username": "...", "password": "..." }, "default": { ... } }
// Several stores may point at the same login (one account, several delivery addresses).
export function pickAccount(raw, { locationId, locationName } = {}) {
  if (!raw) throw new Error("TINGSTAD_ACCOUNTS saknas i miljövariabler");
  let accounts;
  try {
    accounts = JSON.parse(raw);
  } catch {
    throw new Error("TINGSTAD_ACCOUNTS är inte giltig JSON");
  }
  const wanted = [locationId, locationName].filter(Boolean).map((v) => String(v).trim().toLowerCase());
  const key =
    Object.keys(accounts).find((k) => wanted.includes(k.trim().toLowerCase())) ??
    (accounts.default ? "default" : null);
  const account = key ? accounts[key] : null;
  if (!account?.username || !account?.password) {
    throw new Error(`Inget Tingstad-konto konfigurerat för ${locationName || locationId || "butiken"}`);
  }
  return account;
}

// A logged-in (or about to be) Tingstad session: a cookie jar plus request helpers.
export function createSession() {
  const jar = new Map();

  const store = (res) => {
    const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const line of cookies) {
      const pair = line.split(";")[0];
      const eq = pair.indexOf("=");
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
  };

  // "POST /se-sv/fixed/x 302 → GET / 200" for the latest request — shown when it fails.
  let trail = "";

  // Follows redirects by hand so cookies set on a 302 are kept.
  async function request(path, { method = "GET", headers = {}, body } = {}) {
    let url = new URL(path, BASE).toString();
    let res;
    const hops = [];
    for (let hop = 0; hop < 6; hop++) {
      const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      res = await fetch(url, {
        method,
        body,
        redirect: "manual",
        headers: {
          "User-Agent": USER_AGENT,
          "X-Requested-With": "XMLHttpRequest",
          // Same headers a browser sends from the site itself
          Origin: BASE,
          Referer: `${BASE}${PREFIX}`,
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
      });
      store(res);
      hops.push(`${method} ${new URL(url).pathname} ${res.status}`);
      const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (!location) break;
      url = new URL(location, url).toString();
      method = "GET";
      body = undefined;
      headers = {};
    }
    trail = hops.join(" → ");
    return res;
  }

  async function postJson(path, payload) {
    const res = await request(PREFIX + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Accept: "application/json, text/javascript, */*; q=0.01",
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* error pages are HTML */
    }
    const ok = res.ok && json?.status === "ok";
    // Why it failed, without secrets: the request trail plus Tingstad's own message.
    let detail = null;
    if (!ok) {
      const message = json
        ? JSON.stringify(json).slice(0, 160)
        : (/<h5[^>]*>([^<]+)</.exec(text)?.[1] ?? /<title>([^<]+)</.exec(text)?.[1] ?? "").trim();
      detail = [trail, message].filter(Boolean).join(" — ");
    }
    return { status: res.status, ok, json, detail };
  }

  async function isLoggedIn() {
    const res = await request(`${PREFIX}/fixed/getlogindetails`, { headers: { Accept: "application/json" } });
    if (!res.ok) return false;
    try {
      const details = await res.json();
      return Array.isArray(details) && details.some((d) => d.Key === "successful_login" && d.Value === true);
    } catch {
      return false;
    }
  }

  async function login({ username, password }) {
    await request(PREFIX); // anonymous session cookies first
    await postJson("/fixed/login", { username, password, rememberMe: false, fromCheckout: false });
    if (await isLoggedIn()) return;
    // Older form login, still served by the site
    await request("/UserLogin/LoginUser", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ Username: username, Password: password, RememberMeChecked: "false" }).toString(),
    });
    if (await isLoggedIn()) return;
    throw new Error("Inloggningen på Tingstad misslyckades — kontrollera användarnamn och lösenord");
  }

  return { request, postJson, login, isLoggedIn };
}

// Creates one purchase list holding `items` ([{ name, quantity, tingstad_id, tingstad_alt_id }]).
// Each item tries its primary article number, then the alternative. Returns
// { listId, listName, url, added: [{ name, artnr, quantity, usedAlt }], failed: [{ name, artnr, reason }] }.
export async function createPurchaseList(session, listName, items) {
  let listId = null;
  let finalName = listName;
  const added = [];
  const failed = [];

  let lastDetail = null;
  const addOne = async (artnr, quantity) => {
    lastDetail = null;
    if (listId == null) {
      const r = await session.postJson("/fixed/customerproductlists/createlistandaddproduct", {
        name: listName,
        productNumber: artnr,
        quantity,
      });
      if (r.ok && r.json?.data?.listId != null) {
        listId = r.json.data.listId;
        finalName = r.json.data.listName || listName;
        return true;
      }
      lastDetail = r.detail;
      return false;
    }
    const r = await session.postJson("/fixed/customerproductlists/addtolist", {
      id: listId,
      productNumber: artnr,
      quantity,
      ticketId: "",
    });
    lastDetail = r.detail;
    return r.ok;
  };

  for (const item of items) {
    const quantity = Number(item.quantity);
    const candidates = [item.tingstad_id, item.tingstad_alt_id].filter(Boolean).map((v) => String(v).trim());
    if (candidates.length === 0) {
      failed.push({ name: item.name, artnr: null, reason: "saknar artikelnummer" });
      continue;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      failed.push({ name: item.name, artnr: candidates[0], reason: "ogiltigt antal" });
      continue;
    }
    let usedArtnr = null;
    for (const artnr of candidates) {
      if (await addOne(artnr, quantity)) {
        usedArtnr = artnr;
        break;
      }
    }
    if (usedArtnr) {
      added.push({ name: item.name, artnr: usedArtnr, quantity, usedAlt: usedArtnr !== candidates[0] });
    } else {
      failed.push({
        name: item.name,
        artnr: candidates.join(" / "),
        reason: "artikeln kunde inte läggas till",
        detail: lastDetail,
      });
    }
  }

  return { listId, listName: finalName, url: listId != null ? listUrl(listId) : null, added, failed };
}
