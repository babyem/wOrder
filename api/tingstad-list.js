/**
 * POST /api/tingstad-list — prepares a Tingstad order from a wOrder order, server-side
 * (no userscript, no open tab):
 *   1. logs in on the store's Tingstad account,
 *   2. creates a purchase list with the order's articles,
 *   3. makes the store's delivery address the account's default, so the checkout
 *      preselects it.
 * The user then opens `cartUrl` (the list with shopAll=true — Tingstad's own page puts
 * the whole list in their cart) and completes the checkout. Nothing is ordered from here.
 *
 * Body:  { location_id, location_name, address_id?, products: [{ name, quantity, tingstad_id, tingstad_alt_id }] }
 *        { action: "address", location_id, location_name, address_id } — only set the delivery address
 *        { action: "preview", ...products } — builds the order in a server session and asks
 *            Tingstad to validate it; places nothing. Reply: { added, failed, address, addresses,
 *            summary: { lines, total }, problems }
 *        { action: "order", ...products, expected_total, expected_count } — builds the same order
 *            again and places it ON INVOICE, but only if it still matches what the user
 *            confirmed. Reply: { placed: true|false|null, orderNumber }
 *            (placed null = outcome unknown, check at Tingstad before trying again)
 *        { action: "preview" | "order", payment: "card", ... } — same, but with card as payment:
 *            "order" stops at Tingstad's payment provider and returns
 *            payment: { url } | { form: { action, fields } } | null for the user to open,
 *            plus knownOrders and since for the check below.
 *        { action: "check", location_id, location_name, known_orders, since } — has the card
 *            order been paid? A paid order shows up in Tingstad's order list.
 *            Reply: { paid, orderNumber }
 * Reply: { ok, account, listId, listName, url, cartUrl, checkoutUrl, added, failed,
 *          address: { id, label, detail } | null, addresses: [...] }
 *        `addresses` is filled when the store's address could not be worked out, so the
 *        user can pick one (sent back as address_id).
 *
 * Env: TINGSTAD_ACCOUNTS — JSON keyed by location name or id, optional "default":
 *   { "Woso Emporia": { "username": "...", "password": "...", "address": "woso sushi" }, "default": { ... } }
 *   "address" (words found in the delivery address) or "addressId" are optional; without
 *   them the store's name is matched against the account's delivery addresses.
 *   "email" overrides the order-confirmation address for that store.
 *      TINGSTAD_ORDER_EMAIL — optional, order-confirmation address for all stores.
 */

import { requireAuth } from "./_lib/apiAuth.js";
import {
  chooseDeliveryAddress,
  createPurchaseList,
  createSession,
  findNewOrders,
  pickAccount,
  placeOrder,
  prepareOrder,
  startCardPayment,
} from "./_lib/tingstad.js";

const MAX_ITEMS = 150;
// Tingstad requires an e-mail for the order confirmation. One shared inbox for all
// stores; a store can override it with "email" in TINGSTAD_ACCOUNTS.
const ORDER_EMAIL = process.env.TINGSTAD_ORDER_EMAIL || "woso.underlag@gmail.com";
const CHECKOUT_URL = "https://www.tingstad.com/se-sv/kassa";

function stockholmStamp() {
  // "2026-12-14 09:41:07" — seconds keep two lists made in the same minute apart
  return new Date().toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" }).slice(0, 19);
}

