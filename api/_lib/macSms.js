// api/_lib/macSms.js — SMS-kön till Macen (mac_sms_jobs, migration 047 och 050).
//
// Servern når inte Macen. Den lägger SMS:et i kön, och Mac-hjälparen (scripts/mac-sms-helper)
// hämtar det inom tio sekunder, skickar via Meddelanden och rapporterar (mac_sms_report).
// Används av utskicket till leverantörer (orderAutoSend.js) och av påminnelserna till personalen
// (orderFlowServer.js).

import { sbSelect } from "./supabaseAdmin.js";

/** Macen räknas som på om hjälparen har hämtat från kön inom så här många sekunder (den hämtar var 10:e) */
export const MAC_ONLINE_SECONDS = 120;
const MAC_POLL_MS = 3_000;

export const idIn = ids => `id=in.(${ids.join(",")})`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Är Macen kopplad och har den hämtat från kön nyligen? */
export async function macHelperOnline(now = Date.now()) {
  const [m] = await sbSelect("mac_helper", "select=token_hash,last_seen&id=eq.1").catch(() => []);
  if (!m?.token_hash || !m.last_seen) return false;
  return now - new Date(m.last_seen).getTime() < MAC_ONLINE_SECONDS * 1000;
}

/** Väntar tills Macen har skickat (eller misslyckats med) jobben, högst `waitMs`. */
export async function waitForMac(jobIds, waitMs) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const jobs = await sbSelect("mac_sms_jobs", `select=id,vendor,status,error,service&${idIn(jobIds)}`);
    const open = jobs.filter(j => j.status === "queued" || j.status === "sending");
    if (!open.length || Date.now() + MAC_POLL_MS > deadline) return jobs;
    await sleep(MAC_POLL_MS);
  }
}
