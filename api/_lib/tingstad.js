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
// Ordering on invoice (mapped 2026-12-14; the cart belongs to the session, so the whole
// order has to be built and placed inside one server session):
//   POST /se-sv/fixed/cart/AddToCart                          form: productNumber, amount, productId, ticketId
//        → { quantityTotal, sku, ... }; not orderable → HTTP 500 { errorMessage }
//   GET  /se-sv/kassa                                         → <form id="checkoutForm"> (absent when the cart is empty)
//   GET  /se-sv/fixed/onepagecheckout/summary                 → HTML with the totals
//   POST /se-sv/fixed/onepagecheckout/placeOrderCheckout?validateOnly=True   (the form's fields)
//        → { success } or { Errors: [{ PropertyName, Messages }], InvalidSections }. Places nothing;
//        Tingstad's own page calls it on load.
//   POST /se-sv/fixed/onepagecheckout/placeOrderCheckout      same fields — places the order
//   GET  /se-sv/fixed/orders-content                          → table of order number + date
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

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return m ? decodeEntities(m[1] ?? m[2]) : null;
};

// The checkout form's fields in page order: [[name, value]], radios left out.
// null when there is no checkout form (empty cart or not logged in).
export function parseCheckoutForm(html) {
  const start = String(html || "").search(/<form[^>]*id="checkoutForm"/i);
  if (start < 0) return null;
  const end = html.indexOf("</form>", start);
  const form = html.slice(start, end < 0 ? undefined : end);
  const fields = [];
  for (const m of form.matchAll(/<input\b[^>]*>|<textarea\b[^>]*>([\s\S]*?)<\/textarea>/gi)) {
    const tag = m[0];
    const name = attr(tag, "name");
    if (!name || /\sdisabled\b/i.test(tag.split(">")[0])) continue;
    if (/^<textarea/i.test(tag)) {
      fields.push([name, decodeEntities(m[1] || "").trim()]);
      continue;
    }
    const type = (attr(tag, "type") || "text").toLowerCase();
    if (type === "radio" || type === "checkbox" || type === "submit" || type === "button") continue;
    fields.push([name, attr(tag, "value") ?? ""]);
  }
  return fields;
}

