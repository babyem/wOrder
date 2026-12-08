// api/fortnox-sync.js — morning Qopla → Fortnox auto-booking (Vercel serverless).
//
// Triggered by Vercel Cron (two morning UTC entries; see vercel.json). There is NO
// exact-hour gate: each run books a catch-up window (yesterday back through
// CATCHUP_DAYS days) and the fortnox_postings idempotency guard skips days already
// booked. So re-runs are safe and a night the cron misses is filled by the next run —
// no longer a single point of failure on one precisely-timed nightly invocation.
// Also callable manually from the admin UI ("Kör nu" / "Kör Qopla") with the user JWT.
//
// For every enabled fortnox_shop_map row it fetches the window's SIE verifications from
// Qopla, turns them into Fortnox vouchers (series "F") and posts them, recording the
// result in fortnox_postings (which also guards against double-posting).
//
// Env: FORTNOX_CLIENT_ID, FORTNOX_CLIENT_SECRET, CRON_SECRET, SUPABASE_URL,
//      SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY, QOPLA_EMAIL, QOPLA_PASSWORD.

import { getSession, dayRangeISO, fetchSiePayload } from "./_lib/qopla.js";
import { sbSelect, sbInsert, sbUpdate, getUserFromJwt } from "./_lib/supabaseAdmin.js";
import { buildVouchersFromSie, getCompanyAccessToken, createVoucherOnce, getVoucher, zNumberOf } from "./_lib/fortnox.js";

// How many fully-closed days back the default (cron) run re-checks each time. The
// idempotency guard skips days already booked, so this just lets a missed night be
// caught up by a later run without manual backfill.
const CATCHUP_DAYS = 4;

// Split a stored voucher token like "F327" into { series: "F", number: "327" }.
function parseVoucher(token) {
  const m = /^([A-Za-zÅÄÖåäö]+)\s*(\d+)$/.exec(String(token).trim());
  return m ? { series: m[1], number: m[2] } : null;
}

function getBearer(req) {
  const h = req.headers.authorization || req.headers.Authorization || "";
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1] : null;
}

// YYYY-MM-DD for "today" (or N days ago) in Europe/Stockholm.
function stockholmDateStr(daysAgo = 0) {
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  if (!daysAgo) return today;
  const [y, m, d] = today.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1, d - daysAgo));
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(base);
}

function addDay(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(Date.UTC(y, m - 1, d + 1)));
}

// Inclusive list of YYYY-MM-DD from `from` to `to` (capped at 366 days).
function dateList(from, to) {
  const out = [];
  let cur = from;
  while (cur <= to && out.length < 366) { out.push(cur); cur = addDay(cur); }
  return out;
}

