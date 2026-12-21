// GENERERAD FIL — ändra inte här. Källa: src/lib/orderFlow.ts. Bygg om: npm run gen:server

// src/lib/chefsOrder.ts
var isChefsVendor = (name) => name.toLowerCase().replace(/[\s-]/g, "").includes("chefsculinar");
var linesFor = (order, vendorName) => order.items.filter((i) => !i.notify_excluded && (i.vendor_override ?? i.product?.vendor) === vendorName);
function chefsHoldReason(order, vendorName) {
  if (!order.location?.chefsculinar_customer_id) return "no_customer";
  return linesFor(order, vendorName).some((i) => !i.product?.chefsculinar_id) ? "no_article" : null;
}
function chefsOrder(vendorName, orders) {
  const products = /* @__PURE__ */ new Map();
  for (const i of orders.flatMap((o) => linesFor(o, vendorName))) {
    if (!i.product?.chefsculinar_id) continue;
    const unit = i.product.chefsculinar_unit ?? "st";
    const unitQty = i.product.chefsculinar_unit_qty ?? 1;
    const key = `${i.product.chefsculinar_id}|${unit}|${unitQty}`;
    const row = products.get(key);
    if (row) row.quantity += i.quantity;
    else products.set(key, { chefsculinar_id: i.product.chefsculinar_id, quantity: i.quantity, unit, unit_qty: unitQty, name: i.product.name });
  }
  const rows = [...products.values()];
  const locations = [...new Set(orders.map((o) => o.location?.name ?? "").filter(Boolean))].sort((a, b) => a.localeCompare(b, "sv"));
  return {
    payload: {
      location_id: orders[0].location_id,
      location_name: orders[0].location?.name ?? "",
      customer_id: orders[0].location?.chefsculinar_customer_id ?? "",
      products: rows.map(({ chefsculinar_id, quantity, unit, unit_qty }) => ({ chefsculinar_id, quantity, unit, unit_qty }))
    },
    subject: `Order – ${locations.join(", ")}`,
    body: rows.map((r) => `${r.name}: ${r.quantity} ${r.unit}${r.unit_qty !== 1 ? ` (×${r.unit_qty})` : ""} · art.nr ${r.chefsculinar_id}`).join("\n"),
    lines: rows.length,
    locations
  };
}
var chefsErrorIsUnclear = (error) => /time[ds]?[ -]?out|ETIMEDOUT|ECONN|EPIPE|socket hang up|aborted|gateway|service was not able|status(?: code)?:? ?5\d\d|^5\d\d\b/i.test(error);
function readChefsResponse(body) {
  const first = Array.isArray(body) ? body[0] : body;
  const rec = first && typeof first === "object" ? first : {};
  const b = rec.json && typeof rec.json === "object" ? rec.json : rec;
  const text = (v) => v === null || v === void 0 || v === "" ? null : typeof v === "object" ? JSON.stringify(v) : String(v);
  const failed = "success" in b && !b.success;
  return {
    orderNumber: text(b.OrderNumber),
    total: text(b.Total),
    error: text(b.error) ?? (failed ? "Beställningen gick inte igenom" : null)
  };
}

// src/lib/slug.ts
function toSlug(name) {
  return name.toLowerCase().replace(/[åä]/g, "a").replace(/ö/g, "o").replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
}

// src/lib/vendorSplit.js
var norm = (s) => (s ?? "").trim().toLowerCase();
function splitQuantity(quantity, share) {
  if (!(share > 0)) return 0;
  if (share >= 1) return quantity;
  return Math.min(quantity, Math.ceil(quantity * share - 1e-9));
}
function splitLines(rules, location, lines) {
  const applicable = (rules ?? []).filter((r) => norm(r.location) === norm(location) && r.label?.trim());
  if (!applicable.length) return [{ label: location, lines }];
  let rest = lines.map((l) => ({ ...l }));
  const blocks = [];
  for (const rule of applicable) {
    const shares = new Map((rule.items ?? []).map((i) => [i.product_id, Number(i.share)]));
    const taken = [];
    for (const line of rest) {
      if (!shares.has(line.product_id)) continue;
      const qty = splitQuantity(line.quantity, shares.get(line.product_id));
      if (qty <= 0) continue;
      taken.push({ ...line, quantity: qty });
      line.quantity -= qty;
    }
    if (taken.length) blocks.push({ label: rule.label.trim(), lines: taken });
    rest = rest.filter((l) => l.quantity > 0);
  }
  if (rest.length) blocks.push({ label: location, lines: rest });
  return blocks;
}
function splitLocations(rules, locations) {
  return locations.flatMap(({ loc, items }) => splitLines(rules, loc, items).map((b) => ({ loc: b.label, items: b.lines })));
}
function formatSplitText(rules, location, lines, formatLine) {
  const blocks = splitLines(rules, location, lines);
  if (blocks.length === 1 && blocks[0].label === location) {
    return `${location}

${blocks[0].lines.map(formatLine).join("\n")}`;
  }
  return blocks.map((b) => `${b.label}
${b.lines.map(formatLine).join("\n")}`).join("\n\n");
}

// src/lib/vendorMerge.js
var VENDOR_LOCATION_MERGE = {
  kho: {
    "izakai emporia": "Woso Emporia",
    "lets grab": "Woso Triangeln"
  }
};
var norm2 = (s) => (s ?? "").trim().toLowerCase();
function hasLocationMerge(vendorName, rulesByVendor = VENDOR_LOCATION_MERGE) {
  return !!rulesByVendor[norm2(vendorName)];
}
function sendLocationName(vendorName, locationName, rulesByVendor = VENDOR_LOCATION_MERGE) {
  return rulesByVendor[norm2(vendorName)]?.[norm2(locationName)] ?? locationName;
}

// src/lib/orderEmail.ts
function orderEmail(locationName, vendorName, items, vendor, overrides = {}) {
  const vendorOf = overrides.vendorOf ?? ((i) => i.vendor_override ?? i.product?.vendor ?? "—");
  const unitOf = overrides.unitOf ?? ((i) => i.unit_override ?? i.product?.unit ?? "");
  const excluded = overrides.excluded ?? ((i) => !!i.notify_excluded);
  const sendLocation = sendLocationName(vendorName, locationName);
  const lines = items.filter((i) => vendorOf(i) === vendorName && !excluded(i));
  const hideUnit = vendor?.hide_unit ?? false;
  const isTingstad = vendorName.toLowerCase().includes("tingstad");
  const body = formatSplitText(vendor?.split_rules, sendLocation, lines, (i) => {
    const unit = hideUnit ? "" : ` ${unitOf(i)}`;
    const name = i.product?.vendor_name ?? i.product?.name ?? "?";
    const artnr = i.product?.tingstad_id || i.product?.tingstad_alt_id;
    const prefix = isTingstad && artnr ? `${artnr} — ` : "";
    return `${prefix}${name}: ${i.quantity}${unit}`;
  });
  return {
    subject: `Order – ${sendLocation}`,
    bccSubject: `Order ${vendorName} – ${sendLocation}${sendLocation !== locationName ? ` (${locationName})` : ""}`,
    body,
    lines: lines.length
  };
}

// src/lib/express.ts
var addItem = (list, item) => {
  const existing = list.find((e) => e.product === item.product);
  if (existing) {
    existing.quantity += item.quantity;
    if (!existing.unit && item.unit) existing.unit = item.unit;
    if (!existing.artnr && item.artnr) existing.artnr = item.artnr;
  } else {
    list.push({ ...item });
  }
};
function buildExpressData(orders) {
  const itemsByVendor = /* @__PURE__ */ new Map();
  const orderIdsByVendor = /* @__PURE__ */ new Map();
  const noOrderByVendor = /* @__PURE__ */ new Map();
  const noOrderIds = /* @__PURE__ */ new Set();
  const trackOrder = (vendor, orderId) => {
    if (!orderIdsByVendor.has(vendor)) orderIdsByVendor.set(vendor, /* @__PURE__ */ new Set());
    orderIdsByVendor.get(vendor).add(orderId);
  };
  for (const order of orders) {
    if (order.status !== "pending") continue;
    const doneSet = new Set(order.done_vendors ?? []);
    const loc = order.location?.name ?? "Unknown";
    if (order.no_order_vendor) {
      const v = order.no_order_vendor;
      if (doneSet.has(v)) continue;
      const locs = noOrderByVendor.get(v) ?? [];
      if (!locs.includes(loc)) locs.push(loc);
      noOrderByVendor.set(v, locs);
      noOrderIds.add(order.id);
      trackOrder(v, order.id);
      continue;
    }
    for (const item of order.items) {
      if (item.notify_excluded) continue;
      const v = item.vendor_override ?? item.product?.vendor;
      if (!v || doneSet.has(v)) continue;
      if (!itemsByVendor.has(v)) itemsByVendor.set(v, /* @__PURE__ */ new Map());
      const locMap = itemsByVendor.get(v);
      const list = locMap.get(loc) ?? [];
      addItem(list, {
        product: item.product?.vendor_name ?? item.product?.name ?? "?",
        quantity: item.quantity,
        // || (inte ??) så tom unit_override faller tillbaka på produktens enhet
        unit: item.unit_override || item.product?.unit || "",
        artnr: item.product?.tingstad_id || item.product?.tingstad_alt_id || void 0,
        product_id: item.product_id
      });
      locMap.set(loc, list);
      trackOrder(v, order.id);
    }
  }
  return { itemsByVendor, orderIdsByVendor, noOrderByVendor, noOrderIds };
}
var EXPRESS_LOCATION_MERGE = VENDOR_LOCATION_MERGE;
function mergeExpressLocations(vendorName, locMap, rulesByVendor = EXPRESS_LOCATION_MERGE) {
  if (!hasLocationMerge(vendorName, rulesByVendor)) return locMap;
  const merged = /* @__PURE__ */ new Map();
  for (const [loc, items] of locMap) {
    const target = sendLocationName(vendorName, loc, rulesByVendor);
    const list = merged.get(target) ?? [];
    for (const item of items) addItem(list, item);
    merged.set(target, list);
  }
  return merged;
}
function vendorSendLocations(vendorName, locMap, splitRules, rank = {}, rulesByVendor = EXPRESS_LOCATION_MERGE) {
  const merged = mergeExpressLocations(vendorName, locMap, rulesByVendor);
  return splitLocations(splitRules, [...merged.entries()].map(([loc, items]) => ({ loc, items })).sort((a, b) => (rank[a.loc] ?? 999) - (rank[b.loc] ?? 999)));
}
function formatVendorBlocks(vendorName, blocks, hideUnit) {
  const isTingstad = vendorName.toLowerCase().includes("tingstad");
  return blocks.map(
    ({ loc, items }) => `${loc}
${items.map((i) => {
      const prefix = isTingstad && i.artnr ? `${i.artnr} — ` : "";
      return hideUnit ? `${prefix}${i.product}: ${i.quantity}` : `${prefix}${i.product}: ${i.quantity} ${i.unit}`.trimEnd();
    }).join("\n")}`
  ).join("\n\n");
}

