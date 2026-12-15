import {
  AUTO_HOLD_TEXT, stockholmClock, stockholmDay, type AutoHoldReason, type AutoSendDecision, type ExtraSend, type SendChannel,
} from './orderFlow'

/** order_auto_sends-raden som tavlan läser (hooks/useOrderFlow.ts har hela typen) */
interface AutoSendRowLike {
  order_id: string
  vendor: string
  status: 'sending' | 'queued' | 'sent' | 'failed' | 'dry' | 'held'
  /** Saknas innan migration 047 (då alltid mail) */
  channel?: SendChannel
  reason: string | null
  contact_value: string | null
  error: string | null
  /** När raden skrevs, alltså när det skickades. Ett extra utskick går senare än leverantörens tid. */
  created_at?: string
}

/**
 * Vad det automatiska utskicket gör (eller gjorde) med en order. Byggs på tavlan, visas på kortet.
 * Leverantörer kan ha egna utskickstider, så en del av ordern kan vara skickad medan resten väntar.
 */
export interface CardAutoSend {
  dryRun: boolean
  /** Leverantörer som skickas senare i dag, med klockslag ("20:30") och väg */
  planned: { vendor: string; channel: SendChannel; time: string }[]
  /** Leverantörer som skickas för hand, med skäl */
  held: { vendor: string; reason: string }[]
  /** Dagens utskick är gjort för de här */
  results: { vendor: string; channel: SendChannel; status: 'sent' | 'failed' | 'dry' | 'sending' | 'queued'; error: string | null; to: string | null; time: string }[]
  /** Dagens utskick har redan gått. `next` = med i morgondagens, null = måste skickas för hand */
  late: { vendor: string; time: string; next: string | null }[]
  /** Skickat i dag enligt loggen (även för hand): leverantör → klockslag */
  sentAt: Record<string, string>
}

const holdText = (reason: string) => AUTO_HOLD_TEXT[reason as AutoHoldReason] ?? reason

/**
 * Planen för det som återstår i dag (`plan`), det som missade dagens utskick (`late`) och dagens
 * rader (`rows`), per order. `timeOf` = leverantörens utskickstid i dag. `extra` = ordrar som kom
 * efter utskicket och går för sig, på sin egen tid.
 */
export function cardAutoSendMap({ timeOf, dryRun, plan, extra = [], late = [], rows, log = [], today = '' }: {
  timeOf: (vendor: string) => string
  dryRun: boolean
  plan: AutoSendDecision[]
  extra?: ExtraSend[]
  late?: { orderId: string; vendor: string; next: string | null }[]
  rows: AutoSendRowLike[]
  /** Utskicksloggen (order_send_log) och dagens datum */
  log?: { vendor_name: string; order_ids: string[]; status: string; sent_at: string }[]
  today?: string
}): Map<string, CardAutoSend> {
  const map = new Map<string, CardAutoSend>()
  const get = (orderId: string) => {
    let c = map.get(orderId)
    if (!c) { c = { dryRun, planned: [], held: [], results: [], late: [], sentAt: {} }; map.set(orderId, c) }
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
        vendor: r.vendor, channel: r.channel ?? 'email', status: r.status, error: r.error, to: r.contact_value,
        time: r.created_at ? stockholmClock(r.created_at) : timeOf(r.vendor),
      })
    }
  }
  for (const d of [...plan.map(d => ({ ...d, time: timeOf(d.vendor) })), ...extra.map(d => ({ ...d, time: stockholmClock(d.at) }))]) {
    if (seen.has(`${d.orderId}|${d.vendor}`)) continue
    if (d.action === 'send') get(d.orderId).planned.push({ vendor: d.vendor, channel: d.channel ?? 'email', time: d.time })
    else get(d.orderId).held.push({ vendor: d.vendor, reason: holdText(d.reason ?? '') })
  }
  for (const l of late) {
    if (!seen.has(`${l.orderId}|${l.vendor}`)) get(l.orderId).late.push({ vendor: l.vendor, time: timeOf(l.vendor), next: l.next })
  }
  for (const e of log) {
    if (e.status !== 'sent' || stockholmDay(e.sent_at) !== today) continue
    for (const id of e.order_ids) get(id).sentAt[e.vendor_name] ??= stockholmClock(e.sent_at)
  }
  return map
}

