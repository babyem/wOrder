// Extra beställningar: samma butik beställer en gång till från en leverantör samma dag, ofta för
// att något glömdes. Dubblettvarningen (findDuplicates) ser bara ordrar som är öppna samtidigt.
// Här jämförs med det som redan är skickat.
//
// Används av kortet på tavlan, av det extra utskicket (planExtraSends håller kvar en order med
// samma varor) och av notisen om en ny order (api/_lib/extraOrder.js). Exporteras via orderFlow.ts,
// så att servern får samma kod.

import type { OrderWithDetails } from '../types'
import {
  AUTO_HOLD_TEXT, effectiveVendor, holdsUnexpectedly, stockholmClock, stockholmDay, type ExtraSend,
} from './orderFlow'

type RepeatOrder = Pick<OrderWithDetails,
  'id' | 'location_id' | 'status' | 'created_at' | 'deleted_at' | 'done_vendors' | 'no_order_vendor' | 'items'>

export interface OrderedLine {
  productId: string
  name: string
  unit: string
  quantity: number
}

export interface EarlierOrder {
  orderId: string
  /** Klockslaget då ordern lades ("10:54") */
  at: string
  /** Leverantören är klar på ordern: skickad av utskicket eller för hand */
  sent: boolean
  lines: OrderedLine[]
}

/** Orderns rader till leverantören, strukna rader borträknade. Samma vara summeras. */
function linesTo(order: RepeatOrder, vendor: string): OrderedLine[] {
  const lines = new Map<string, OrderedLine>()
  for (const item of order.items) {
    if (item.notify_excluded || effectiveVendor(item) !== vendor) continue
    const line = lines.get(item.product_id)
    if (line) line.quantity += item.quantity
    else lines.set(item.product_id, {
      productId: item.product_id,
      name: item.product?.name ?? '?',
      unit: item.unit_override || item.product?.unit || '',
      quantity: item.quantity,
    })
  }
  return [...lines.values()]
}

/**
 * Det butiken redan har beställt från leverantören samma dag (svensk tid), äldst först. `before` =
 * den nya orderns tid. Stoppade och borttagna ordrar räknas inte.
 */
export function earlierOrders(
  orders: RepeatOrder[],
  { locationId, vendor, before, excludeId }: { locationId: string; vendor: string; before: Date | string; excludeId?: string },
): EarlierOrder[] {
  const limit = new Date(before).getTime()
  const day = stockholmDay(before)
  return orders
    .filter(o => o.id !== excludeId && o.location_id === locationId && !o.deleted_at && !o.no_order_vendor && o.status !== 'stopped')
    .filter(o => new Date(o.created_at).getTime() <= limit && stockholmDay(o.created_at) === day)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map(o => ({
      orderId: o.id,
      at: stockholmClock(o.created_at),
      sent: o.status === 'done' || (o.done_vendors ?? []).includes(vendor),
      lines: linesTo(o, vendor),
    }))
    .filter(o => o.lines.length > 0)
}

/** "Lax Bowl 2, Hanh Tim 1" */
export const linesText = (lines: OrderedLine[]): string => lines.map(l => `${l.name} ${l.quantity}`).join(', ')

/** Varor som finns både i `lines` och i någon av ordrarna, med antalet från ordrarna (summerat). */
export function repeatedLines(lines: Pick<OrderedLine, 'productId'>[], earlier: EarlierOrder[]): OrderedLine[] {
  const now = new Set(lines.map(l => l.productId))
  const out = new Map<string, OrderedLine>()
  for (const l of earlier.flatMap(e => e.lines)) {
    if (!now.has(l.productId)) continue
    const seen = out.get(l.productId)
    if (seen) seen.quantity += l.quantity
    else out.set(l.productId, { ...l })
  }
  return [...out.values()]
}

export interface Repeat {
  /** När de tidigare ordrarna lades: "10:54" eller "10:54 och 11:30" */
  at: string
  /** Varorna som redan är beställda, med det tidigare antalet */
  lines: OrderedLine[]
}

export const repeatKey = (orderId: string, vendor: string): string => `${orderId}|${vendor}`

/**
 * Öppna ordrar med varor som butiken redan har fått skickade samma dag till samma leverantör.
 * Nyckel: repeatKey. Är den tidigare ordern också öppen är det en dubblett (findDuplicates).
 */
export function findRepeats(orders: RepeatOrder[]): Map<string, Repeat> {
  const out = new Map<string, Repeat>()
  for (const order of orders) {
    if (order.status !== 'pending' || order.deleted_at || order.no_order_vendor) continue
    const done = new Set(order.done_vendors ?? [])
    const vendors = new Set(order.items.map(effectiveVendor).filter((v): v is string => !!v && !done.has(v)))
    for (const vendor of vendors) {
      const lines = linesTo(order, vendor)
      const sent = earlierOrders(orders, { locationId: order.location_id, vendor, before: order.created_at, excludeId: order.id })
        .filter(e => e.sent && repeatedLines(lines, [e]).length > 0)
      if (!sent.length) continue
      out.set(repeatKey(order.id, vendor), { at: sent.map(e => e.at).join(' och '), lines: repeatedLines(lines, sent) })
    }
  }
  return out
}

export interface ExtraOrderNote {
  vendor: string
  /** Butiken har redan fått en order skickad till leverantören i dag */
  extra: boolean
  /** Raderna till notisen, viktigast först */
  text: string[]
}

/**
 * Det notisen om en ny order ska säga utöver varorna: extra beställning, samma varor igen, och
 * vad som händer när dagens utskick redan har gått (`plan` = planExtraSends för ordern). En post
 * per leverantör som det finns något att säga om. `ran` = leverantörer vars utskick redan har gått
 * i dag: finns ordern då inte i planen går den inte i dag (efter sista tiden, eller sena ordrar av).
 */
export function extraOrderNotes(
  order: RepeatOrder, others: RepeatOrder[], plan: Pick<ExtraSend, 'vendor' | 'action' | 'reason' | 'at'>[],
  ran: ReadonlySet<string> = new Set(),
): ExtraOrderNote[] {
  const vendors = [...new Set(order.items.map(effectiveVendor).filter((v): v is string => !!v))]
  return vendors.flatMap(vendor => {
    const lines = linesTo(order, vendor)
    if (!lines.length) return []
    const sent = earlierOrders(others, { locationId: order.location_id, vendor, before: order.created_at, excludeId: order.id }).filter(e => e.sent)
    const repeated = repeatedLines(lines, sent)
    const next = plan.find(d => d.vendor === vendor)
    const text = [
      ...(sent.length ? [`Beställde även ${sent.map(e => e.at).join(' och ')}, redan skickat`] : []),
      ...(repeated.length ? [`Samma varor då: ${linesText(repeated)}`] : []),
      ...(next?.action === 'send' ? [`Skickas automatiskt ca ${stockholmClock(next.at)}`] : []),
      ...(!next && ran.has(vendor) ? ['Kom efter dagens utskick: följer med i morgon om du inte skickar den för hand'] : []),
      // "Samma varor" står redan på raden ovanför
      ...(next?.action === 'hold' && holdsUnexpectedly(next.reason)
        ? [`Skickas inte av sig själv${next.reason === 'repeat' ? '' : ` (${AUTO_HOLD_TEXT[next.reason]})`}, kolla på tavlan`] : []),
    ]
    return text.length ? [{ vendor, extra: sent.length > 0, text }] : []
  })
}