// src/lib/autoSendMessage.ts
function groupAutoSends(plan) {
  const groups = /* @__PURE__ */ new Map();
  for (const d of plan) {
    if (d.action !== "send" || !d.channel || !d.contact) continue;
    const key = `${d.vendor}|${d.channel}|${d.contact}`;
    const group = groups.get(key) ?? { vendor: d.vendor, channel: d.channel, contact: d.contact, contactLabel: d.contactLabel, decisions: [] };
    group.decisions.push(d);
    groups.set(key, group);
  }
  return [...groups.values()];
}
var unique = (xs) => [...new Set(xs)];
function autoSendMessage(vendorName, orders, vendor, rank = {}) {
  if (orders.length === 1) {
    const location = orders[0].location?.name ?? "";
    return { ...orderEmail(location, vendorName, orders[0].items, vendor), locations: location ? [location] : [] };
  }
  const names = unique(orders.map((o) => o.location?.name ?? "").filter(Boolean));
  const all = unique([...names, ...names.map((l) => sendLocationName(vendorName, l))]).sort((a, b) => a.localeCompare(b, "sv"));
  const order = { ...Object.fromEntries(all.map((n, i) => [n, 1e3 + i])), ...rank };
  const byRank = (a, b) => order[a] - order[b];
  const data = buildExpressData(orders);
  const blocks = vendorSendLocations(vendorName, data.itemsByVendor.get(vendorName) ?? /* @__PURE__ */ new Map(), vendor?.split_rules, order);
  const locations = [...names].sort(byRank);
  const sendNames = unique(locations.map((l) => sendLocationName(vendorName, l)));
  const merged = sendNames.join(", ") !== locations.join(", ");
  return {
    subject: `Order – ${sendNames.join(", ")}`,
    bccSubject: `Order ${vendorName} – ${sendNames.join(", ")}${merged ? ` (${locations.join(", ")})` : ""}`,
    body: formatVendorBlocks(vendorName, blocks, vendor?.hide_unit ?? false),
    lines: blocks.reduce((n, b) => n + b.items.length, 0),
    locations
  };
}

// src/lib/suggest.ts
var median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

// src/lib/qtyAnomaly.ts
var QTY_SENSITIVITIES = [
  { value: "normal", label: "Normal", z: 2, help: "Säger till vid tydliga avvikelser. Runt 6 varningar på 60 dagar med dagens ordrar." },
  { value: "calm", label: "Lugn", z: 2.5, help: "Bara stora avvikelser. Runt 2 varningar på 60 dagar." },
  { value: "quiet", label: "Mycket lugn", z: 3, help: "Nästan bara rena felslag, som en extra nolla. 1–2 varningar på 60 dagar." }
];
var MIN_HISTORY = 4;
var HISTORY_SIZE = 8;
var RED_Z = 5;
var RED_OVER_MAX = 1.5;
var LOW_Z = -3;
var LOW_MIN_USUAL = 4;
var MAX_GAP_FACTOR = 2;
var MAX_ORDER_FACTOR = 2;
var ORDER_FACTOR_MIN_LINES = 3;
var ORDER_FACTOR_TRIGGER = 1.3;
var PEER_UP = 1.5;
var MAD_TO_SD = 1.4826;
var DAY = 864e5;
var clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
var noise = (expected, swing) => Math.max(swing, Math.sqrt(Math.max(expected, 0)), 1);
function baseline(history) {
  if (history.length < MIN_HISTORY) return null;
  const qtys = history.map((h) => h.qty);
  const usual = median(qtys);
  const swing = median(qtys.map((q) => Math.abs(q - usual))) * MAD_TO_SD;
  const times = history.map((h) => new Date(h.at).getTime()).sort((a, b) => b - a);
  const gaps = [];
  for (let i = 0; i < times.length - 1; i++) gaps.push((times[i] - times[i + 1]) / DAY);
  return {
    n: history.length,
    usual,
    min: Math.min(...qtys),
    max: Math.max(...qtys),
    swing,
    usualGap: gaps.length ? median(gaps) : null
  };
}
function orderFactor(lines) {
  const ratios = lines.filter((l) => l.usual > 0).map((l) => l.qty / l.usual);
  if (ratios.length < ORDER_FACTOR_MIN_LINES) return 1;
  const m = median(ratios);
  return m >= ORDER_FACTOR_TRIGGER ? Math.min(m, MAX_ORDER_FACTOR) : 1;
}
function suggestFix(qty, level, base, expected) {
  const fix = level === "low" ? Math.round(base.usual) : Math.max(1, Math.round(expected));
  if (level !== "low") {
    const plausible = (v) => v >= base.usual * 0.5 && v <= base.max * 1.25;
    const candidates = [];
    if (qty >= 10 && qty % 10 === 0) candidates.push(qty / 10);
    const s = String(qty);
    if (/^(\d)\1+$/.test(s)) candidates.push(Number(s[0]));
    const typo = candidates.find(plausible);
    if (typo !== void 0) return typo;
  }
  return fix > 0 && fix !== qty ? fix : null;
}
function checkQty(input) {
  const base = baseline(input.history);
  if (!base) return null;
  const { qty } = input;
  const zLimit = QTY_SENSITIVITIES.find((s) => s.value === (input.sensitivity ?? "normal"))?.z ?? 2;
  const newest = Math.max(...input.history.map((h) => new Date(h.at).getTime()));
  const daysSince = Number.isFinite(newest) ? (new Date(input.orderedAt).getTime() - newest) / DAY : null;
  const gapFactor = daysSince !== null && base.usualGap !== null ? clamp(daysSince / Math.max(base.usualGap, 1), 1, MAX_GAP_FACTOR) : 1;
  const ordF = clamp(input.orderFactor ?? 1, 1, MAX_ORDER_FACTOR);
  const expected = base.usual * gapFactor * ordF;
  const z = (qty - expected) / noise(expected, base.swing);
  const zLow = (qty - base.usual) / noise(base.usual, base.swing);
  let level = null;
  if (qty > base.max && z >= RED_Z && qty >= base.max * RED_OVER_MAX) level = "red";
  else if (qty > base.max && z >= zLimit) level = "amber";
  else if (base.usual >= LOW_MIN_USUAL && qty < base.min && zLow <= LOW_Z) level = "low";
  const peersUp = (input.peers ?? []).filter((p) => p.usual !== null && p.usual > 0 && p.qty >= p.usual * PEER_UP).length;
  let downgraded = false;
  if (peersUp > 0 && (level === "red" || level === "amber")) {
    level = level === "red" ? "amber" : null;
    downgraded = true;
  }
  return {
    level,
    qty,
    base,
    expected,
    z,
    daysSince,
    gapFactor,
    orderFactor: ordF,
    peersUp,
    downgraded,
    suggested: level ? suggestFix(qty, level, base, expected) : null
  };
}
var NUM = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 1 });
function flagOrders(orders, rows, sensitivity = "normal") {
  const byKey = new Map(rows.map((r) => [`${r.order_id}|${r.product_id}`, r]));
  const flags = [];
  for (const order of orders) {
    if (order.status !== "pending" || order.no_order_vendor) continue;
    const groups = /* @__PURE__ */ new Map();
    for (const item of order.items) {
      if (!item.product_id) continue;
      groups.set(item.product_id, [...groups.get(item.product_id) ?? [], item]);
    }
    const lines = [...groups.entries()].map(([productId, items]) => {
      const row = byKey.get(`${order.id}|${productId}`);
      const history = row ? row.hist_qty.map((qty, i) => ({ qty, at: row.hist_at[i] })) : [];
      return {
        productId,
        items,
        qty: items.reduce((s, i) => s + i.quantity, 0),
        history,
        peers: row?.peers ?? [],
        base: baseline(history)
      };
    });
    for (const line of lines) {
      const ordF = orderFactor(lines.filter((l) => l !== line && l.base).map((l) => ({ qty: l.qty, usual: l.base.usual })));
      const check = checkQty({ qty: line.qty, orderedAt: order.created_at, history: line.history, peers: line.peers, orderFactor: ordF, sensitivity });
      if (!check?.level) continue;
      const confirmed = line.items.every((i) => i.qty_confirmed != null && i.qty_confirmed === i.quantity);
      if (confirmed) continue;
      const first = line.items[0];
      flags.push({
        key: `${order.id}|${line.productId}`,
        orderId: order.id,
        locationId: order.location_id,
        productId: line.productId,
        itemIds: line.items.map((i) => i.id),
        locationName: order.location?.name ?? "",
        productName: first.product?.name ?? "?",
        unit: first.unit_override || first.product?.unit || "",
        vendor: first.vendor_override ?? first.product?.vendor ?? "",
        check,
        history: line.history
      });
    }
  }
  return flags;
}

