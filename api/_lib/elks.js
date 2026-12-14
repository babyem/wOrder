// api/_lib/elks.js — SMS via 46elks (https://46elks.se/docs/send-sms).
// Miljövariabler: ELKS_API_USERNAME, ELKS_API_PASSWORD och ELKS_FROM (avsändare, högst 11
// tecken, t.ex. "wOrder", eller ett nummer i +46-format). Nycklarna finns bara i Vercel.

const ENDPOINT = "https://api.46elks.com/a1/sms";

export function smsConfigured() {
  return !!(process.env.ELKS_API_USERNAME && process.env.ELKS_API_PASSWORD);
}

// Skickar ett SMS. Kastar aldrig: ger { ok, id } eller { ok: false, error }.
export async function sendSms(to, message) {
  if (!smsConfigured()) return { ok: false, error: "46elks saknas (ELKS_API_USERNAME/ELKS_API_PASSWORD)" };
  const auth = Buffer.from(`${process.env.ELKS_API_USERNAME}:${process.env.ELKS_API_PASSWORD}`).toString("base64");
  const body = new URLSearchParams({ from: process.env.ELKS_FROM || "wOrder", to, message });
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, error: `46elks ${res.status}: ${text.slice(0, 200)}` };
    let json = null;
    try { json = JSON.parse(text); } catch { /* 46elks svarar med JSON; annars räcker status */ }
    if (json && json.status === "failed") return { ok: false, error: "46elks: failed" };
    return { ok: true, id: json?.id ?? null };
  } catch (err) {
    return { ok: false, error: `46elks: ${err instanceof Error ? err.message : String(err)}` };
  }
}