async function authorize(req) {
  const bearer = getBearer(req);
  if (!bearer) return false;
  if (process.env.CRON_SECRET && bearer === process.env.CRON_SECRET) return true;
  const user = await getUserFromJwt(bearer);
  return !!user;
}

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();

  if (!(await authorize(req))) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  // Reconcile: re-check posted vouchers against Fortnox; flag ones deleted there.
  if (req.query.action === "reconcile") {
    return await reconcile(res);
  }

  // Date selection (no time-of-day gate — runs are idempotent):
  //   ?from=&to=     explicit range (manual backfill / "Kör Qopla"); may include today
  //   ?day=today     book today only (partial day — explicit opt-in)
  //   ?day=yesterday book yesterday only
  //   (default)      catch-up window: yesterday back through CATCHUP_DAYS days ago,
  //                  so a missed cron night is filled by the next morning's run.
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  const from = req.query.from && ymd.test(req.query.from) ? req.query.from : null;
  const to = req.query.to && ymd.test(req.query.to) ? req.query.to : from;
  let dates;
  if (from) {
    dates = to >= from ? dateList(from, to) : [from];
  } else if (req.query.day === "today") {
    dates = [stockholmDateStr(0)];
  } else if (req.query.day === "yesterday") {
    dates = [stockholmDateStr(1)];
  } else {
    dates = dateList(stockholmDateStr(CATCHUP_DAYS), stockholmDateStr(1));
  }

  try {
    // Load config + secrets (service role; tokens table is anon-denied).
    const [maps, companies, tokens, postedRows] = await Promise.all([
      sbSelect("fortnox_shop_map", "select=*&enabled=eq.true"),
      sbSelect("fortnox_companies", "select=id,name"),
      sbSelect("fortnox_tokens", "select=*"),
      sbSelect("fortnox_postings", `select=qopla_shop_id,business_date,status&business_date=gte.${dates[0]}&business_date=lte.${dates[dates.length - 1]}`),
    ]);

    const companyName = new Map((companies || []).map(c => [c.id, c.name]));
    const tokenByCompany = new Map((tokens || []).map(t => [t.company_id, t]));
    // Days already handled — booked ("ok") OR intentionally removed in Fortnox ("deleted").
    // Skip both so the wider catch-up window never double-books or resurrects a deleted voucher.
    const bookedSet = new Set((postedRows || [])
      .filter(p => p.status === "ok" || p.status === "deleted")
      .map(p => `${p.qopla_shop_id}|${p.business_date}`));

    // Optional shop filter (?shops=id1,id2) — run only selected restaurants.
    const shopFilter = req.query.shops
      ? new Set(String(req.query.shops).split(",").map(s => s.trim()).filter(Boolean))
      : null;

    // Qopla shops only — dinkassa (browser-bound login) and ancon (Woso Emporia) are
    // booked by the GitHub Action, so exclude both; their shopIds aren't valid in Qopla.
    const targets = (maps || []).filter(m =>
      m.company_id && m.source !== "dinkassa" && m.source !== "ancon" && (!shopFilter || shopFilter.has(m.qopla_shop_id)));
    if (!targets.length) {
      return res.status(200).json({ ranAt: new Date().toISOString(), dates, results: [], note: "Inga matchande Qopla-mappningar" });
    }

    const rangeStart = dayRangeISO(dates[0]).startDate;
    const rangeEnd = dayRangeISO(dates[dates.length - 1]).endDate;
    const results = [];

    // Phase 1: fetch every shop's range concurrently (one Qopla call each).
    const qToken = (await getSession()).token;
    const fetched = await Promise.all(targets.map(async (m) => {
      const shopId = m.qopla_shop_id;
      const shopName = m.qopla_shop_name || shopId;
      const tokenRow = tokenByCompany.get(m.company_id);
      if (!tokenRow) return { shopId, shopName, error: `Ingen Fortnox-token för bolaget "${companyName.get(m.company_id) || m.company_id}"` };
      try {
        const payload = await fetchSiePayload({ token: qToken, shopId, startDate: rangeStart, endDate: rangeEnd });
        const built = buildVouchersFromSie(payload, { shopName, costCenterOverride: m.cost_center || null });
        return { shopId, shopName, companyId: m.company_id, tokenRow, vouchers: built.vouchers, dropped: built.skipped || [] };
      } catch (err) {
        return { shopId, shopName, error: err.message };
      }
    }));

    // Phase 1b: record un-bookable days + collect pending bookings (cheap, sequential).
    const pending = []; // { shopId, shopName, companyId, tokenRow, date, vouchers }
    for (const f of fetched) {
      if (f.error) { results.push({ shop: f.shopName, shopId: f.shopId, status: "error", message: f.error }); continue; }
      for (const s of f.dropped) {
        if (bookedSet.has(`${f.shopId}|${s.date}`)) continue;
        await record(f.shopId, s.date, f.companyId, null, "error", s.reason);
        results.push({ shop: f.shopName, shopId: f.shopId, date: s.date, status: "error", message: s.reason });
      }
      const byDate = new Map();
      for (const v of f.vouchers) {
        const arr = byDate.get(v.TransactionDate) || [];
        arr.push(v);
        byDate.set(v.TransactionDate, arr);
      }
      if (!byDate.size) {
        if (!f.dropped.length) results.push({ shop: f.shopName, shopId: f.shopId, status: "skipped", message: "Inga verifikationer i perioden" });
        continue;
      }
      for (const [date, vouchers] of byDate) {
        if (bookedSet.has(`${f.shopId}|${date}`)) { results.push({ shop: f.shopName, shopId: f.shopId, date, status: "skipped", message: "redan bokfört" }); continue; }
        pending.push({ shopId: f.shopId, shopName: f.shopName, companyId: f.companyId, tokenRow: f.tokenRow, date, vouchers });
      }
    }

    // Phase 2: book per company sequentially (so each F-series stays date-ordered),
    // but run different companies concurrently for speed.
    const byCompany = new Map();
    for (const p of pending) { const a = byCompany.get(p.companyId) || []; a.push(p); byCompany.set(p.companyId, a); }
    await Promise.all([...byCompany.values()].map(async (list) => {
      list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.shopName.localeCompare(b.shopName)));
      let accessToken = null;
      const claimed = new Set();
      for (const p of list) {
        const base = { shop: p.shopName, shopId: p.shopId, date: p.date };
        try {
          if (!accessToken) accessToken = await getCompanyAccessToken(p.tokenRow);
          const voucherNumbers = [];
          let existed = 0;
          for (const v of p.vouchers) {
            const r = await createVoucherOnce(accessToken, v, claimed);
            voucherNumbers.push(r.number);
            if (r.existed) existed++;
          }
          const message = existed ? "Fanns redan i Fortnox" : "OK";
          const zNumbers = p.vouchers.map(v => zNumberOf(v.Description)).filter(Boolean).join(", ");
          await record(p.shopId, p.date, p.companyId, zNumbers, "ok", message, voucherNumbers);
          results.push({ ...base, status: "ok", voucherNumbers, message });
        } catch (err) {
          await record(p.shopId, p.date, p.companyId, null, "error", err.message);
          results.push({ ...base, status: "error", message: err.message });
        }
      }
    }));

    return res.status(200).json({ ranAt: new Date().toISOString(), dates, results });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