const sek = (text) => {
  const n = Number(String(text).replace(/\s|\u00a0/g, "").replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

// Totals from the checkout summary: { lines: [{ label, amount }], total }.
export function parseSummary(html) {
  const text = plainText(String(html || ""));
  const lines = [...text.matchAll(/([^\d]+?)\s*:?\s*(-?[\d\s\u00a0.]+,\d{2})\s*SEK/g)]
    .map((m) => ({ label: m[1].replace(/[:\s]+$/, "").trim(), amount: sek(m[2]) }))
    .filter((l) => l.label && l.amount != null);
  // The amount to pay, VAT included. The summary also has a total without VAT, so take
  // the line that says "att betala"; failing that the largest total.
  const totals = lines.filter((l) => /totalt|summa/i.test(l.label));
  const pay = lines.filter((l) => /att betala/i.test(l.label)).pop() ?? lines.filter((l) => /inkl/i.test(l.label)).pop();
  const total = pay?.amount ?? (totals.length ? Math.max(...totals.map((l) => l.amount)) : null);
  return { lines, total };
}

// Order numbers with dates from "Mina sidor → Beställningar"; null when unreadable.
export function parseOrders(html) {
  const orders = [];
  const seen = new Set();
  for (const row of String(html || "").matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
    const cells = [...row[0].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => plainText(c[1]));
    if (cells.length < 2) continue;
    const [nr, date] = cells;
    if (!/^\d{6,}$/.test(nr) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || seen.has(nr)) continue;
    seen.add(nr);
    orders.push({ nr, date });
  }
  if (orders.length === 0 && !/Ordernummer/i.test(String(html || ""))) return null;
  return orders;
}

// Tingstad's warnings for a cart row (stock, backorder) as one line of text, or null.
// Their shape is not documented: take strings as they are and the message of objects.
export function warningText(warnings) {
  const one = (w) => {
    if (!w) return "";
    if (typeof w === "string") return plainText(w);
    if (Array.isArray(w)) return w.map(one).filter(Boolean).join(" · ");
    if (typeof w === "object") {
      const text = w.message ?? w.Message ?? w.text ?? w.Text ?? w.description ?? w.Description;
      if (text) return plainText(String(text));
      // { Message: null, RenderUri } points at a dialog; its text is fetched separately.
      return w.RenderUri ? "" : JSON.stringify(w).slice(0, 160);
    }
    return String(w);
  };
  return one(warnings) || null;
}

// The dialogs Tingstad's warnings point at ({ RenderUri }), as site paths.
export function warningDialogs(warnings) {
  const list = Array.isArray(warnings) ? warnings : warnings ? [warnings] : [];
  return list
    .filter((w) => w && typeof w === "object" && !(w.message ?? w.Message) && typeof w.RenderUri === "string")
    .map((w) => w.RenderUri)
    .filter((uri) => /^\/[^/]/.test(uri));
}

// What a Tingstad dialog says, without its heading, buttons and the question it ends on:
// "Det rekommenderade antalet för produkten 220282M är 10 infp."
export function dialogText(html) {
  const text = plainText(String(html || "").replace(/<script\b[\s\S]*?<\/script>/gi, " "))
    .replace(/^\s*Information\s+/i, "")
    .replace(/(\s+(Nej|Ja|Avbryt|OK|Stäng))+\s*$/i, "")
    .replace(/\s*Vill du [^?]*\?\s*$/i, "")
    .trim();
  return text.slice(0, 200) || null;
}

// The quantity a Tingstad dialog offers to order instead (a full carton), or null.
export function dialogQuantity(html) {
  const tag = /<input\b[^>]*\bname=["']amount["'][^>]*>/i.exec(String(html || ""))?.[0];
  const n = tag ? Number(attr(tag, "value")) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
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
  // Where the latest request was sent off-site (a payment page), if it was.
  let external = null;

  // Follows redirects by hand so cookies set on a 302 are kept.
  async function request(path, { method = "GET", headers = {}, body, navigate = false } = {}) {
    let url = new URL(path, BASE).toString();
    let res;
    const hops = [];
    external = null;
    for (let hop = 0; hop < 6; hop++) {
      const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      res = await fetch(url, {
        method,
        body,
        redirect: "manual",
        headers: {
          "User-Agent": USER_AGENT,
          // A page load, as opposed to one of the site's own script calls
          ...(navigate ? { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" } : { "X-Requested-With": "XMLHttpRequest" }),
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
      const next = new URL(location, url);
      if (next.host !== new URL(BASE).host) {
        // Never follow a redirect off tingstad.com (and never send its cookies there).
        external = next.toString();
        hops.push(`→ ${next.host}`);
        break;
      }
      url = next.toString();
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

  const FORM = { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" };

  // Puts one article in this session's cart: { ok, reason }.
  async function addToCart(artnr, amount) {
    const res = await request(`${PREFIX}/fixed/cart/AddToCart`, {
      method: "POST",
      headers: FORM,
      body: new URLSearchParams({ productNumber: artnr, amount: String(amount), productId: "", ticketId: "" }).toString(),
    });
    const text = await res.text();
    if (res.ok) {
      let warning = null;
      try {
        const { warnings } = JSON.parse(text);
        const parts = [warningText(warnings)];
        for (const uri of warningDialogs(warnings).slice(0, 2)) {
          const dialog = await request(uri);
          if (dialog.ok) parts.push(dialogText(await dialog.text()));
        }
        warning = parts.filter(Boolean).join(" · ") || null;
      } catch {
        /* no JSON, no warnings */
      }
      return { ok: true, reason: null, warning };
    }
    let reason = `HTTP ${res.status}`;
    try {
      const error = JSON.parse(text);
      reason = error.errorMessage || reason;
      // "Det gick inte att spara ändringarna" says nothing; the dialog Tingstad would
      // open says why (sold in full cartons only, for instance).
      if (typeof error.actionUri === "string" && /^\/[^/]/.test(error.actionUri)) {
        const dialog = await request(error.actionUri);
        if (dialog.ok) {
          const html = await dialog.text();
          return { ok: false, reason: dialogText(html) || reason, suggestedQuantity: dialogQuantity(html) };
        }
      }
    } catch {
      /* HTML error page */
    }
    return { ok: false, reason, suggestedQuantity: null };
  }

  // The checkout form's fields, or null when the cart is empty.
  async function getCheckoutFields() {
    const res = await request(`${PREFIX}/kassa`);
    if (!res.ok) throw new Error(`Tingstads kassa svarade ${res.status}`);
    return parseCheckoutForm(await res.text());
  }

  async function getSummary() {
    const res = await request(`${PREFIX}/fixed/onepagecheckout/summary`);
    return parseSummary(res.ok ? await res.text() : "");
  }

  async function getOrders() {
    const res = await request(`${PREFIX}/fixed/orders-content`);
    return res.ok ? parseOrders(await res.text()) : null;
  }

  // Posts the checkout form. validateOnly places nothing and returns Tingstad's verdict.
  async function submitCheckout(fields, { validateOnly }) {
    const body = new URLSearchParams();
    for (const [name, value] of fields) body.append(name, value);
    const res = await request(
      `${PREFIX}/fixed/onepagecheckout/placeOrderCheckout${validateOnly ? "?validateOnly=True" : ""}`,
      { method: "POST", headers: { ...FORM, Accept: "application/json, text/javascript, */*; q=0.01" }, body: body.toString() },
    );
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* a confirmation page is HTML */
    }
    const errors = Array.isArray(json?.Errors)
      ? json.Errors.flatMap((e) => (e.Messages || []).map((m) => `${String(e.PropertyName || "").split(".").pop()}: ${m}`))
      : [];
    return { status: res.status, json, errors, trail, text, external, contentType: res.headers.get("content-type") || "" };
  }

  // Opens a tingstad.com page that is expected to hand over to the payment provider.
  async function followToPayment(path) {
    const res = await request(path, { navigate: true });
    const text = await res.text();
    return { external, text, json: null, trail };
  }

  return {
    followToPayment,
    request, postJson, login, isLoggedIn, getAddresses, setDefaultAddress,
    addToCart, getCheckoutFields, getSummary, getOrders, submitCheckout,
  };
}

// Builds the whole order inside `session` without placing it: fills the cart, sets the
// delivery address and asks Tingstad to validate the checkout.
// Returns { added, failed, address, addresses, summary, fields, problems }.
// `fields` is ready for placeOrder; `problems` lists why it must not be placed yet.
export async function prepareOrder(session, { items, addressId, hint, locationName, email, reference, note, payment = "Invoice" }) {
  // A fresh login has its own empty cart. Anything already in it would be ordered too.
  if ((await session.getCheckoutFields()) !== null) {
    throw new Error("Tingstad-sessionens varukorg var inte tom — avbryter för att inte beställa fel varor");
  }

  const added = [];
  const failed = [];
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
    let used = null;
    let reason = null;
    let warning = null;
    let suggestedQuantity = null;
    for (const artnr of candidates) {
      const r = await session.addToCart(artnr, quantity);
      if (r.ok) {
        used = artnr;
        warning = r.warning ?? null;
        break;
      }
      reason = r.reason;
      suggestedQuantity ??= r.suggestedQuantity ?? null;
    }
    // `index` is the item's place in `items`, so the caller can change its quantity.
    const index = items.indexOf(item);
    if (used) added.push({ index, name: item.name, artnr: used, quantity, usedAlt: used !== candidates[0], warning });
    else failed.push({ index, name: item.name, artnr: candidates.join(" / "), quantity, reason: reason || "kunde inte läggas i varukorgen", suggestedQuantity });
  }

  const problems = [];
  if (added.length === 0) {
    return { added, failed, address: null, addresses: [], summary: { lines: [], total: null }, fields: null, problems: ["Ingen vara kunde läggas i varukorgen"] };
  }

  const choice = await chooseDeliveryAddress(session, { addressId, hint, locationName });
  if (!choice.address && choice.addresses.length > 0) problems.push("Leveransadress måste väljas");

  const form = await session.getCheckoutFields();
  if (!form) throw new Error("Tingstads kassa visade ingen varukorg trots tillagda varor");
  const summary = await session.getSummary();
  if (summary.total == null) problems.push("Kunde inte läsa ordersumman hos Tingstad");

  const get = (name) => form.find(([n]) => n === name)?.[1] ?? "";
  if (choice.address && get("DeliveryAddressId") !== String(choice.address.id)) {
    problems.push("Tingstads kassa visar en annan leveransadress än den valda");
  }

  // "Invoice" is placed outright; "CreditCard" ends at the payment provider's page,
  // which the customer opens in their own browser.
  const set = { PaymentType: payment };
  if (!get("LoggedInCustomerInformation.OrderEmailCc") && email) set["LoggedInCustomerInformation.OrderEmailCc"] = email;
  if (!get("LoggedInCustomerInformation.OrderReference") && reference) set["LoggedInCustomerInformation.OrderReference"] = reference;
  if (note) set.OrderDeliveryNote = note;
  const fields = form.map(([name, value]) => [name, name in set ? set[name] : value]);
  fields.push(["PaymentType", payment]); // the radio button

  const check = await session.submitCheckout(fields, { validateOnly: true });
  if (check.errors.length > 0) problems.push(...check.errors);
  else if (check.json?.success !== true) problems.push(`Tingstad godkände inte kassan (${check.trail})`);

  return { added, failed, address: choice.address, addresses: choice.address ? [] : choice.addresses, summary, fields, problems };
}

// Places a prepared order. Returns { placed: true, orderNumber } when a new order shows
// up in Tingstad's order list, { placed: false } when Tingstad refused, and
// { placed: null } when the outcome could not be confirmed (must be checked by hand —
// never retried automatically).
export async function placeOrder(session, prepared) {
  const before = await session.getOrders();
  const result = await session.submitCheckout(prepared.fields, { validateOnly: false });
  if (result.errors.length > 0) return { placed: false, errors: result.errors, trail: result.trail };

  const after = await session.getOrders();
  if (before && after) {
    const known = new Set(before.map((o) => o.nr));
    const fresh = after.filter((o) => !known.has(o.nr));
    if (fresh.length > 0) return { placed: true, orderNumber: fresh.map((o) => o.nr).sort().pop(), trail: result.trail };
  }
  // An emptied cart means the checkout went through even if the order list lags behind.
  const cartEmpty = (await session.getCheckoutFields()) === null;
  return { placed: cartEmpty ? true : null, orderNumber: null, trail: result.trail };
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


const isHttpUrl = (v) => typeof v === "string" && /^https?:\/\//i.test(v);
const offSite = (url) => {
  try {
    return new URL(url).host !== new URL(BASE).host;
  } catch {
    return false;
  }
};

// A JavaScript string literal's content as the text it stands for.
const unescapeJs = (v) => String(v)
  .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\(.)/g, "$1");

// Links in an answer, in order: JSON string values, then quoted strings, redirects and
// meta refreshes in script/HTML text. Absolute URLs and site paths only.
function linksIn({ json, text }) {
  const links = [];
  const walk = (v) => {
    if (typeof v === "string") {
      if (/^(https?:\/\/|\/[^/\s])\S*$/i.test(v)) links.push(v);
    } else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(json);
  // The doctype and namespaces name w3.org; those are not places to go.
  const body = String(text || "").replace(/<!DOCTYPE[^>]*>/gi, "").replace(/\sxmlns(:\w+)?\s*=\s*("[^"]*"|'[^']*')/gi, "");
  for (const m of body.matchAll(/["'`](https?:\/\/[^"'`\s<>]+|\/[a-z0-9][^"'`\s<>]*)["'`]/gi)) links.push(decodeEntities(m[1]));
  for (const m of body.matchAll(/url=(https?:\/\/[^"'\s<>]+|\/[^"'\s<>]+)/gi)) links.push(decodeEntities(m[1]));
  return links.filter((l) => !/^https?:\/\/(www\.)?w3\.org\//i.test(l));
}

// Where Tingstad's answer to a card checkout sends the customer:
// { url } for a link off tingstad.com, { form: { action, fields } } for an auto-posting
// form, { next } for a page on tingstad.com that has to be opened first, or null.
// Tingstad answers its checkout call with a script (`window.location = "..."`).
export function findPaymentPage({ external, json, text }) {
  if (external) return { url: external };
  const html = String(text || "");
  // Tingstad's hand-over page builds its form in a script: it posts the payment's id and
  // key to Tingstad's own card page, which hosts the provider's payment frame. Nothing
  // in it depends on the session, so the customer's browser can post the same form.
  const built = /setAttribute\(\s*['"]action['"]\s*,\s*['"](https:\/\/[^'"]+)['"]/i.exec(html)?.[1];
  if (built) {
    const fields = [...html.matchAll(/createHiddenInput\(\s*(["'])((?:\\.|(?!\1).)*)\1\s*,\s*(["'])((?:\\.|(?!\3).)*)\3\s*\)/g)]
      .map((m) => [unescapeJs(m[2]), unescapeJs(m[4])]);
    if (fields.length > 0) return { form: { action: unescapeJs(built), fields } };
  }
  for (const m of html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)) {
    const action = attr(m[0].split(">")[0], "action");
    if (!isHttpUrl(action) || !offSite(action)) continue;
    const fields = [...m[0].matchAll(/<input\b[^>]*>/gi)]
      .map((i) => [attr(i[0], "name"), attr(i[0], "value") ?? ""])
      .filter(([name]) => name);
    return { form: { action, fields } };
  }
  const links = linksIn({ json, text });
  const away = links.find((l) => isHttpUrl(l) && offSite(l));
  if (away) return { url: away };
  // Only a short answer is a redirect; a full page is full of ordinary site links.
  const next = html.length < 2000 ? links.find((l) => !/\.(js|css|png|svg|jpg|ico|woff2?)(\?|$)/i.test(l)) : null;
  return next ? { next } : null;
}

// What an answer looked like, without its values: paths keep their shape, ids and
// query strings are masked.
const mask = (text, max = 300) => String(text || "")
  .replace(/\svalue\s*=\s*("[^"]*"|'[^']*')/gi, ' value="…"')
  .replace(/\?[^"'`\s<>]*/g, "?…")
  .replace(/[0-9a-f-]{8,}/gi, "#")
  .replace(/\s+/g, " ")
  .slice(0, max);

// Submits a prepared card order. Tingstad answers with the way to its payment provider's
// page; the customer pays there in their own browser. Returns { payment, shape } —
// `shape` describes the answers without their values, for the log.
export async function startCardPayment(session, prepared) {
  let result = await session.submitCheckout(prepared.fields, { validateOnly: false });
  const shape = {
    trail: result.trail,
    status: result.status,
    contentType: result.contentType,
    jsonKeys: result.json && typeof result.json === "object" ? Object.keys(result.json) : null,
    length: (result.text || "").length,
    answer: result.json ? null : mask(result.text),
    followed: [],
  };
  if (result.errors.length > 0) return { payment: null, errors: result.errors, shape };
  let payment = findPaymentPage(result);
  // A page on tingstad.com: open it in this session, it should hand over to the provider.
  for (let hop = 0; payment?.next && hop < 3; hop++) {
    result = await session.followToPayment(payment.next);
    shape.followed.push({ trail: result.trail, length: result.text.length, page: mask(result.text, 2500) });
    payment = findPaymentPage(result);
  }
  if (payment?.next) payment = null;
  return { payment, errors: [], shape };
}

// Orders that have appeared in Tingstad's order list since `known` (order numbers) was
// read, dated `since` (YYYY-MM-DD) or later. A card order only shows up there once it is
// paid, so a new order is the proof of payment. null when the list cannot be read.
export async function findNewOrders(session, { known, since }) {
  const orders = await session.getOrders();
  if (!orders) return null;
  const seen = new Set((known || []).map(String));
  return orders
    .filter((o) => !seen.has(o.nr) && (!since || o.date >= since))
    .sort((a, b) => Number(b.nr) - Number(a.nr));
}
