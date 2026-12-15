// Det automatiska utskicket skickar ett meddelande per leverantör, inte ett per order. Har tre
// butiker beställt från Gården Malmö går det ett mail med tre block, precis som när Express
// skickas för hand. Samma text används för mail och för SMS från Macen.
//
// En enda order: samma text som Order-knappen på kortet (orderEmail), så att inget ändras för
// leverantören. Flera ordrar: samma text som Express i backoffice (buildExpressData +
// vendorSendLocations + formatVendorBlocks): butikerna slås ihop enligt vendorMerge.js (Kho:
// Lets Grab under Woso Triangeln), samma vara summeras och delningsreglerna gäller (Easy Asia).
//
// Exporteras via orderFlow.ts, så att servern får samma kod i api/_lib/orderFlow.gen.js.

import type { OrderWithDetails } from '../types'
import type { AutoSendDecision, SendChannel } from './orderFlow'
import { buildExpressData, formatVendorBlocks, vendorSendLocations } from './express'
import { orderEmail, type EmailVendor } from './orderEmail'
import { sendLocationName } from './vendorMerge'

export interface AutoSendGroup {
  vendor: string
  channel: SendChannel
  /** E-postadressen, telefonnumret eller kundnumret (Chefs Culinar) */
  contact: string
  contactLabel: string | null
  /** En per order, i planens ordning (äldsta ordern först) */
  decisions: AutoSendDecision[]
}

/** Det som ska skickas, ihopslaget per leverantör och adress. Kvarhållna rader är inte med. */
export function groupAutoSends(plan: AutoSendDecision[]): AutoSendGroup[] {
  const groups = new Map<string, AutoSendGroup>()
  for (const d of plan) {
    if (d.action !== 'send' || !d.channel || !d.contact) continue
    const key = `${d.vendor}|${d.channel}|${d.contact}`
    const group = groups.get(key) ?? { vendor: d.vendor, channel: d.channel, contact: d.contact, contactLabel: d.contactLabel, decisions: [] }
    group.decisions.push(d)
    groups.set(key, group)
  }
  return [...groups.values()]
}

export interface AutoSendMessage {
  subject: string
  /** Ämnet på kopian till oss */
  bccSubject: string
  body: string
  /** Antal rader (0 = inget att skicka) */
  lines: number
  /** Butikerna som ordrarna kom från, till loggen */
  locations: string[]
}

type MessageOrder = Pick<OrderWithDetails, 'id' | 'status' | 'done_vendors' | 'no_order_vendor' | 'items' | 'location'>

const unique = (xs: string[]) => [...new Set(xs)]

/**
 * Meddelandet till en leverantör för en eller flera ordrar. `rank` = butikernas ordning i texten
 * (namn → plats), annars i bokstavsordning.
 */
export function autoSendMessage(
  vendorName: string,
  orders: MessageOrder[],
  vendor: EmailVendor | null | undefined,
  rank: Record<string, number> = {},
): AutoSendMessage {
  if (orders.length === 1) {
    const location = orders[0].location?.name ?? ''
    return { ...orderEmail(location, vendorName, orders[0].items, vendor), locations: location ? [location] : [] }
  }

  // Butiker utan plats i `rank` kommer sist, i bokstavsordning, både i ämnet och i texten
  const names = unique(orders.map(o => o.location?.name ?? '').filter(Boolean))
  const all = unique([...names, ...names.map(l => sendLocationName(vendorName, l))]).sort((a, b) => a.localeCompare(b, 'sv'))
  const order: Record<string, number> = { ...Object.fromEntries(all.map((n, i) => [n, 1000 + i])), ...rank }
  const byRank = (a: string, b: string) => order[a] - order[b]

  const data = buildExpressData(orders as OrderWithDetails[])
  const blocks = vendorSendLocations(vendorName, data.itemsByVendor.get(vendorName) ?? new Map(), vendor?.split_rules, order)
  const locations = [...names].sort(byRank)
  const sendNames = unique(locations.map(l => sendLocationName(vendorName, l)))
  const merged = sendNames.join(', ') !== locations.join(', ')
  return {
    subject: `Order – ${sendNames.join(', ')}`,
    bccSubject: `Order ${vendorName} – ${sendNames.join(', ')}${merged ? ` (${locations.join(', ')})` : ''}`,
    body: formatVendorBlocks(vendorName, blocks, vendor?.hide_unit ?? false),
    lines: blocks.reduce((n, b) => n + b.items.length, 0),
    locations,
  }
}