// Upsert one posting row (idempotency key: qopla_shop_id + business_date).
async function record(shopId, businessDate, companyId, referenceReportId, status, message, voucherNumbers) {
  try {
    await sbInsert("fortnox_postings", {
      qopla_shop_id: shopId,
      business_date: businessDate,
      reference_report_id: referenceReportId || null,
      company_id: companyId || null,
      voucher_series: "F",
      voucher_number: voucherNumbers && voucherNumbers.length ? voucherNumbers.join(", ") : null,
      status,
      message: message ? String(message).slice(0, 500) : null,
      created_at: new Date().toISOString(),
    }, { onConflict: "qopla_shop_id,business_date" });
  } catch {
    // Logging must never break the run.
  }
}

// Re-check the most recent successfully-posted vouchers against Fortnox. Any voucher
// that no longer exists there (deleted in the Fortnox UI) is marked 'deleted' so the
// admin list reflects reality. Capped to the latest 100 to stay under rate limits.
async function reconcile(res) {
  const rows = await sbSelect(
    "fortnox_postings",
    "select=*&status=eq.ok&voucher_number=not.is.null&order=created_at.desc&limit=100",
  );
  const tokens = await sbSelect("fortnox_tokens", "select=*");
  const tokenByCompany = new Map((tokens || []).map(t => [t.company_id, t]));

  // Older bookings without a stored Z-report number get it filled in from Fortnox.
  const unnumbered = await sbSelect(
    "fortnox_postings",
    "select=*&status=eq.ok&voucher_number=not.is.null&reference_report_id=is.null&order=business_date.desc&limit=60",
  );
  const seen = new Set((rows || []).map(r => r.id));
  const all = [...(rows || []), ...(unnumbered || []).filter(r => !seen.has(r.id))];
  const deadline = Date.now() + 50_000; // stay under Vercel's 60 s

  const changed = [];
  for (const p of all) {
    if (Date.now() > deadline) break;
    const tokenRow = tokenByCompany.get(p.company_id);
    if (!tokenRow) continue;
    try {
      const accessToken = await getCompanyAccessToken(tokenRow);
      const missing = [];
      const zNumbers = [];
      for (const tok of String(p.voucher_number).split(",").map(s => s.trim()).filter(Boolean)) {
        const pv = parseVoucher(tok);
        if (!pv) continue;
        const r = await getVoucher(accessToken, pv.series, pv.number, p.business_date);
        if (!r.found) missing.push(tok);
        else if (zNumberOf(r.voucher?.Description)) zNumbers.push(zNumberOf(r.voucher.Description));
      }
      if (!missing.length && !p.reference_report_id && zNumbers.length) {
        await sbUpdate("fortnox_postings", `id=eq.${p.id}`, { reference_report_id: zNumbers.join(", ") });
      }
      if (missing.length) {
        await sbUpdate("fortnox_postings", `id=eq.${p.id}`, {
          status: "deleted",
          message: `Borttagen i Fortnox: ${missing.join(", ")}`,
        });
        changed.push({ shop: p.qopla_shop_id, voucher: p.voucher_number, businessDate: p.business_date });
      }
    } catch {
      // Transient error (auth/network/rate limit) — leave the row unchanged.
    }
  }
  return res.status(200).json({ reconciledAt: new Date().toISOString(), changed });
}
