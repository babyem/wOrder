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

/** Vad det automatiska utskicket gör (eller gjorde) med en order. Byggs på tavlan, visas på kortet. */
export interface CardAutoSend {
  /** Utskickstiden i dag, "20:30" */
  time: string
  dryRun: boolean
  /** Utskicket har körts i dag: raderna nedan är resultatet, inte planen */
  ran: boolean
  /** Före utskicket: leverantörer som kommer att skickas (mail eller SMS) */
  planned: string[]
  /** De av dem som får SMS från Macen */
  sms: string[]
  /** Leverantörer som skickas för hand, med skäl */
  held: { vendor: string; reason: string }[]
  /** Efter utskicket */
  results: { vendor: string; channel: 'email' | 'sms'; status: 'sent' | 'failed' | 'dry' | 'sending' | 'queued'; error: string | null; to: string | null }[]
}

const holdText = (reason: string) => AUTO_HOLD_TEXT[reason as AutoHoldReason] ?? reason

/** Planen (före utskicket) eller dagens rader (efter) per order. */
export function cardAutoSendMap({ time, dryRun, ran, plan, rows }: {
  time: string
  dryRun: boolean
  ran: boolean
  plan: AutoSendDecision[]
  rows: AutoSendRowLike[]
}): Map<string, CardAutoSend> {
  const map = new Map<string, CardAutoSend>()
  const get = (orderId: string) => {
    let c = map.get(orderId)
    if (!c) { c = { time, dryRun, ran, planned: [], sms: [], held: [], results: [] }; map.set(orderId, c) }
    return c
  }
  if (ran) {
    for (const r of rows) {
      if (r.status === 'held') {
        // "done" = skickad för hand innan klockan hann: inget att visa
        if (r.reason && r.reason !== 'done') get(r.order_id).held.push({ vendor: r.vendor, reason: holdText(r.reason) })
      } else {
        get(r.order_id).results.push({ vendor: r.vendor, channel: r.channel ?? 'email', status: r.status, error: r.error, to: r.contact_value })
      }
    }
  } else {
    for (const d of plan) {
      if (d.action === 'send') {
        get(d.orderId).planned.push(d.vendor)
        if (d.channel === 'sms') get(d.orderId).sms.push(d.vendor)
      } else get(d.orderId).held.push({ vendor: d.vendor, reason: holdText(d.reason ?? '') })
    }
  }
  return map
}

/** Kortet ersätter Done med "Skickas 20:30 · Skicka nu": utskick på riktigt och inget för hand. */
export const replacesDone = (a: CardAutoSend): boolean =>
  !a.ran && !a.dryRun && a.planned.length > 0 && a.held.length === 0

