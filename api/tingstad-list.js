/**
 * POST /api/tingstad-list — creates a purchase list on the store's Tingstad account
 * from a wOrder order. Runs entirely server-side (no userscript, no open tab).
 *
 * Body:  { location_id, location_name, products: [{ name, quantity, tingstad_id, tingstad_alt_id }] }
 * Reply: { ok, account, listId, listName, url, added: [...], failed: [...] }
 *
 * The user then opens `url` on tingstad.com, buys the whole list and checks out
 * (choosing delivery address there). Nothing is ordered from here.
 *
 * Env: TINGSTAD_ACCOUNTS — JSON keyed by location name or id, optional "default":
 *   { "Woso Emporia": { "username": "...", "password": "..." }, "default": { ... } }
 */

import { requireAuth } from "./_lib/apiAuth.js";
import { createPurchaseList, createSession, pickAccount } from "./_lib/tingstad.js";

const MAX_ITEMS = 150;

function stockholmStamp() {
  // "2026-12-14 09:41"
  return new Date().toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" }).slice(0, 16);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!(await requireAuth(req, res))) return;

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const products = Array.isArray(body.products) ? body.products : [];
  if (products.length === 0) return res.status(400).json({ error: "Inga Tingstad-artiklar i ordern" });
  if (products.length > MAX_ITEMS) return res.status(400).json({ error: `För många artiklar (max ${MAX_ITEMS})` });

  const locationName = String(body.location_name || "").trim();

  try {
    const account = pickAccount(process.env.TINGSTAD_ACCOUNTS, {
      locationId: body.location_id,
      locationName,
    });
    const session = createSession();
    await session.login(account);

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
    // The username (never the password) tells the user which Tingstad login owns the list.
    return res.status(200).json({ ok: true, account: account.username, ...result });
  } catch (err) {
    console.error("[tingstad-list]", err);
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}
