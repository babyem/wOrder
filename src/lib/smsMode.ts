// Hur SMS-knappen skickar på den här enheten (localStorage, valt i Settings):
// - 'messages': öppnar Meddelanden och frågar "Skickat?" (fungerar överallt)
// - 'shortcut': kör genvägen "wOrder SMS" (iPhone/Mac, se smsShortcut.ts)
// - 'mac':      anropar Mac-hjälparen på 127.0.0.1 som skickar via AppleScript,
//               helt i bakgrunden (scripts/mac-sms-helper)

export type SmsMode = 'messages' | 'shortcut' | 'mac'

const STORAGE_KEY = 'sms-mode'
/** Före 'sms-mode' fanns bara på/av för genvägen */
const LEGACY_SHORTCUT_KEY = 'sms-shortcut'

export function getSmsMode(): SmsMode {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === 'shortcut' || v === 'mac') return v
    if (v === null && localStorage.getItem(LEGACY_SHORTCUT_KEY) === '1') return 'shortcut'
  } catch { /* ignore */ }
  return 'messages'
}

export function setSmsMode(mode: SmsMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode)
    localStorage.removeItem(LEGACY_SHORTCUT_KEY)
  } catch { /* ignore */ }
}

const MAC_HELPER_URL = 'http://127.0.0.1:47821'

// Chrome (Local Network Access) vill veta att anropet går till den egna datorn
const LOOPBACK = { targetAddressSpace: 'loopback' } as RequestInit

/** true om Mac-hjälparen svarar på den här datorn */
export async function macHelperHealth(): Promise<boolean> {
  return (await macHelperInfo()) !== null
}

export interface MacHelperInfo {
  version: number
  /** Kopplad till automatiskt utskick (hämtar SMS-kön). Bara version 3 och senare kan det. */
  paired: boolean
}

/** Mac-hjälparen på den här datorn, eller null om den inte svarar */
export async function macHelperInfo(): Promise<MacHelperInfo | null> {
  try {
    const res = await fetch(`${MAC_HELPER_URL}/health`, { ...LOOPBACK, signal: AbortSignal.timeout(2000) })
    if (!res.ok) return null
    const data = await res.json().catch(() => null) as { version?: number; paired?: boolean } | null
    return { version: Number(data?.version ?? 1), paired: !!data?.paired }
  } catch {
    return null
  }
}

/**
 * Kopplar Mac-hjälparen till automatiskt utskick: hjälparen skapar en egen nyckel, sparar den på
 * Macen och ger bara tillbaka nyckelns sha256, som sedan sparas i databasen (mac_helper_pair).
 * Supabase-adressen och anon-nyckeln är samma publika värden som sidan själv använder.
 */
export async function macHelperPair(url: string, anonKey: string): Promise<string> {
  let res: Response
  try {
    res = await fetch(`${MAC_HELPER_URL}/pair`, {
      ...LOOPBACK,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, anonKey }),
      signal: AbortSignal.timeout(5000),
    })
  } catch {
    throw new Error('Mac-hjälparen svarar inte — körs den på den här datorn?')
  }
  const data = await res.json().catch(() => null) as { tokenHash?: string; error?: string } | null
  if (res.status === 404) throw new Error('Mac-hjälparen är för gammal. Installera om den (scripts/mac-sms-helper/install.sh).')
  if (!res.ok || !data?.tokenHash) throw new Error(data?.error ?? `Mac-hjälparen svarade ${res.status}`)
  return data.tokenHash
}

/**
 * Skickar via Mac-hjälparen och returnerar tjänsten den valde ("iMessage" om det
 * finns en iMessage-tråd med numret, annars "SMS"). Kastar med ett läsbart fel.
 */
export async function macHelperSend(phone: string, body: string): Promise<string> {
  let res: Response
  try {
    res = await fetch(`${MAC_HELPER_URL}/send`, {
      ...LOOPBACK,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, body }),
      signal: AbortSignal.timeout(40_000),
    })
  } catch {
    throw new Error('Mac-hjälparen svarar inte — körs den på den här datorn?')
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null) as { error?: string } | null
    throw new Error(data?.error ?? `Mac-hjälparen svarade ${res.status}`)
  }
  const data = await res.json().catch(() => null) as { service?: string } | null
  return data?.service || 'SMS'
}
