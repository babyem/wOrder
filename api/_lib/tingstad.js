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
//   GET  /se-sv/fixed/account/showDefaultDeliveryAddressModal → HTML form with one radio
//        (selectedAddressId) per delivery address on the account
//   POST /se-sv/fixed/account/updateDefaultAddress            form: address.id (repeated), selectedAddressId
//        The default address belongs to the account and is what the checkout preselects.
//
// Opening the list with &shopAll=true makes Tingstad's own page script put the whole
// list in the cart of whoever opens it (verified 2026-12-14).

const BASE = "https://www.tingstad.com";
const PREFIX = "/se-sv";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export function listUrl(listId) {
  return `${BASE}${PREFIX}/nya-mina-sidor/favoritlistor/lista?listId=${encodeURIComponent(listId)}`;
}

const decodeEntities = (text) =>
  text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");

const plainText = (html) => decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

// Delivery addresses from the "Ändra leveransadress" modal:
// [{ id, label, detail, selected }] — label is the address name, detail its lines.
export function parseAddresses(html) {
  const addresses = [];
  const blocks = String(html || "").split(/(?=<input[^>]*name="address\.id")/i).slice(1);
  for (const block of blocks) {
    const radio = /<input[^>]*name="selectedAddressId"[^>]*>/i.exec(block);
    if (!radio) continue;
    const id = /value="([^"]+)"/i.exec(radio[0])?.[1];
    if (!id) continue;
    const after = block.slice(radio.index + radio[0].length);
    const labelEnd = after.search(/<\/label>/i);
    const label = plainText(labelEnd >= 0 ? after.slice(0, labelEnd) : "");
    const spans = [...after.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/gi)].map((m) => plainText(m[1])).filter(Boolean);
    addresses.push({ id, label, detail: spans.join(", "), selected: /\schecked/i.test(radio[0]) });
  }
  return addresses;
}

const norm = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9åäö]+/g, " ").trim();

// Which delivery address belongs to a store: an explicit id wins, then the text
// configured for the store, then the store's own name. A text matches when every
// word of it occurs in the address; an ambiguous match counts as no match.
export function matchAddress(addresses, { addressId, hint, locationName } = {}) {
  if (addressId) {
    const byId = addresses.find((a) => String(a.id) === String(addressId));
    if (byId) return byId;
  }
  for (const text of [hint, locationName]) {
    const words = norm(text).split(" ").filter(Boolean);
    if (words.length === 0) continue;
    const hits = addresses.filter((a) => {
      const haystack = ` ${norm(`${a.label} ${a.detail}`)} `;
      return words.every((w) => haystack.includes(` ${w} `));
    });
    if (hits.length === 1) return hits[0];
  }
  return null;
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
      // Tingstad's JSON errors carry a modal as HTML in `content`; keep only its text.
      const modal = typeof json?.content === "string"
        ? plainText(json.content.replace(/<script[\s\S]*?<\/script>/gi, " ")).replace(/\s*OK$/, "")
        : "";
      const message = modal
        ? modal.slice(0, 200)
        : json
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

  async function getAddresses() {
    const res = await request(`${PREFIX}/fixed/account/showDefaultDeliveryAddressModal`);
    if (!res.ok) return [];
    return parseAddresses(await res.text());
  }

  // Makes `id` the account's default delivery address; true once Tingstad reports it selected.
  async function setDefaultAddress(id, addresses) {
    const body = new URLSearchParams();
    for (const a of addresses) body.append("address.id", a.id);
    body.append("selectedAddressId", id);
    await request(`${PREFIX}/fixed/account/updateDefaultAddress`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
      body: body.toString(),
    });
    const after = await getAddresses();
    return after.some((a) => String(a.id) === String(id) && a.selected);
  }

  return { request, postJson, login, isLoggedIn, getAddresses, setDefaultAddress };
}

// Points the account's default delivery address at the store's address.
// Returns { address, changed, addresses }: `address` is null when the store could not
// be matched (the caller then lets the user pick from `addresses`).
export async function chooseDeliveryAddress(session, { addressId, hint, locationName } = {}) {
  const addresses = await session.getAddresses();
  if (addresses.length === 0) return { address: null, changed: false, addresses };
  const wanted = addresses.length === 1 ? addresses[0] : matchAddress(addresses, { addressId, hint, locationName });
  if (!wanted) return { address: null, changed: false, addresses };
  if (wanted.selected) return { address: wanted, changed: false, addresses };
  const ok = await session.setDefaultAddress(wanted.id, addresses);
  return { address: ok ? wanted : null, changed: ok, addresses, failed: !ok };
}

// Creates one purchase list holding `items` ([{ name, quantity, tingstad_id, tingstad_alt_id }]).
// Each item tries its primary article number, then the alternative. Returns
// { listId, listName, url, added: [{ name, artnr, quantity, usedAlt }], failed: [{ name, artnr, reason }] }.
export async function createPurchaseList(session, listName, items) {
  const baseName = listName;
  let listId = null;
  let finalName = listName;
  const added = [];
  const failed = [];

  let lastDetail = null;
  const create = (name, artnr, quantity) =>
    session.postJson("/fixed/customerproductlists/createlistandaddproduct", { name, productNumber: artnr, quantity });

  const addOne = async (artnr, quantity) => {
    lastDetail = null;
    if (listId == null) {
      let r = await create(listName, artnr, quantity);
      // List names are unique per account ("Du har redan en lista med samma namn").
      for (let n = 2; n <= 5 && !r.ok && /samma namn/i.test(r.detail ?? ""); n++) {
        listName = `${baseName} (${n})`;
        r = await create(listName, artnr, quantity);
      }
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
