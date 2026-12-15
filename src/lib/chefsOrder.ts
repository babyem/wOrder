// Beställningen till Chefs Culinar i det automatiska utskicket. Ordern går till n8n-webhooken som
// knappen "Skicka till ChefsCulinar" på kortet använder: den loggar in, väljer kund, fyller
// varukorgen och lägger ordern. En order per kundnummer, så butiker som delar kundnummer
// (Woso Emporia och Izakai Emporia) blir en beställning.
//
// Exporteras via orderFlow.ts, så att servern får samma kod i api/_lib/orderFlow.gen.js.

import type { OrderWithDetails } from '../types'

type Item = OrderWithDetails['items'][number]
type ChefsSource = Pick<OrderWithDetails, 'location_id' | 'location' | 'items'>

export const isChefsVendor = (name: string): boolean => name.toLowerCase().replace(/[\s-]/g, '').includes('chefsculinar')

/** Leverantörens rader på ordern som ska med (strukna och flyttade rader räknas inte). */
const linesFor = (order: Pick<OrderWithDetails, 'items'>, vendorName: string): Item[] =>
  order.items.filter(i => !i.notify_excluded && (i.vendor_override ?? i.product?.vendor) === vendorName)

/**
 * Varför ordern inte kan läggas automatiskt, eller null. Saknar en enda vara artikelnummer hålls
 * hela ordern kvar: annars hade den blivit klar utan att varan beställts.
 */
export function chefsHoldReason(order: ChefsSource, vendorName: string): 'no_customer' | 'no_article' | null {
  if (!order.location?.chefsculinar_customer_id) return 'no_customer'
  return linesFor(order, vendorName).some(i => !i.product?.chefsculinar_id) ? 'no_article' : null
}

export interface ChefsOrder {
  /** Det som skickas till webhooken */
  payload: {
    location_id: string
    location_name: string
    customer_id: string
    products: { chefsculinar_id: string; quantity: number; unit: string; unit_qty: number }[]
  }
  subject: string
  /** Läsbar text till loggen */
  body: string
  lines: number
  locations: string[]
}

/** En beställning för en eller flera ordrar med samma kundnummer. Samma artikel summeras. */
export function chefsOrder(vendorName: string, orders: ChefsSource[]): ChefsOrder {
  const products = new Map<string, ChefsOrder['payload']['products'][number] & { name: string }>()
  for (const i of orders.flatMap(o => linesFor(o, vendorName))) {
    if (!i.product?.chefsculinar_id) continue
    const unit = i.product.chefsculinar_unit ?? 'st'
    const unitQty = i.product.chefsculinar_unit_qty ?? 1
    const key = `${i.product.chefsculinar_id}|${unit}|${unitQty}`
    const row = products.get(key)
    if (row) row.quantity += i.quantity
    else products.set(key, { chefsculinar_id: i.product.chefsculinar_id, quantity: i.quantity, unit, unit_qty: unitQty, name: i.product.name })
  }
  const rows = [...products.values()]
  const locations = [...new Set(orders.map(o => o.location?.name ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'sv'))
  return {
    payload: {
      location_id: orders[0].location_id,
      location_name: orders[0].location?.name ?? '',
      customer_id: orders[0].location?.chefsculinar_customer_id ?? '',
      products: rows.map(({ chefsculinar_id, quantity, unit, unit_qty }) => ({ chefsculinar_id, quantity, unit, unit_qty })),
    },
    subject: `Order – ${locations.join(', ')}`,
    body: rows.map(r => `${r.name}: ${r.quantity} ${r.unit}${r.unit_qty !== 1 ? ` (×${r.unit_qty})` : ''} · art.nr ${r.chefsculinar_id}`).join('\n'),
    lines: rows.length,
    locations,
  }
}

/**
 * Felet säger att anslutningen bröts (timeout, 5xx), inte att Chefs Culinar sa nej. n8n svarar
 * med `error` också när steget som lägger ordern fick timeout, och då kan ordern vara lagd.
 */
export const chefsErrorIsUnclear = (error: string): boolean =>
  /time[ds]?[ -]?out|ETIMEDOUT|ECONN|EPIPE|socket hang up|aborted|gateway|service was not able|status(?: code)?:? ?5\d\d|^5\d\d\b/i.test(error)

/** Webhookens svar: [{json:{...}}], [{OrderNumber,...}], {OrderNumber,...} eller {error}. */
export function readChefsResponse(body: unknown): { orderNumber: string | null; total: string | null; error: string | null } {
  const first = Array.isArray(body) ? body[0] : body
  const rec = (first && typeof first === 'object' ? first : {}) as Record<string, unknown>
  const b = (rec.json && typeof rec.json === 'object' ? rec.json : rec) as Record<string, unknown>
  const text = (v: unknown) => (v === null || v === undefined || v === '' ? null : typeof v === 'object' ? JSON.stringify(v) : String(v))
  const failed = 'success' in b && !b.success
  return {
    orderNumber: text(b.OrderNumber),
    total: text(b.Total),
    error: text(b.error) ?? (failed ? 'Beställningen gick inte igenom' : null),
  }
}