// src/lib/repeatOrder.ts
function linesTo(order, vendor) {
  const lines = /* @__PURE__ */ new Map();
  for (const item of order.items) {
    if (item.notify_excluded || effectiveVendor(item) !== vendor) continue;
    const line = lines.get(item.product_id);
    if (line) line.quantity += item.quantity;
    else lines.set(item.product_id, {
      productId: item.product_id,
      name: item.product?.name ?? "?",
      unit: item.unit_override || item.product?.unit || "",
      quantity: item.quantity
    });
  }
  return [...lines.values()];
}
function earlierOrders(orders, { locationId, vendor, before, excludeId }) {
  const limit = new Date(before).getTime();
  const day = stockholmDay(before);
  return orders.filter((o) => o.id !== excludeId && o.location_id === locationId && !o.deleted_at && !o.no_order_vendor && o.status !== "stopped").filter((o) => new Date(o.created_at).getTime() <= limit && stockholmDay(o.created_at) === day).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((o) => ({
    orderId: o.id,
    at: stockholmClock(o.created_at),
    sent: o.status === "done" || (o.done_vendors ?? []).includes(vendor),
    lines: linesTo(o, vendor)
  })).filter((o) => o.lines.length > 0);
}
var linesText = (lines) => lines.map((l) => `${l.name} ${l.quantity}`).join(", ");
function repeatedLines(lines, earlier) {
  const now = new Set(lines.map((l) => l.productId));
  const out = /* @__PURE__ */ new Map();
  for (const l of earlier.flatMap((e) => e.lines)) {
    if (!now.has(l.productId)) continue;
    const seen = out.get(l.productId);
    if (seen) seen.quantity += l.quantity;
    else out.set(l.productId, { ...l });
  }
  return [...out.values()];
}
var repeatKey = (orderId, vendor) => `${orderId}|${vendor}`;
function findRepeats(orders) {
  const out = /* @__PURE__ */ new Map();
  for (const order of orders) {
    if (order.status !== "pending" || order.deleted_at || order.no_order_vendor) continue;
    const done = new Set(order.done_vendors ?? []);
    const vendors = new Set(order.items.map(effectiveVendor).filter((v) => !!v && !done.has(v)));
    for (const vendor of vendors) {
      const lines = linesTo(order, vendor);
      const sent = earlierOrders(orders, { locationId: order.location_id, vendor, before: order.created_at, excludeId: order.id }).filter((e) => e.sent && repeatedLines(lines, [e]).length > 0);
      if (!sent.length) continue;
      out.set(repeatKey(order.id, vendor), { at: sent.map((e) => e.at).join(" och "), lines: repeatedLines(lines, sent) });
    }
  }
  return out;
}
function extraOrderNotes(order, others, plan, ran = /* @__PURE__ */ new Set()) {
  const vendors = [...new Set(order.items.map(effectiveVendor).filter((v) => !!v))];
  return vendors.flatMap((vendor) => {
    const lines = linesTo(order, vendor);
    if (!lines.length) return [];
    const sent = earlierOrders(others, { locationId: order.location_id, vendor, before: order.created_at, excludeId: order.id }).filter((e) => e.sent);
    const repeated = repeatedLines(lines, sent);
    const next = plan.find((d) => d.vendor === vendor);
    const text = [
      ...sent.length ? [`Beställde även ${sent.map((e) => e.at).join(" och ")}, redan skickat`] : [],
      ...repeated.length ? [`Samma varor då: ${linesText(repeated)}`] : [],
      ...next?.action === "send" ? [`Skickas automatiskt ca ${stockholmClock(next.at)}`] : [],
      ...!next && ran.has(vendor) ? ["Kom efter dagens utskick: följer med i morgon om du inte skickar den för hand"] : [],
      // "Samma varor" står redan på raden ovanför
      ...next?.action === "hold" && holdsUnexpectedly(next.reason) ? [`Skickas inte av sig själv${next.reason === "repeat" ? "" : ` (${AUTO_HOLD_TEXT[next.reason]})`}, kolla på tavlan`] : []
    ];
    return text.length ? [{ vendor, extra: sent.length > 0, text }] : [];
  });
}

