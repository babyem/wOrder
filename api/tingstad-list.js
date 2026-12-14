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
 * Reply: { ok, account, listId, listName, url, cartUrl, checkoutUrl, added, failed,
 *          address: { id, label, detail } | null, addresses: [...] }
 *        `addresses` is filled when the store's address could not be worked out, so the
 *        user can pick one (sent back as address_id).
 *
 * Env: TINGSTAD_ACCOUNTS — JSON keyed by location name or id, optional "default":
 *   { "Woso Emporia": { "username": "...", "password": "...", "address": "woso sushi" }, "default": { ... } }
 *   "address" (words found in the delivery address) or "addressId" are optional; without
 *   them the store's name is matched against the account's delivery addresses.
 */

import { requireAuth } from "./_lib/apiAuth.js";
import { chooseDeliveryAddress, createPurchaseList, createSession, pickAccount } from "./_lib/tingstad.js";

const MAX_ITEMS = 150;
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
  const products = Array.isArray(body.products) ? body.products : [];
  if (!addressOnly) {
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

    const pickAddress = () =>
      chooseDeliveryAddress(session, {
        addressId: body.address_id || account.addressId,
        hint: account.address,
        locationName,
      });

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