// What the order card needs to show or offer about the delivery address.
function addressReply(choice) {
  const strip = (a) => ({ id: a.id, label: a.label, detail: a.detail });
  return {
    address: choice.address ? strip(choice.address) : null,
    addresses: choice.address ? [] : choice.addresses.map(strip),
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!(await requireAuth(req, res))) return;

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const addressOnly = body.action === "address";
  const checkOnly = body.action === "check";
  const products = Array.isArray(body.products) ? body.products : [];
  if (!addressOnly && !checkOnly) {
    if (products.length === 0) return res.status(400).json({ error: "Inga Tingstad-artiklar i ordern" });
    if (products.length > MAX_ITEMS) return res.status(400).json({ error: `För många artiklar (max ${MAX_ITEMS})` });
  }

  const locationName = String(body.location_name || "").trim();

  try {
    const account = pickAccount(process.env.TINGSTAD_ACCOUNTS, {
      locationId: body.location_id,
      locationName,
    });
    const session = createSession();
    await session.login(account);

    if (checkOnly) {
      // Has the card order been paid? Without the list from before there is nothing to
      // compare with, and an older order must never pass for this one.
      const known = Array.isArray(body.known_orders) ? body.known_orders.slice(0, 500) : null;
      if (!known) return res.status(400).json({ error: "Saknar orderlistan från före beställningen" });
      const fresh = await findNewOrders(session, { known, since: String(body.since || "").slice(0, 10) });
      if (!fresh) return res.status(502).json({ error: "Kunde inte läsa orderlistan hos Tingstad" });
      return res.status(200).json({ ok: true, paid: fresh.length > 0, orderNumber: fresh[0]?.nr ?? null });
    }

    const pickAddress = () =>
      chooseDeliveryAddress(session, {
        addressId: body.address_id || account.addressId,
        hint: account.address,
        locationName,
      });

    if (body.action === "preview" || body.action === "order") {
      const prepared = await prepareOrder(session, {
        items: products,
        addressId: body.address_id || account.addressId,
        hint: account.address,
        locationName,
        email: account.email || ORDER_EMAIL,
        reference: locationName,
        payment: body.payment === "card" ? "CreditCard" : "Invoice",
      });
      const strip = (a) => (a ? { id: a.id, label: a.label, detail: a.detail } : null);
      const preview = {
        account: account.username,
        added: prepared.added,
        failed: prepared.failed,
        address: strip(prepared.address),
        addresses: prepared.addresses.map(strip),
        summary: prepared.summary,
        problems: prepared.problems,
      };
      const warned = prepared.added.filter((item) => item.warning);
      if (warned.length > 0) console.log("[tingstad-list] warnings", JSON.stringify(warned.map((item) => ({ artnr: item.artnr, warning: item.warning }))));
      if (body.action === "preview") return res.status(200).json({ ok: true, ...preview });

      // Place only what the user saw and confirmed.
      if (prepared.problems.length > 0) {
        return res.status(409).json({ error: prepared.problems.join(" · "), ...preview });
      }
      const expectedTotal = Number(body.expected_total);
      if (!Number.isFinite(expectedTotal) || Math.abs(expectedTotal - prepared.summary.total) > 0.005) {
        return res.status(409).json({ error: "Summan hos Tingstad har ändrats — granska ordern igen", ...preview });
      }
      if (Number(body.expected_count) !== prepared.added.length) {
        return res.status(409).json({ error: "Varorna hos Tingstad har ändrats — granska ordern igen", ...preview });
      }
      if (body.payment === "card") {
        // Card: Tingstad hands over to its payment provider. We pass that page on to the
        // user, who pays in their own browser — no card data ever passes through here.
        const before = await session.getOrders();
        const card = await startCardPayment(session, prepared);
        console.log("[tingstad-list] card", JSON.stringify({ location: locationName, found: !!card.payment, kind: card.payment?.url ? "url" : card.payment?.form ? "form" : null, host: card.payment ? new URL(card.payment.url ?? card.payment.form.action).host : null, shape: card.shape }));
        if (card.errors.length > 0) {
          return res.status(502).json({ error: `Tingstad tog inte emot ordern: ${card.errors.join(" · ")}`, ...preview });
        }
        return res.status(200).json({
          ok: true,
          ...preview,
          payment: card.payment,
          // For the "check" action: a paid order is one that is not in this list
          knownOrders: before ? before.map((o) => o.nr) : null,
          since: stockholmStamp().slice(0, 10),
        });
      }
      const outcome = await placeOrder(session, prepared);
      console.log("[tingstad-list] order", JSON.stringify({ location: locationName, placed: outcome.placed, orderNumber: outcome.orderNumber, trail: outcome.trail }));
      if (outcome.placed === false) {
        return res.status(502).json({ error: `Tingstad tog inte emot ordern: ${outcome.errors.join(" · ")}`, ...preview });
      }
      return res.status(200).json({ ok: true, ...preview, placed: outcome.placed, orderNumber: outcome.orderNumber });
    }

    if (addressOnly) {
      const choice = await pickAddress();
      if (!choice.address) {
        return res.status(502).json({ error: "Leveransadressen kunde inte ändras hos Tingstad", ...addressReply(choice) });
      }
      return res.status(200).json({ ok: true, account: account.username, ...addressReply(choice) });
    }

    const listName = `wOrder ${locationName} ${stockholmStamp()}`.replace(/\s+/g, " ").trim();
    const result = await createPurchaseList(session, listName, products);
    const details = result.failed.filter((f) => f.detail).map((f) => `${f.artnr}: ${f.detail}`);
    if (details.length) console.warn("[tingstad-list] failed items:", details.join(" | "));
    if (result.listId == null) {
      const why = result.failed.find((f) => f.detail)?.detail;
      return res.status(502).json({
        error: `Ingen artikel kunde läggas i en Tingstad-lista${why ? ` (${why})` : ""}`,
        failed: result.failed,
      });
    }

    // The list is what matters; a failed address step must not lose it.
    let choice = { address: null, addresses: [] };
    try {
      choice = await pickAddress();
    } catch (err) {
      console.warn("[tingstad-list] delivery address:", err);
    }

    // The username (never the password) tells the user which Tingstad login owns the list.
    return res.status(200).json({
      ok: true,
      account: account.username,
      ...result,
      cartUrl: `${result.url}&shopAll=true`,
      checkoutUrl: CHECKOUT_URL,
      ...addressReply(choice),
    });
  } catch (err) {
    console.error("[tingstad-list]", err);
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}
