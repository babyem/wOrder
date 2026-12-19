import type { ReminderLogEntry } from '../hooks/useOrderFlow'

// Påminnelser i Logg: raderna i order_reminders slås ihop per notis (samma token), så att en
// påminnelse om Kho och Tingstad till samma person blir en rad.

export interface ReminderNotice {
  token: string
  sent_at: string
  step: ReminderLogEntry['step']
  location_id: string
  vendors: string[]
  recipient: string
  role: ReminderLogEntry['role']
  channel: ReminderLogEntry['channel']
  status: ReminderLogEntry['status']
  error: string | null
  opened_at: string | null
  sms_at: string | null
  sms_status: ReminderLogEntry['sms_status']
  sms_error: string | null
}

export function groupReminders(rows: ReminderLogEntry[]): ReminderNotice[] {
  const byToken = new Map<string, ReminderNotice>()
  for (const r of rows) {
    const n = byToken.get(r.token)
    if (n) {
      if (!n.vendors.includes(r.vendor)) n.vendors.push(r.vendor)
      continue
    }
    byToken.set(r.token, {
      token: r.token,
      sent_at: r.sent_at,
      step: r.step,
      location_id: r.location_id,
      vendors: [r.vendor],
      recipient: r.recipient_name,
      role: r.role,
      channel: r.channel,
      status: r.status,
      error: r.error,
      opened_at: r.opened_at,
      sms_at: r.sms_at,
      sms_status: r.sms_status,
      sms_error: r.sms_error,
    })
  }
  for (const n of byToken.values()) n.vendors.sort((a, b) => a.localeCompare(b, 'sv'))
  return [...byToken.values()].sort((a, b) => b.sent_at.localeCompare(a.sent_at))
}

export const STEP_TEXT: Record<ReminderNotice['step'], string> = {
  remind: 'Påminnelse',
  check: 'Kontroll',
  manual: 'Påminn nu',
  ahead: 'Dagen före',
}

export const ROLE_TEXT: Record<ReminderNotice['role'], string> = {
  orderer: 'beställer i dag',
  responsible: 'ansvarig',
  reserve: 'reserv',
}

/**
 * Kort status: "Push · öppnad", "SMS", "Macen var av" … "Öppnad" sägs bara om push: länken i ett
 * SMS kan hämtas av Meddelanden för förhandsvisningen utan att någon har tryckt på den.
 */
export function reminderStatusText(n: ReminderNotice): string {
  if (n.status === 'no_contact') {
    if (n.sms_status === 'no_phone') return 'Nummer och notiser saknas'
    return n.sms_status === 'skipped' && n.sms_error ? 'Skickades inte, Macen var av' : 'Ingen push'
  }
  if (n.status === 'failed') return 'Misslyckades'
  if (n.status === 'queued') return 'SMS · väntar på Macen'
  if (n.channel === 'sms') return 'SMS'
  if (n.opened_at) return 'Push · öppnad'
  if (n.sms_status === 'sent') return 'Push + SMS'
  return 'Push'
}