// src/lib/orderFlow.ts
var TZ = "Europe/Stockholm";
var dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
var clockFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
var stockholmDay = (d) => dayFormat.format(typeof d === "string" ? new Date(d) : d);
var stockholmClock = (d) => clockFormat.format(typeof d === "string" ? new Date(d) : d);
var parseDay = (day) => {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
var addDays = (day, n) => new Date(parseDay(day) + n * 864e5).toISOString().slice(0, 10);
var weekdayOf = (day) => new Date(parseDay(day)).getUTCDay();
var isWeekend = (day) => {
  const w = weekdayOf(day);
  return w === 0 || w === 6;
};
var toMinutes = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
};
function formatCountdown(minutes) {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}
var effectiveVendor = (item) => item.vendor_override ?? item.product?.vendor ?? null;
var EXPECT_DEFAULTS = { weeks: 12, minHits: 3, minShare: 0.5, recentWeeks: 6, recentMinHits: 3 };
var pairKey = (locationId, vendor) => `${locationId}|${vendor}`;
function expectedVendors(activity, day, opts = EXPECT_DEFAULTS) {
  return pairStats(activity, day, opts).filter((p) => p.expected).map(({ expected: _expected, ...e }) => e);
}
var byUsualTime = (a, b) => a.locationId.localeCompare(b.locationId) || (a.usualTime ?? "99").localeCompare(b.usualTime ?? "99") || a.vendor.localeCompare(b.vendor, "sv");
function pairStats(activity, day, opts = EXPECT_DEFAULTS) {
  const from = addDays(day, -opts.weeks * 7);
  const weekday = weekdayOf(day);
  const byPair = /* @__PURE__ */ new Map();
  for (const row of activity) {
    if (!row.vendor || row.day >= day || row.day < from) continue;
    const key = pairKey(row.location_id, row.vendor);
    const list = byPair.get(key) ?? [];
    list.push(row);
    byPair.set(key, list);
  }
  const result = [];
  for (const rows of byPair.values()) {
    const firstDay = rows.reduce((min, r) => r.day < min ? r.day : min, rows[0].day);
    const lastDay = rows.reduce((max, r) => r.day > max ? r.day : max, rows[0].day);
    const hitDays = new Set(rows.filter((r) => weekdayOf(r.day) === weekday).map((r) => r.day));
    const count = (weeks) => {
      let observed2 = 0;
      let hits2 = 0;
      for (let k = 1; k <= weeks; k++) {
        const d = addDays(day, -7 * k);
        if (d < firstDay) break;
        observed2++;
        if (hitDays.has(d)) hits2++;
      }
      return { observed: observed2, hits: hits2 };
    };
    const long = count(opts.weeks);
    const recent = count(opts.recentWeeks);
    const longOk = long.observed > 0 && long.hits >= opts.minHits && long.hits / long.observed >= opts.minShare;
    const recentOk = recent.hits >= opts.recentMinHits;
    const { hits, observed } = longOk || !recentOk ? long : recent;
    const times = rows.filter((r) => r.kind === "order" && r.first_time && hitDays.has(r.day)).map((r) => r.first_time).sort();
    result.push({
      locationId: rows[0].location_id,
      vendor: rows[0].vendor,
      hits,
      observed,
      usualTime: times.length ? times[Math.floor((times.length - 1) / 2)] : null,
      lastDay,
      source: "auto",
      expected: longOk || recentOk
    });
  }
  return result.sort(byUsualTime);
}
var daysBetween = (from, to) => Math.round((parseDay(to) - parseDay(from)) / 864e5);
var EARLY_MIN_ORDER_DAYS = 4;
function orderedEarly(activity, day, opts = EXPECT_DEFAULTS) {
  const from = addDays(day, -opts.weeks * 7);
  const daysByPair = /* @__PURE__ */ new Map();
  for (const row of activity) {
    if (!row.vendor || row.kind !== "order" || row.day >= day || row.day < from) continue;
    const key = pairKey(row.location_id, row.vendor);
    daysByPair.set(key, (daysByPair.get(key) ?? /* @__PURE__ */ new Set()).add(row.day));
  }
  const covered = /* @__PURE__ */ new Map();
  for (const [key, set] of daysByPair) {
    if (set.size < EARLY_MIN_ORDER_DAYS) continue;
    const days = [...set].sort();
    const gaps = days.slice(1).map((d, i) => daysBetween(days[i], d)).sort((a, b) => a - b);
    const usualGap = gaps[Math.floor((gaps.length - 1) / 2)];
    const last = days[days.length - 1];
    if (daysBetween(last, day) * 3 <= usualGap) covered.set(key, last);
  }
  return covered;
}
var dayOverride = (vendor, day) => vendor?.day_overrides?.find((o) => o.day === day) ?? null;
function resolveExpectations(activity, day, configs, opts = EXPECT_DEFAULTS, overrides = []) {
  const stats = pairStats(activity, day, opts);
  const statByPair = new Map(stats.map((s) => [pairKey(s.locationId, s.vendor), s]));
  const configByPair = new Map(configs.map((c) => [pairKey(c.locationId, c.vendor), c]));
  const weekday = weekdayOf(day);
  const result = [];
  for (const { expected, ...s } of stats) {
    const c = configByPair.get(pairKey(s.locationId, s.vendor));
    if (expected && (!c || c.mode === "auto")) result.push(s);
  }
  for (const c of configs) {
    if (c.mode !== "fixed" || !c.weekdays.includes(weekday)) continue;
    const s = statByPair.get(pairKey(c.locationId, c.vendor));
    result.push({
      locationId: c.locationId,
      vendor: c.vendor,
      hits: s?.hits ?? 0,
      observed: s?.observed ?? 0,
      usualTime: s?.usualTime ?? null,
      lastDay: s?.lastDay ?? null,
      source: "fixed"
    });
  }
  const kindOf = new Map(overrides.filter((o) => o.day === day).map((o) => [pairKey(o.location_id, o.vendor), o.kind]));
  const has = new Set(result.map((e) => pairKey(e.locationId, e.vendor)));
  for (const o of overrides) {
    const key = pairKey(o.location_id, o.vendor);
    if (o.day !== day || o.kind !== "order" || has.has(key)) continue;
    has.add(key);
    const s = statByPair.get(key);
    result.push({
      locationId: o.location_id,
      vendor: o.vendor,
      hits: s?.hits ?? 0,
      observed: s?.observed ?? 0,
      usualTime: s?.usualTime ?? null,
      lastDay: s?.lastDay ?? null,
      source: "fixed"
    });
  }
  const early = orderedEarly(activity, day, opts);
  return result.filter((e) => {
    const key = pairKey(e.locationId, e.vendor);
    const kind = kindOf.get(key);
    if (kind === "none") return false;
    return kind === "order" || !(e.source === "auto" && early.has(key));
  }).sort(byUsualTime);
}
var covers = (d, locationId, day) => d.from_day <= day && d.to_day >= day && d.location_ids.includes(locationId);
function openDayBefore(deviations, locationId, fromDay) {
  let day = addDays(fromDay, -1);
  while (deviations.some((d) => d.kind === "closed" && covers(d, locationId, day))) day = addDays(day, -1);
  return day;
}
function expandDeviations(deviations, overrides, activity, configs, days) {
  if (!deviations.length) return overrides;
  const key = (o) => `${pairKey(o.location_id, o.vendor)}|${o.day}`;
  const own = new Set(overrides.map(key));
  const derived = /* @__PURE__ */ new Map();
  const put = (o) => {
    if (!own.has(key(o))) derived.set(key(o), o);
  };
  const cache = /* @__PURE__ */ new Map();
  const usual = (day, asOf, locationId) => {
    const id = `${day}|${asOf}`;
    const list = cache.get(id) ?? resolveExpectations(activity.filter((r) => r.day < asOf), day, configs);
    cache.set(id, list);
    return list.filter((e) => e.locationId === locationId).map((e) => e.vendor);
  };
  for (const d of deviations) {
    if (d.kind !== "closed" || !d.order_before) continue;
    for (const location_id of d.location_ids) {
      const target = openDayBefore(deviations, location_id, d.from_day);
      if (!days.includes(target)) continue;
      const timed = deviations.find((x) => x.kind === "time" && covers(x, location_id, target));
      for (let k = 0; k < 7 && addDays(d.from_day, k) <= d.to_day; k++) {
        for (const vendor of usual(addDays(d.from_day, k), target, location_id)) {
          put({
            location_id,
            vendor,
            day: target,
            kind: "order",
            order_by: timed?.order_by ?? null,
            updated_at: timed?.updated_at ?? d.updated_at ?? null
          });
        }
      }
    }
  }
  for (const kind of ["time", "closed"]) {
    for (const d of deviations) {
      if (d.kind !== kind) continue;
      for (const day of days) {
        for (const location_id of d.location_ids) {
          if (!covers(d, location_id, day)) continue;
          for (const vendor of usual(day, day, location_id)) {
            put({
              location_id,
              vendor,
              day,
              kind: kind === "closed" ? "none" : "order",
              order_by: kind === "closed" ? null : d.order_by,
              updated_at: d.updated_at ?? null
            });
          }
        }
      }
    }
  }
  return [...overrides, ...derived.values()];
}
function weekdayStats(activity, today, opts = EXPECT_DEFAULTS) {
  const out = /* @__PURE__ */ new Map();
  for (let k = 1; k <= 7; k++) {
    const day = addDays(today, k);
    for (const s of pairStats(activity, day, opts)) {
      const key = pairKey(s.locationId, s.vendor);
      const list = out.get(key) ?? [];
      list.push({ weekday: weekdayOf(day), hits: s.hits, observed: s.observed, expected: s.expected });
      out.set(key, list);
    }
  }
  for (const list of out.values()) list.sort((a, b) => MONDAY_FIRST.indexOf(a.weekday) - MONDAY_FIRST.indexOf(b.weekday));
  return out;
}
var MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];
var WEEKDAY_SHORT = ["sön", "mån", "tis", "ons", "tor", "fre", "lör"];
function formatWeekdays(days) {
  const set = new Set(days);
  if (set.size === 7) return "alla dagar";
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return "mån–fre";
  return MONDAY_FIRST.filter((d) => set.has(d)).map((d) => WEEKDAY_SHORT[d]).join(", ");
}
var duplicateKey = (vendor, orderIds) => `${vendor}|${[...orderIds].sort().join(",")}`;
var isOpenOrder = (o) => o.status === "pending" && !o.deleted_at && !o.no_order_vendor;
function vendorLines(order, vendor) {
  const lines = /* @__PURE__ */ new Map();
  for (const item of order.items) {
    if (item.notify_excluded || effectiveVendor(item) !== vendor) continue;
    lines.set(item.product_id, (lines.get(item.product_id) ?? 0) + item.quantity);
  }
  return lines;
}
var sameLines = (a, b) => a.size === b.size && [...a].every(([pid, qty]) => b.get(pid) === qty);
function findDuplicates(orders, dismissed = /* @__PURE__ */ new Set()) {
  const buckets = /* @__PURE__ */ new Map();
  for (const order of orders) {
    if (!isOpenOrder(order)) continue;
    const done = new Set(order.done_vendors ?? []);
    const day = stockholmDay(order.created_at);
    const vendors = new Set(order.items.map(effectiveVendor).filter((v) => !!v && !done.has(v)));
    for (const vendor of vendors) {
      const lines = vendorLines(order, vendor);
      if (lines.size === 0) continue;
      const key = `${order.location_id}|${vendor}|${day}`;
      const list = buckets.get(key) ?? [];
      list.push({ order, lines });
      buckets.set(key, list);
    }
  }
  const groups = [];
  for (const [bucketKey, entries] of buckets) {
    if (entries.length < 2) continue;
    const [locationId, vendor, day] = bucketKey.split("|");
    entries.sort((a, b) => a.order.created_at.localeCompare(b.order.created_at));
    const parent = entries.map((_, i) => i);
    const find = (i) => parent[i] === i ? i : parent[i] = find(parent[i]);
    const owners = /* @__PURE__ */ new Map();
    entries.forEach((e, i) => {
      for (const pid of e.lines.keys()) owners.set(pid, [...owners.get(pid) ?? [], i]);
    });
    for (const idx of owners.values()) {
      for (const i of idx.slice(1)) parent[find(i)] = find(idx[0]);
    }
    const components = /* @__PURE__ */ new Map();
    entries.forEach((_, i) => components.set(find(i), [...components.get(find(i)) ?? [], i]));
    for (const members of components.values()) {
      if (members.length < 2) continue;
      const group = members.map((i) => entries[i]);
      const orderIds = group.map((g) => g.order.id);
      const key = duplicateKey(vendor, orderIds);
      if (dismissed.has(key)) continue;
      const shared = [...owners].filter(([, idx]) => idx.filter((i) => members.includes(i)).length >= 2).length;
      groups.push({
        key,
        locationId,
        vendor,
        day,
        orderIds,
        rows: Object.fromEntries(group.map((g) => [g.order.id, g.lines.size])),
        shared,
        identical: group.every((g) => sameLines(g.lines, group[0].lines))
      });
    }
  }
  return groups;
}
function laterOrders(group, orders) {
  const byId = new Map(orders.map((o) => [o.id, o]));
  const keep = byId.get(group.orderIds[0]);
  if (!keep) throw new Error("Ordern som ska behållas finns inte längre");
  const later = group.orderIds.slice(1).map((id) => {
    const o = byId.get(id);
    if (!o) throw new Error("En av ordrarna finns inte längre");
    return o;
  });
  return { keep, later };
}
function removalSteps(later, vendor) {
  const deleteItemIds = [];
  const softDeleteOrderIds = [];
  for (const o of later) {
    if (o.items.every((i) => effectiveVendor(i) === vendor)) softDeleteOrderIds.push(o.id);
    else deleteItemIds.push(...o.items.filter((i) => effectiveVendor(i) === vendor).map((i) => i.id));
  }
  return { deleteItemIds, softDeleteOrderIds };
}
function planDuplicateRemove(group, orders) {
  const { keep, later } = laterOrders(group, orders);
  const kept = vendorLines(keep, group.vendor);
  const onlyInLater = /* @__PURE__ */ new Set();
  for (const o of later) for (const pid of vendorLines(o, group.vendor).keys()) if (!kept.has(pid)) onlyInLater.add(pid);
  return {
    keepId: keep.id,
    quantityUpdates: [],
    inserts: [],
    ...removalSteps(later, group.vendor),
    onlyInLater: onlyInLater.size
  };
}
function planDuplicateMerge(group, orders) {
  const { keep, later } = laterOrders(group, orders);
  const keepItems = /* @__PURE__ */ new Map();
  for (const item of keep.items) {
    if (item.notify_excluded || effectiveVendor(item) !== group.vendor || keepItems.has(item.product_id)) continue;
    keepItems.set(item.product_id, { id: item.id, quantity: item.quantity });
  }
  const updates = /* @__PURE__ */ new Map();
  const inserts = /* @__PURE__ */ new Map();
  const onlyInLater = /* @__PURE__ */ new Set();
  for (const o of later) {
    for (const item of o.items) {
      if (item.notify_excluded || effectiveVendor(item) !== group.vendor) continue;
      const existing = keepItems.get(item.product_id);
      if (existing) {
        const best = Math.max(updates.get(existing.id) ?? existing.quantity, item.quantity);
        if (best !== existing.quantity) updates.set(existing.id, best);
        continue;
      }
      onlyInLater.add(item.product_id);
      const pending = inserts.get(item.product_id);
      if (pending) pending.quantity = Math.max(pending.quantity, item.quantity);
      else inserts.set(item.product_id, {
        order_id: keep.id,
        product_id: item.product_id,
        quantity: item.quantity,
        // Behåll leverantören explicit om raden var flyttad i den senare ordern
        vendor_override: item.vendor_override ?? null,
        unit_override: item.unit_override ?? null,
        notify_excluded: false
      });
    }
  }
  return {
    keepId: keep.id,
    quantityUpdates: [...updates].map(([id, quantity]) => ({ id, quantity })),
    inserts: [...inserts.values()],
    ...removalSteps(later, group.vendor),
    onlyInLater: onlyInLater.size
  };
}
var normalizeName = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
function sameName(a, b) {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return false;
  return x === y || x.split(" ")[0] === y.split(" ")[0];
}
var shiftMinutes = (s) => toMinutes(s.end) - toMinutes(s.start);
function pickOrderer({ responsible, reserve, regulars, shifts }) {
  const regular = responsible || regulars[0] || null;
  const regularSource = responsible ? "responsible" : "regular";
  if (shifts === null) {
    return { name: regular, start: null, end: null, reserve: false, regular, regularOff: false, source: regular ? regularSource : "none" };
  }
  const onShift = (name) => name ? shifts.find((s) => sameName(s.name, name)) : void 0;
  const pick = (shift, name, source, isReserve) => ({
    name,
    start: shift.start,
    end: shift.end,
    reserve: isReserve,
    regular,
    regularOff: isReserve && !!regular,
    source
  });
  const regularShift = onShift(regular);
  if (regular && regularShift) return pick(regularShift, regular, regularSource, false);
  const backups = [reserve, ...responsible ? [] : regulars.slice(1)].filter((n) => !!n && !(regular && sameName(n, regular)));
  for (const name of backups) {
    const s = onShift(name);
    if (s) return pick(s, name, "reserve", true);
  }
  const longest = [...shifts].sort((a, b) => shiftMinutes(b) - shiftMinutes(a) || a.start.localeCompare(b.start) || a.name.localeCompare(b.name, "sv"))[0];
  if (longest) return pick(longest, longest.name, "schedule", !!regular);
  return { name: null, start: null, end: null, reserve: false, regular, regularOff: !!regular, source: "none" };
}
function responsibleFor(location, vendor, nameOf) {
  const responsibleId = vendor?.responsibleId ?? location?.responsibleId ?? null;
  const reserveId = vendor?.reserveId ?? location?.reserveId ?? null;
  const responsible = responsibleId ? nameOf(responsibleId) ?? null : null;
  const reserve = reserveId && reserveId !== responsibleId ? nameOf(reserveId) ?? null : null;
  return { responsible, reserve };
}
function resolveRestaurant(locationName, restaurants, mode = "auto", restaurantId = null) {
  if (mode === "none") return null;
  if (mode === "manual") return restaurants.find((r) => r.id === restaurantId) ?? null;
  return matchRestaurant(locationName, restaurants);
}
function matchRestaurant(locationName, restaurants) {
  const loc = normalizeName(locationName);
  const exact = restaurants.find((r) => normalizeName(r.name) === loc);
  if (exact) return exact;
  const words = new Set(loc.split(" "));
  const partial = restaurants.filter((r) => {
    const name = normalizeName(r.name);
    return name.split(" ").every((w) => words.has(w)) || loc.split(" ").every((w) => name.split(" ").includes(w));
  });
  return partial.length === 1 ? partial[0] : null;
}
var STATE_RANK = { ordered: 0, no_order: 1, waiting: 2 };
var waitingDeadline = (expectation, checkTime, sendTime) => [expectation?.usualTime ?? checkTime, sendTime].filter((t) => !!t).sort()[0];
function waitingText(waiting) {
  const late = waiting.filter((w) => w.late).map((w) => w.vendor);
  const coming = waiting.filter((w) => !w.late);
  const times = new Set(coming.map((w) => w.expectation?.usualTime ?? ""));
  const [only] = times;
  return {
    late: late.length ? `Saknas: ${late.join(", ")}` : "",
    coming: !coming.length ? "" : times.size === 1 ? `Väntas${only ? ` ca ${only}` : ""}: ${coming.map((w) => w.vendor).join(", ")}` : `Väntas: ${coming.map((w) => `${w.vendor}${w.expectation?.usualTime ? ` ${w.expectation.usualTime}` : ""}`).join(", ")}`
  };
}
function buildColumns({ locationIds, orders, expectations, hiddenGaps, duplicates, today, isLate = () => true }) {
  const columns = /* @__PURE__ */ new Map();
  const inDuplicate = new Set(duplicates.flatMap((d) => d.orderIds));
  for (const locationId of locationIds) {
    const locOrders = orders.filter((o) => o.location_id === locationId && !o.deleted_at);
    const todays = locOrders.filter((o) => stockholmDay(o.created_at) === today);
    const statuses = /* @__PURE__ */ new Map();
    const status = (vendor) => {
      let s = statuses.get(vendor);
      if (!s) {
        s = { vendor, state: "waiting", expectation: null, orderIds: [], noOrder: null, late: false };
        statuses.set(vendor, s);
      }
      return s;
    };
    for (const e of expectations) {
      if (e.locationId === locationId && !hiddenGaps.has(pairKey(locationId, e.vendor))) status(e.vendor).expectation = e;
    }
    for (const o of todays) {
      if (o.no_order_vendor) {
        const s = status(o.no_order_vendor);
        s.noOrder = o;
        if (s.state !== "ordered") s.state = "no_order";
        continue;
      }
      const vendors2 = new Set(o.items.map(effectiveVendor).filter((v) => !!v));
      for (const v of vendors2) {
        const s = status(v);
        if (o.status === "stopped") {
          if (s.state === "waiting") s.state = "no_order";
        } else {
          s.state = "ordered";
          s.orderIds.push(o.id);
        }
      }
    }
    for (const s of statuses.values()) s.late = s.state === "waiting" && isLate(s.vendor, s.expectation);
    const vendors = [...statuses.values()].sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || (a.expectation?.usualTime ?? "99").localeCompare(b.expectation?.usualTime ?? "99") || a.vendor.localeCompare(b.vendor, "sv"));
    const waiting = vendors.filter((v) => v.state === "waiting");
    const colDuplicates = duplicates.filter((d) => d.locationId === locationId);
    const open = locOrders.filter((o) => o.status === "pending" && !inDuplicate.has(o.id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const history = locOrders.filter((o) => o.status !== "pending").sort((a, b) => b.created_at.localeCompare(a.created_at));
    const bucket = colDuplicates.length > 0 || waiting.some((w) => w.late) ? "attention" : open.length > 0 ? "open" : waiting.length > 0 ? "waiting" : todays.length > 0 ? "done" : "empty";
    columns.set(locationId, {
      locationId,
      vendors,
      handled: vendors.length - waiting.length,
      total: vendors.length,
      duplicates: colDuplicates,
      open,
      waiting,
      history,
      bucket
    });
  }
  return columns;
}
var BUCKET_RANK = { attention: 0, open: 1, waiting: 2, done: 3, empty: 4 };
function sortColumns(locations, columns) {
  const rank = (l) => BUCKET_RANK[columns.get(l.id)?.bucket ?? "empty"];
  const sorted = locations.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map((x) => x.l);
  return {
    active: sorted.filter((l) => rank(l) < BUCKET_RANK.empty),
    empty: sorted.filter((l) => rank(l) === BUCKET_RANK.empty)
  };
}
var DEFAULT_FLOW_SETTINGS = {
  weekday: { remind: "10:00", check: "13:00", send: "20:30" },
  weekend: { remind: "10:00", check: "11:30", send: "13:00" },
  boardOverview: true,
  remindersEnabled: false,
  autoSend: false,
  dryRun: true,
  smsFallback: false,
  macSms: false,
  chefsAuto: false,
  reminderTexts: { sv: null, vi: null }
};
var TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
function validateTimes(t) {
  if (![t.remind, t.check, t.send].every((x) => TIME_RE.test(x))) return "Ange tiderna som TT:MM.";
  if (!(t.remind < t.check && t.check < t.send)) return "Tiderna måste ligga i ordning: påminnelse, sedan kontroll, sedan utskick.";
  return null;
}
var timesFor = (settings, day) => isWeekend(day) ? settings.weekend : settings.weekday;
function flowSteps(settings, now, doneKeys = /* @__PURE__ */ new Set()) {
  const times = timesFor(settings, stockholmDay(now));
  const nowMin = toMinutes(stockholmClock(now));
  let nextFound = false;
  return ["remind", "check", "send"].map((key) => {
    const time = times[key];
    const enabled = key === "send" ? settings.autoSend : settings.remindersEnabled;
    const left = toMinutes(time) - nowMin;
    let state;
    if (doneKeys.has(key)) state = "done";
    else if (left <= 0) state = "passed";
    else if (!nextFound) {
      state = "next";
      nextFound = true;
    } else state = "later";
    return { key, time, enabled, state, minutesLeft: left > 0 ? left : null };
  });
}
function aggregateVendorLines(locations) {
  const lines = /* @__PURE__ */ new Map();
  for (const [store, items] of locations) {
    for (const item of items) {
      const key = `${item.product}|${item.unit}`;
      const line = lines.get(key) ?? { product: item.product, unit: item.unit, total: 0, stores: [] };
      line.total += item.quantity;
      const existing = line.stores.find((s) => s.name === store);
      if (existing) existing.quantity += item.quantity;
      else line.stores.push({ name: store, quantity: item.quantity });
      lines.set(key, line);
    }
  }
  return [...lines.values()].sort((a, b) => b.total - a.total || a.product.localeCompare(b.product, "sv"));
}
var STEP_GRACE_MINUTES = 30;
var SMS_AFTER_MINUTES = 30;
var SMS_FALLBACK_AVAILABLE = false;
function dueReminderStep(settings, now, handled, timesChangedAt = null) {
  if (!settings.remindersEnabled) return { run: null, skip: [] };
  const today = stockholmDay(now);
  const nowMin = toMinutes(stockholmClock(now));
  const times = timesFor(settings, today);
  const changedMin = timesChangedAt && stockholmDay(timesChangedAt) === today ? toMinutes(stockholmClock(timesChangedAt)) : -1;
  const due = ["remind", "check"].filter((key) => {
    const t = toMinutes(times[key]);
    return !handled.has(key) && t <= nowMin && nowMin < t + STEP_GRACE_MINUTES && changedMin < t;
  });
  if (!due.length) return { run: null, skip: [] };
  return { run: due[due.length - 1], skip: due.slice(0, -1) };
}
var AHEAD_STEP = "ahead";
function dueAheadStep(settings, now, handled, timesChangedAt = null) {
  if (!settings.remindersEnabled || handled.has(AHEAD_STEP)) return false;
  const today = stockholmDay(now);
  const nowMin = toMinutes(stockholmClock(now));
  const t = toMinutes(timesFor(settings, today).remind);
  const changedMin = timesChangedAt && stockholmDay(timesChangedAt) === today ? toMinutes(stockholmClock(timesChangedAt)) : -1;
  return t <= nowMin && nowMin < t + STEP_GRACE_MINUTES && changedMin < t;
}
function reminderRecipients(kind, p) {
  const responsible = p.responsible || p.regulars[0] || null;
  const reserve = p.reserve || (p.responsible ? null : p.regulars.find((n) => !responsible || !sameName(n, responsible)) ?? null);
  if (p.regularOff) {
    if (reserve) return [{ name: reserve, role: "reserve" }];
    const name = kind === "manual" ? p.orderer || responsible : null;
    return name ? [{ name, role: "orderer" }] : [];
  }
  if (kind !== "check") {
    const name = p.orderer || responsible;
    return name ? [{ name, role: "orderer" }] : [];
  }
  const list = [];
  const add = (name, role) => {
    if (name && !list.some((r) => sameName(r.name, name))) list.push({ name, role });
  };
  add(responsible, "responsible");
  add(p.orderer, "orderer");
  return list;
}
function unremindedPairs(kind, waiting, peopleFor) {
  return waiting.flatMap((w) => {
    const p = peopleFor(w.locationId, w.vendor);
    if (reminderRecipients(kind, p).length) return [];
    return [{ ...w, responsible: p.responsible || p.regulars[0] || null, regularOff: !!p.regularOff }];
  });
}
function unremindedSummary(pairs, locationName) {
  if (!pairs.length) return null;
  const why = (p) => !p.responsible ? "ingen ansvarig är vald" : p.regularOff ? `${firstNameOf(p.responsible)} är ledig och ingen reserv finns` : `${firstNameOf(p.responsible)} går inte att nå`;
  const lines = /* @__PURE__ */ new Map();
  for (const p of pairs) {
    const key = `${p.locationId}|${why(p)}`;
    const line = lines.get(key) ?? { head: `${locationName(p.locationId)} (${why(p)})`, vendors: [] };
    if (!line.vendors.includes(p.vendor)) line.vendors.push(p.vendor);
    lines.set(key, line);
  }
  return {
    title: pairs.length === 1 ? "En beställning saknas och ingen påminns" : `${pairs.length} beställningar saknas och ingen påminns`,
    body: [...lines.values()].map((l) => `${l.head}: ${joinSwedish(l.vendors.sort((a, b) => a.localeCompare(b, "sv")))}`).join("\n")
  };
}
function remindedOnly(waiting, vendors) {
  const on = new Set(vendors.filter((v) => v.remind_staff).map((v) => v.name));
  return waiting.filter((w) => on.has(w.vendor));
}
function planReminderNotices(kind, waiting, peopleFor) {
  const notices = [];
  for (const { locationId, vendor } of waiting) {
    for (const r of reminderRecipients(kind, peopleFor(locationId, vendor))) {
      let n = notices.find((x) => x.locationId === locationId && normalizeName(x.recipient) === normalizeName(r.name));
      if (!n) {
        n = { locationId, recipient: r.name, items: [] };
        notices.push(n);
      }
      if (!n.items.some((i) => i.vendor === vendor)) n.items.push({ vendor, role: r.role });
    }
  }
  for (const n of notices) n.items.sort((a, b) => a.vendor.localeCompare(b.vendor, "sv"));
  return notices;
}
function planAheadNotices({ tomorrow, today, regularFor, shiftsToday, shiftsTomorrow }) {
  const notices = [];
  for (const { locationId, vendor } of tomorrow) {
    if (today.has(pairKey(locationId, vendor))) continue;
    const regular = regularFor(locationId, vendor);
    const now = shiftsToday(locationId);
    const next = shiftsTomorrow(locationId);
    if (!regular || !now || !next?.length) continue;
    if (!now.some((s) => sameName(s.name, regular)) || next.some((s) => sameName(s.name, regular))) continue;
    let n = notices.find((x) => x.locationId === locationId && normalizeName(x.recipient) === normalizeName(regular));
    if (!n) {
      n = { locationId, recipient: regular, items: [] };
      notices.push(n);
    }
    if (!n.items.some((i) => i.vendor === vendor)) n.items.push({ vendor, role: "responsible" });
  }
  for (const n of notices) n.items.sort((a, b) => a.vendor.localeCompare(b.vendor, "sv"));
  return notices;
}
function orderedAhead(aheadRows, orders, today) {
  const yesterday = addDays(today, -1);
  const covered = /* @__PURE__ */ new Set();
  for (const r of aheadRows) {
    const hit = orders.some((o) => o.location_id === r.location_id && !o.deleted_at && o.status !== "stopped" && stockholmDay(o.created_at) === yesterday && o.items.some((i) => (i.vendor_override ?? i.product?.vendor ?? null) === r.vendor));
    if (hit) covered.add(pairKey(r.location_id, r.vendor));
  }
  return covered;
}
function joinNames(list, and) {
  if (list.length <= 1) return list[0] ?? "";
  return `${list.slice(0, -1).join(", ")} ${and} ${list[list.length - 1]}`;
}
var joinSwedish = (list) => joinNames(list, "och");
var firstNameOf = (name) => name.trim().split(/\s+/)[0];
var NO_ORDER_BUTTON_VENDOR = "Kho";
var REMINDER_TEXT_MAX = 500;
function reminderDeadline(settings, vendors, now) {
  if (!settings.autoSend || settings.dryRun || !vendors.length) return null;
  const day = stockholmDay(now);
  const first = vendors.map((v) => sendTimeFor(settings, v, day)).sort()[0];
  return first > stockholmClock(now) ? first : null;
}
var REMINDER_FIELDS = [
  { field: "{namn}", label: "Namn" },
  { field: "{leverantör}", label: "Leverantör" },
  { field: "{butik}", label: "Butik" },
  { field: "{när}", label: "Senaste tid" },
  { field: "{ingen}", label: "Ingen beställning" }
];
var REMINDER_TEMPLATE_MAX = 300;
var DEFAULT_REMINDER_TEXTS = {
  sv: "Hej {namn}! {leverantör} saknas i dag. Beställ {när} {ingen}.",
  vi: "Hej {namn}! Hôm nay chưa có đơn cho {leverantör}. Đặt {när} {ingen}."
};
var DEFAULT_CHECK_TEXTS = {
  sv: "Hej {namn}! {leverantör} saknas fortfarande i dag. Beställ {när} {ingen}.",
  vi: "Hej {namn}! Hôm nay vẫn chưa có đơn cho {leverantör}. Đặt {när} {ingen}."
};
var AHEAD_REMINDER_TEXTS = {
  sv: "Hej {namn}! Du jobbar inte i morgon, men {leverantör} ska beställas i morgon. Lägg beställningen redan i dag.",
  vi: "Hej {namn}! Ngày mai bạn không đi làm, nhưng ngày mai cần đặt hàng {leverantör}. Hãy đặt luôn trong hôm nay."
};
var normalizeField = (field) => field.normalize("NFC").toLowerCase();
function reminderTemplateProblem(template) {
  const text = template.trim();
  if (!text) return "Skriv en text.";
  if (text.length > REMINDER_TEMPLATE_MAX) return `Texten får vara högst ${REMINDER_TEMPLATE_MAX} tecken.`;
  const known = new Set(REMINDER_FIELDS.map((f) => f.field));
  const unknown = (text.match(/\{[^{}]*\}/g) ?? []).find((f) => !known.has(normalizeField(f)));
  return unknown ? `${unknown} finns inte. Använd knapparna ovanför texten.` : null;
}
function reminderText({ kind, vendors, recipient, locationName, language, deadline, texts }) {
  const vi = language === "vi";
  const canSkip = vendors.length === 1 && vendors[0] === NO_ORDER_BUTTON_VENDOR;
  const values = {
    "{namn}": recipient ? firstNameOf(recipient) : "",
    "{leverantör}": vi ? joinNames(vendors, "và") : joinSwedish(vendors),
    "{butik}": locationName,
    "{när}": deadline ? `${vi ? "trước" : "före"} ${deadline}` : vi ? "ngay" : "nu",
    "{ingen}": canSkip ? `${vi ? "hoặc bấm" : "eller tryck"} "Ingen beställning"` : ""
  };
  const template = kind === "ahead" ? AHEAD_REMINDER_TEXTS[language] : texts[language] ?? (kind === "check" ? DEFAULT_CHECK_TEXTS : DEFAULT_REMINDER_TEXTS)[language];
  return template.replace(/([ \t]*)(\{[^{}]*\})/g, (all, space, field) => {
    const value = values[normalizeField(field)];
    if (value === void 0) return all;
    return value && space + value;
  }).trim();
}
var reminderTitle = (kind, locationName) => kind === "check" ? `Saknas fortfarande · ${locationName}` : kind === "ahead" ? `Beställ redan i dag · ${locationName}` : `Dags att beställa · ${locationName}`;
var reminderSms = (text, url) => `${text.trim()}
${url}`;
var reminderTextFromSms = (body) => body.replace(/\s*https?:\/\/\S+\s*$/, "").trim();
function missedReminders(notices) {
  const missed = notices.filter((n) => n.status === "no_contact" || n.status === "failed");
  if (!missed.length) return null;
  const why = (n) => {
    if (n.macOff) return "Macen är av";
    if (n.status === "failed") return "gick inte fram";
    return n.phone ? "notiser saknas" : "nummer och notiser saknas";
  };
  const reasons = [...new Set(missed.map(why))];
  const who = (n) => `${firstNameOf(n.recipient)} · ${n.location}: ${joinSwedish(n.vendors)}`;
  const title = missed.length === 1 ? "En påminnelse gick inte iväg" : `${missed.length} påminnelser gick inte iväg`;
  return reasons.length === 1 ? { title: `${title} (${reasons[0]})`, body: missed.map(who).join("\n") } : { title, body: missed.map((n) => `${who(n)} (${why(n)})`).join("\n") };
}
function reminderPath(locationName, { vendors, employeeId, token }) {
  const q = new URLSearchParams();
  if (vendors.length) q.set("leverantor", vendors.join(","));
  if (employeeId) q.set("anstalld", employeeId);
  if (token) q.set("paminn", token);
  const qs = q.toString();
  return `/order/${toSlug(locationName)}${qs ? `?${qs}` : ""}`;
}
function parseReminderParams(search) {
  const q = new URLSearchParams(search);
  const vendors = (q.get("leverantor") ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const employeeId = q.get("anstalld");
  const token = q.get("paminn");
  return {
    vendors,
    employeeId: employeeId && uuid.test(employeeId) ? employeeId : null,
    token: token && uuid.test(token) ? token : null
  };
}
function toE164(phone) {
  if (!phone) return null;
  const raw = phone.trim().replace(/[\s\-().]/g, "");
  let digits;
  if (raw.startsWith("+")) digits = raw.slice(1);
  else if (raw.startsWith("00")) digits = raw.slice(2);
  else if (raw.startsWith("0")) digits = `46${raw.slice(1)}`;
  else if (raw.startsWith("46")) digits = raw;
  else return null;
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith("46")) {
    const national = digits.slice(2);
    if (national.startsWith("0") || national.length < 7 || national.length > 9) return null;
  } else if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}
function findByName(name, people) {
  if (!name) return null;
  const n = normalizeName(name);
  if (!n) return null;
  const exact = people.filter((p) => normalizeName(p.name) === n);
  if (exact.length) return exact[0];
  const first = n.split(" ")[0];
  const byFirst = people.filter((p) => normalizeName(p.name).split(" ")[0] === first);
  return byFirst.length === 1 ? byFirst[0] : null;
}
function smsFallbackDue(rows, now, stillWaiting, afterMinutes = SMS_AFTER_MINUTES) {
  const byToken = /* @__PURE__ */ new Map();
  for (const r of rows) byToken.set(r.token, [...byToken.get(r.token) ?? [], r]);
  const cutoff = now.getTime() - afterMinutes * 6e4;
  const due = /* @__PURE__ */ new Map();
  for (const [token, list] of byToken) {
    const pushed = list.every((r) => r.channel === "push" && r.status === "sent");
    const untouched = list.every((r) => !r.opened_at && !r.sms_at);
    const old = list.every((r) => new Date(r.sent_at).getTime() <= cutoff);
    if (!pushed || !untouched || !old) continue;
    const vendors = list.filter((r) => stillWaiting(r.location_id, r.vendor)).map((r) => r.vendor);
    if (vendors.length) due.set(token, vendors);
  }
  return due;
}
function stockholmInstant(day, time) {
  const [y, m, d] = day.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const wanted = Date.UTC(y, m - 1, d, h, mi);
  let t = wanted;
  for (let i = 0; i < 2; i++) {
    const [ly, lm, ld] = stockholmDay(new Date(t)).split("-").map(Number);
    const [lh, lmi] = stockholmClock(new Date(t)).split(":").map(Number);
    t += wanted - Date.UTC(ly, lm - 1, ld, lh, lmi);
  }
  return new Date(t);
}
var locationOverrideText = (o) => o.kind === "none" ? "ingen beställning" : `senast ${o.order_by}`;
function withDayOverrides(vendors, overrides) {
  const byVendor = /* @__PURE__ */ new Map();
  for (const o of overrides) {
    if (o.kind !== "order" || !o.order_by) continue;
    const days = byVendor.get(o.vendor) ?? /* @__PURE__ */ new Map();
    const cur = days.get(o.day);
    days.set(o.day, {
      day: o.day,
      send_time: cur?.send_time && cur.send_time < o.order_by ? cur.send_time : o.order_by,
      updated_at: [cur?.updated_at, o.updated_at].filter((x) => !!x).sort().pop() ?? null
    });
    byVendor.set(o.vendor, days);
  }
  return vendors.map((v) => ({ ...v, day_overrides: [...byVendor.get(v.name)?.values() ?? []] }));
}
function lastTimeFor(vendor, day) {
  const o = dayOverride(vendor, day);
  if (o?.last_time) return o.last_time;
  const usual = (isWeekend(day) ? vendor?.last_weekend : vendor?.last_weekday) || null;
  return usual && o?.send_time && usual <= o.send_time ? null : usual;
}
var EXTRA_MINUTES_MIN = 5;
var EXTRA_MINUTES_MAX = 240;
function lateRuleText(v) {
  const last = v.last_weekday && v.last_weekend ? v.last_weekday === v.last_weekend ? v.last_weekday : `${v.last_weekday} · helg ${v.last_weekend}` : v.last_weekday ? `${v.last_weekday} vardag` : v.last_weekend ? `${v.last_weekend} helg` : null;
  if (v.extra_minutes != null) return `efter ${v.extra_minutes} min${last ? `, till ${last}` : ""}`;
  return last ? `samlat ${last}` : "nästa dag";
}
var ownSendTime = (vendor, day) => dayOverride(vendor, day)?.send_time || (isWeekend(day) ? vendor?.send_weekend : vendor?.send_weekday) || null;
function ownTimesText(v) {
  if (v.send_weekday && v.send_weekend) return v.send_weekday === v.send_weekend ? v.send_weekday : `${v.send_weekday} · helg ${v.send_weekend}`;
  if (v.send_weekday) return `${v.send_weekday} vardag`;
  if (v.send_weekend) return `${v.send_weekend} helg`;
  return null;
}
var sendTimeFor = (settings, vendor, day) => ownSendTime(vendor, day) ?? timesFor(settings, day).send;
var sendStepKey = (vendor, day) => vendor?.id && ownSendTime(vendor, day) ? `send:${vendor.id}` : "send";
function autoSendWindowStart(settings, day, vendor) {
  const prev = addDays(day, -1);
  const usual = timesFor(settings, prev).send;
  const own = ownSendTime(vendor, prev);
  return stockholmInstant(prev, own && own < usual ? own : usual);
}
function sendPhase(time, now, ran, changedAt) {
  if (ran) return "ran";
  const nowMin = toMinutes(stockholmClock(now));
  const t = toMinutes(time);
  if (nowMin < t) return "later";
  const changedMin = changedAt && stockholmDay(changedAt) === stockholmDay(now) ? toMinutes(stockholmClock(changedAt)) : -1;
  return nowMin < t + STEP_GRACE_MINUTES && changedMin < t ? "due" : "passed";
}
function vendorSendPhase(settings, vendor, now, handled, timesChangedAt = null) {
  const today = stockholmDay(now);
  const own = ownSendTime(vendor, today);
  const o = dayOverride(vendor, today);
  const changed = [vendor?.send_changed_at, o?.send_time ? o.updated_at : null].filter((x) => !!x).sort().pop() ?? null;
  return sendPhase(
    own ?? timesFor(settings, today).send,
    now,
    handled.has(sendStepKey(vendor, today)),
    own ? changed : timesChangedAt
  );
}
function dueSendStep(settings, now, handled, timesChangedAt = null) {
  return settings.autoSend && vendorSendPhase(settings, null, now, handled, timesChangedAt) === "due";
}
function dueSends(settings, now, handled, timesChangedAt, vendors) {
  if (!settings.autoSend) return { steps: [], vendors: [], main: false };
  const today = stockholmDay(now);
  const own = vendors.filter((v) => v.id && ownSendTime(v, today) && vendorSendPhase(settings, v, now, handled) === "due");
  const main = dueSendStep(settings, now, handled, timesChangedAt);
  return {
    steps: [...main ? ["send"] : [], ...own.map((v) => sendStepKey(v, today))],
    vendors: own.map((v) => v.name),
    main
  };
}
var inSendRun = (steps, vendor, day) => steps.includes(sendStepKey(vendor, day));
var AUTO_HOLD_TEXT = {
  duplicate: "dubblett",
  qty: "ovanligt antal",
  repeat: "samma varor redan skickade i dag",
  sms: "skickas via SMS",
  no_email: "ingen e-post",
  choose: "ingen tidigare e-post",
  special: "egen beställningsväg",
  mac_off: "Macen var av, SMS:et skickades inte",
  no_customer: "butiken saknar kundnummer",
  no_article: "en vara saknar artikelnummer",
  no_time: "hann inte skickas",
  tried: "redan provad för hand, kolla hos leverantören"
};
var normEmail = (s) => s.trim().toLowerCase();
function normPhone(s) {
  const p = s.replace(/[^\d+]/g, "");
  if (p.startsWith("00")) return `+${p.slice(2)}`;
  if (p.startsWith("0")) return `+46${p.slice(1)}`;
  if (p.startsWith("46")) return `+${p}`;
  return p;
}
function autoSendRoute(vendor, last) {
  const name = (vendor?.name ?? last?.vendor_name ?? "").toLowerCase().replace(/[\s-]/g, "");
  if (isChefsVendor(name)) return { kind: "chefs" };
  if (name.includes("tingstad") || vendor?.use_chefsculinar) return { kind: "hold", reason: "special" };
  const contacts = Array.isArray(vendor?.contacts) && vendor.contacts.length ? vendor.contacts.filter((c) => c && typeof c.value === "string" && c.value.trim()) : [
    ...vendor?.email ? [{ type: "email", value: vendor.email, label: null }] : [],
    ...vendor?.phone ? [{ type: "phone", value: vendor.phone, label: null }] : []
  ];
  const emails = contacts.filter((c) => c.type === "email");
  const phones = contacts.filter((c) => c.type === "phone");
  if (last && last.channel === "sms") {
    const same = phones.find((p) => normPhone(p.value) === normPhone(last.contact_value));
    return same ? { kind: "sms", phone: same.value.trim(), label: same.label?.trim() || null } : { kind: "hold", reason: "sms" };
  }
  if (!emails.length) return { kind: "hold", reason: "no_email" };
  if (last && last.channel !== "email") return { kind: "hold", reason: "sms" };
  if (last) {
    const same = emails.find((e) => normEmail(e.value) === normEmail(last.contact_value));
    if (same) return { kind: "email", email: same.value.trim(), label: same.label?.trim() || null };
  }
  if (emails.length === 1 && (phones.length === 0 || last)) {
    return { kind: "email", email: emails[0].value.trim(), label: emails[0].label?.trim() || null };
  }
  return { kind: "hold", reason: "choose" };
}
function planAutoSend({
  orders,
  since,
  include,
  handled,
  duplicates,
  qtyFlagged,
  vendors,
  lastSends,
  macSms = false,
  chefs = false,
  tried
}) {
  const vendorByName = new Map(vendors.map((v) => [v.name, v]));
  const lastByVendor = new Map(lastSends.map((l) => [l.vendor_name, l]));
  const dup = new Set(duplicates.flatMap((g) => g.orderIds.map((id) => `${id}|${g.vendor}`)));
  const sinceOf = typeof since === "function" ? since : () => since;
  const out = [];
  const open = orders.filter(isOpenOrder).sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const order of open) {
    const done = new Set(order.done_vendors ?? []);
    const names = [...new Set(order.items.map(effectiveVendor).filter((v) => !!v && !done.has(v)))].sort();
    for (const vendor of names) {
      const key = `${order.id}|${vendor}`;
      if (include && !include(vendor)) continue;
      if (handled?.has(key) || new Date(order.created_at) < sinceOf(vendor)) continue;
      if (vendorLines(order, vendor).size === 0) continue;
      const base = { orderId: order.id, locationId: order.location_id, vendor };
      const hold = (reason) => ({ ...base, action: "hold", reason, channel: null, contact: null, contactLabel: null });
      if (dup.has(key)) {
        out.push(hold("duplicate"));
        continue;
      }
      if (qtyFlagged.has(key)) {
        out.push(hold("qty"));
        continue;
      }
      const route = autoSendRoute(vendorByName.get(vendor) ?? { name: vendor }, lastByVendor.get(vendor));
      if (route.kind === "email") out.push({ ...base, action: "send", reason: null, channel: "email", contact: route.email, contactLabel: route.label });
      else if (route.kind === "sms" && macSms) out.push({ ...base, action: "send", reason: null, channel: "sms", contact: route.phone, contactLabel: route.label });
      else if (route.kind === "chefs") {
        const reason = !chefs ? "special" : tried?.has(order.id) ? "tried" : chefsHoldReason(order, vendor);
        if (reason) out.push(hold(reason));
        else out.push({ ...base, action: "send", reason: null, channel: "chefs", contact: order.location.chefsculinar_customer_id, contactLabel: null });
      } else out.push(hold(route.kind === "hold" ? route.reason : "sms"));
    }
  }
  return out;
}
var EXTRA_WAIT_MINUTES = 10;
var TICK_MS = 5 * 6e4;
var JUST_BEFORE_MS = 6e4;
function planExtraSends(input, { settings, now, runs }) {
  if (!settings.autoSend) return [];
  const today = stockholmDay(now);
  const byName = new Map(input.vendors.map((v) => [v.name, v]));
  const ranAt = (vendor) => {
    const v = byName.get(vendor);
    return new Date(runs.get(sendStepKey(v, today)) ?? stockholmInstant(today, sendTimeFor(settings, v, today)));
  };
  const created = new Map(input.orders.map((o) => [o.id, new Date(o.created_at).getTime()]));
  const plan = planAutoSend({
    ...input,
    orders: input.orders.filter((o) => !o.is_merged),
    handled: /* @__PURE__ */ new Set([...input.handled ?? [], ...input.sent]),
    since: (v) => new Date(ranAt(v).getTime() - JUST_BEFORE_MS),
    include: (v) => runs.has(sendStepKey(byName.get(v), today))
  });
  const tick = (ms) => Math.ceil(ms / TICK_MS) * TICK_MS;
  const lastAt = (vendor) => {
    const t = lastTimeFor(byName.get(vendor), today);
    return t ? stockholmInstant(today, t).getTime() : null;
  };
  const inTime = plan.filter((d) => {
    const last = lastAt(d.vendor);
    if (last !== null) return created.get(d.orderId) <= last;
    return byName.get(d.vendor)?.extra_minutes != null;
  });
  const newest = /* @__PURE__ */ new Map();
  for (const d of inTime) newest.set(d.vendor, Math.max(newest.get(d.vendor) ?? 0, created.get(d.orderId)));
  const goesAt = (vendor) => {
    const last = lastAt(vendor);
    const minutes = byName.get(vendor)?.extra_minutes;
    if (minutes == null) return tick(last);
    const soon = tick(newest.get(vendor) + minutes * 6e4);
    return last !== null ? Math.min(soon, tick(last)) : soon;
  };
  return inTime.map((d) => ({
    ...d,
    ...d.action === "send" && input.repeats.has(`${d.orderId}|${d.vendor}`) && { action: "hold", reason: "repeat", channel: null, contact: null, contactLabel: null },
    at: new Date(goesAt(d.vendor))
  })).filter((d) => stockholmDay(d.at) === today && now.getTime() < d.at.getTime() + STEP_GRACE_MINUTES * 6e4);
}
function lateAutoSends(input, opts) {
  const today = stockholmDay(opts.now);
  const tomorrow = addDays(today, 1);
  const byName = new Map(input.vendors.map((v) => [v.name, v]));
  const phase = (v) => vendorSendPhase(opts.settings, byName.get(v), opts.now, opts.ran, opts.timesChangedAt);
  const created = new Map(input.orders.map((o) => [o.id, new Date(o.created_at)]));
  const extra = new Set((opts.extra ?? []).map((d) => `${d.orderId}|${d.vendor}`));
  return planAutoSend({
    ...input,
    since: (v) => autoSendWindowStart(opts.settings, today, byName.get(v)),
    include: (v) => phase(v) === "ran" || phase(v) === "passed"
  }).filter((d) => d.action === "send" && !extra.has(`${d.orderId}|${d.vendor}`)).map((d) => ({
    orderId: d.orderId,
    vendor: d.vendor,
    next: created.get(d.orderId) >= autoSendWindowStart(opts.settings, tomorrow, byName.get(d.vendor)) ? sendTimeFor(opts.settings, byName.get(d.vendor), tomorrow) : null
  }));
}
var ALWAYS_BY_HAND = /* @__PURE__ */ new Set(["sms", "no_email", "choose", "special"]);
var holdsUnexpectedly = (reason) => !!reason && reason in AUTO_HOLD_TEXT && !ALWAYS_BY_HAND.has(reason);
function extraSendSummary(results) {
  const text = (r) => {
    switch (r.status) {
      case "sent":
        return "skickad";
      case "queued":
        return "SMS väntar på Macen";
      case "dry":
        return "skulle ha skickats";
      case "failed":
        return "gick inte iväg, skicka för hand";
      case "unclear":
        return "oklart om den gick fram, kolla där innan du skickar igen";
      case "held":
        return holdsUnexpectedly(r.reason) ? `väntar på dig, ${AUTO_HOLD_TEXT[r.reason]}` : null;
      default:
        return null;
    }
  };
  const told = results.map((r) => ({ r, text: text(r) })).filter((x) => x.text);
  if (!told.length) return null;
  const is = (...status) => told.some((x) => status.includes(x.r.status));
  return {
    title: is("failed", "unclear") ? "Extra beställning: något gick fel" : is("held") ? "Extra beställning väntar på dig" : is("dry") ? "Torrkörning: extra beställning skickades inte" : is("queued") ? "Extra beställning på väg" : "Extra beställning skickad",
    body: told.map(({ r, text: text2 }) => {
      const where = r.locations?.join(", ") || r.location;
      return `${r.vendor}${where ? ` (${where})` : ""}: ${text2}`;
    }).join("\n")
  };
}
function autoSendSummary(c, dryRun, vendors = []) {
  const macOff = c.macOff ?? [];
  const waiting = c.smsWaiting ?? 0;
  const unclear = c.unclear ?? [];
  const parts = [
    dryRun ? `${c.dry} skulle ha skickats` : `${c.sent} ${c.sent === 1 ? "skickad" : "skickade"}`,
    c.failed > 0 && `${c.failed} misslyckades`,
    unclear.length > 0 && `Oklart om ordern gick fram till ${unclear.join(", ")}, kolla där innan du skickar igen`,
    macOff.length > 0 && `Macen är av, SMS skickades inte till ${macOff.join(", ")}`,
    waiting > 0 && `${waiting} SMS väntar på Macen`,
    `${c.duplicates} ${c.duplicates === 1 ? "dubblett" : "dubbletter"} väntar`,
    `${c.missing} saknas`,
    c.manual > 0 && `${c.manual} för hand`
  ].filter(Boolean);
  return {
    title: dryRun ? "Torrkörning: inget skickades" : c.failed > 0 || unclear.length > 0 ? "Utskick klart, men något misslyckades" : macOff.length > 0 ? "Utskick klart, men Macen var av" : "Beställningarna är skickade",
    body: `${vendors.length ? `${vendors.join(", ")}: ` : ""}${parts.join(" · ")}`
  };
}
export {
  AHEAD_REMINDER_TEXTS,
  AHEAD_STEP,
  AUTO_HOLD_TEXT,
  DEFAULT_FLOW_SETTINGS,
  DEFAULT_REMINDER_TEXTS,
  EARLY_MIN_ORDER_DAYS,
  EXPECT_DEFAULTS,
  EXTRA_MINUTES_MAX,
  EXTRA_MINUTES_MIN,
  EXTRA_WAIT_MINUTES,
  HISTORY_SIZE,
  MONDAY_FIRST,
  NO_ORDER_BUTTON_VENDOR,
  REMINDER_FIELDS,
  REMINDER_TEMPLATE_MAX,
  REMINDER_TEXT_MAX,
  SMS_AFTER_MINUTES,
  SMS_FALLBACK_AVAILABLE,
  STEP_GRACE_MINUTES,
  TZ,
  WEEKDAY_SHORT,
  addDays,
  aggregateVendorLines,
  autoSendMessage,
  autoSendRoute,
  autoSendSummary,
  autoSendWindowStart,
  buildColumns,
  chefsErrorIsUnclear,
  chefsOrder,
  dayOverride,
  dueAheadStep,
  dueReminderStep,
  dueSendStep,
  dueSends,
  duplicateKey,
  effectiveVendor,
  expandDeviations,
  expectedVendors,
  extraOrderNotes,
  extraSendSummary,
  findByName,
  findDuplicates,
  findRepeats,
  flagOrders,
  flowSteps,
  formatCountdown,
  formatWeekdays,
  groupAutoSends,
  holdsUnexpectedly,
  inSendRun,
  isWeekend,
  joinSwedish,
  lastTimeFor,
  lateAutoSends,
  lateRuleText,
  locationOverrideText,
  matchRestaurant,
  missedReminders,
  normPhone,
  normalizeName,
  openDayBefore,
  orderEmail,
  orderedAhead,
  orderedEarly,
  ownSendTime,
  ownTimesText,
  pairStats,
  parseReminderParams,
  pickOrderer,
  planAheadNotices,
  planAutoSend,
  planDuplicateMerge,
  planDuplicateRemove,
  planExtraSends,
  planReminderNotices,
  readChefsResponse,
  remindedOnly,
  reminderDeadline,
  reminderPath,
  reminderRecipients,
  reminderSms,
  reminderTemplateProblem,
  reminderText,
  reminderTextFromSms,
  reminderTitle,
  resolveExpectations,
  resolveRestaurant,
  responsibleFor,
  sameName,
  sendStepKey,
  sendTimeFor,
  smsFallbackDue,
  sortColumns,
  stockholmClock,
  stockholmDay,
  stockholmInstant,
  timesFor,
  toE164,
  toMinutes,
  unremindedPairs,
  unremindedSummary,
  validateTimes,
  vendorSendPhase,
  waitingDeadline,
  waitingText,
  weekdayOf,
  weekdayStats,
  withDayOverrides
};
