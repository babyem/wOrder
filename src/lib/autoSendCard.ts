import { AUTO_HOLD_TEXT, type AutoHoldReason, type AutoSendDecision } from './orderFlow'

/** order_auto_sends-raden som tavlan läser (hooks/useOrderFlow.ts har hela typen) */
interface AutoSendRowLike {
  order_id: string
  vendor: string
  status: 'sending' | 'queued' | 'sent' | 'failed' | 'dry' | 'held'
  /** Saknas innan migration 047 (då alltid mail) */
  channel?: 'email' | 'sms'
  reason: string | null
  contact_value: string | null
  error: string | null
}

/**
 * Vad det automatiska utskicket gör (eller gjorde) med en order. Byggs på tavlan, visas på kortet.
 * Leverantörer kan ha egna utskickstider, så en del av ordern kan vara skickad medan resten väntar.
 */
export interface CardAutoSend {
  dryRun: boolean
  /** Leverantörer som skickas senare i dag, med klockslag ("20:30") och väg */
  planned: { vendor: string; channel: 'email' | 'sms'; time: string }[]
  /** Leverantörer som skickas för hand, med skäl */
  held: { vendor: string; reason: string }[]
  /** Dagens utskick är gjort för de här */
  results: { vendor: string; channel: 'email' | 'sms'; status: 'sent' | 'failed' | 'dry' | 'sending' | 'queued'; error: string | null; to: string | null; time: string }[]
  /** Dagens utskick har redan gått. `next` = med i morgondagens, null = måste skickas för hand */
  late: { vendor: string; time: string; next: string | null }[]
}

const holdText = (reason: string) => AUTO_HOLD_TEXT[reason as AutoHoldReason] ?? reason

/**
 * Planen för det som återstår i dag (`plan`), det som missade dagens utskick (`late`) och dagens
 * rader (`rows`), per order. `timeOf` = leverantörens utskickstid i dag.
 */
export function cardAutoSendMap({ timeOf, dryRun, plan, late = [], rows }: {
  timeOf: (vendor: string) => string
  dryRun: boolean
  plan: AutoSendDecision[]
  late?: { orderId: string; vendor: string; next: string | null }[]
  rows: AutoSendRowLike[]
}): Map<string, CardAutoSend> {
  const map = new Map<string, CardAutoSend>()
  const get = (orderId: string) => {
    let c = map.get(orderId)
    if (!c) { c = { dryRun, planned: [], held: [], results: [], late: [] }; map.set(orderId, c) }
    return c
  }
  const seen = new Set<string>()
  for (const r of rows) {
    seen.add(`${r.order_id}|${r.vendor}`)
    if (r.status === 'held') {
      // "done" = skickad för hand innan klockan hann: inget att visa
      if (r.reason && r.reason !== 'done') get(r.order_id).held.push({ vendor: r.vendor, reason: holdText(r.reason) })
    } else {
      get(r.order_id).results.push({
        vendor: r.vendor, channel: r.channel ?? 'email', status: r.status, error: r.error, to: r.contact_value, time: timeOf(r.vendor),
      })
    }
  }
  for (const d of plan) {
    if (seen.has(`${d.orderId}|${d.vendor}`)) continue
    if (d.action === 'send') get(d.orderId).planned.push({ vendor: d.vendor, channel: d.channel ?? 'email', time: timeOf(d.vendor) })
    else get(d.orderId).held.push({ vendor: d.vendor, reason: holdText(d.reason ?? '') })
  }
  for (const l of late) {
    if (!seen.has(`${l.orderId}|${l.vendor}`)) get(l.orderId).late.push({ vendor: l.vendor, time: timeOf(l.vendor), next: l.next })
  }
  return map
}

/** "14:00" eller "14:00 och 20:30" */
export const joinTimes = (times: string[], separator = ' och '): string => [...new Set(times)].sort().join(separator)

/** Kortet ersätter Done med "Skickas 20:30 · Skicka nu": utskick på riktigt och inget för hand. */
export const replacesDone = (a: CardAutoSend): boolean =>
  !a.dryRun && a.planned.length > 0 && a.held.length === 0 && a.late.length === 0
  && a.results.every(r => r.status === 'sent' || r.status === 'queued')