/** "14:00" eller "14:00 och 20:30" */
export const joinTimes = (times: string[], separator = ' och '): string => [...new Set(times)].sort().join(separator)

/**
 * Något på ordern skickas av sig självt senare i dag. Då har kortet ingen Done-knapp: den hade
 * tyst stoppat utskicket. Varje leverantör har sin egen Klar i stället.
 */
export const sendsLater = (a: CardAutoSend): boolean => !a.dryRun && a.planned.length > 0

export interface VendorSendStatus {
  /** plan = går av sig själv, ok = skickad, hand = du gör det, bad = gick fel, muted = torrkörning */
  tone: 'plan' | 'ok' | 'hand' | 'bad' | 'muted'
  /** "SMS 13:30", "skickad 12:35", "för hand" */
  text: string
  /** Förklaring under rubriken, när etiketten inte räcker */
  note: string | null
  /** Väntar på dig: står först på kortet och visar sina knappar direkt */
  needsYou: boolean
  /** Klockslaget att sortera på */
  time: string
}

const PLAN_TEXT: Record<SendChannel, string> = { email: 'mail', sms: 'SMS', chefs: 'beställs' }
const WHAT: Record<SendChannel, string> = { email: 'Mailet', sms: 'SMS:et', chefs: 'Beställningen' }
/** Skäl som etiketten "för hand" redan säger, eller kortets rad "Redan skickat samma dag" */
const PLAIN_REASONS = new Set([AUTO_HOLD_TEXT.special, AUTO_HOLD_TEXT.sms, AUTO_HOLD_TEXT.repeat])

/** Vad som händer med en leverantör på ordern. Null = inget att säga om utskicket. */
export function vendorSendStatus(info: CardAutoSend, vendor: string): VendorSendStatus | null {
  const r = info.results.find(x => x.vendor === vendor)
  if (r) {
    const base = { time: r.time, note: null, needsYou: false }
    if (r.status === 'sent') return { ...base, tone: 'ok', text: `skickad ${r.time}` }
    if (r.status === 'queued') return { ...base, tone: 'plan', text: 'väntar på Macen' }
    if (r.status === 'dry') return { ...base, tone: 'muted', text: `torrkörning ${r.time}` }
    if (r.status === 'sending') {
      return { ...base, tone: 'bad', text: 'oklart', needsYou: true, note: `Oklart om ${WHAT[r.channel].toLowerCase().replace('sms', 'SMS')} gick iväg ${r.time}. Kolla med leverantören innan du skickar igen.` }
    }
    return { ...base, tone: 'bad', text: 'gick inte iväg', needsYou: true, note: `${WHAT[r.channel]} gick inte iväg ${r.time}${r.error ? ` (${r.error})` : ''}. Skicka för hand.` }
  }
  const p = info.planned.find(x => x.vendor === vendor)
  if (p) {
    return info.dryRun
      ? { tone: 'muted', text: `torrkörning ${p.time}`, note: null, needsYou: false, time: p.time }
      : { tone: 'plan', text: `${PLAN_TEXT[p.channel]} ${p.time}`, note: null, needsYou: false, time: p.time }
  }
  const l = info.late.find(x => x.vendor === vendor)
  if (l) {
    return l.next
      ? { tone: 'hand', text: `i morgon ${l.next}`, note: `Kom efter utskicket ${l.time}. Skickas i morgon om du inte skickar nu.`, needsYou: true, time: l.time }
      : { tone: 'hand', text: 'för hand', note: `Utskickstiden ${l.time} har passerat i dag.`, needsYou: true, time: l.time }
  }
  const h = info.held.find(x => x.vendor === vendor)
  if (h) {
    return { tone: 'hand', text: 'för hand', note: PLAIN_REASONS.has(h.reason) ? null : h.reason[0].toUpperCase() + h.reason.slice(1), needsYou: true, time: '' }
  }
  return null
}

/** Etiketten på en klar leverantör: "skickad 12:35" när vi vet klockslaget, annars "klar". */
export const doneText = (info: CardAutoSend | undefined, vendor: string): string => {
  const time = info?.results.find(r => r.vendor === vendor && r.status === 'sent')?.time ?? info?.sentAt[vendor]
  return time ? `skickad ${time}` : 'klar'
}
