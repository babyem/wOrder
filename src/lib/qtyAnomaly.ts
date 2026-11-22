// Ren logik bakom varningen "Ovanligt antal" på ordertavlan.
// Bygger bara på butikens egen historik: de senaste ordrarna av samma vara i samma
// butik (RPC order_item_history, migration 041). Ingen React här — testas i
// src/lib/__tests__/qtyAnomaly.test.ts.
//
// Idén: hur många "normala svängningar" bort ligger antalet från det väntade?
//  - väntat     = vanligt antal (median), uppräknat om det gått länge sedan senast
//                 eller om hela ordern är större än vanligt (event/helg)
//  - svängning  = varans egen spridning (MAD), men aldrig under √väntat eller 1,
//                 så att små tal (1 → 2 lådor) inte larmar
//  - trend      = om andra butiker ökar samma vara samma dag sänks varningen ett steg
// Kalibrerat mot 60 dagars riktiga ordrar 2026-11: Normal ≈ 6 varningar / 60 dagar,
// fångar 99,7 % av inlagda extra nollor (97,6 % som röd).

import type { OrderWithDetails } from '../types'
import { median } from './suggest'

export type QtyLevel = 'red' | 'amber' | 'low'
export type QtySensitivity = 'normal' | 'calm' | 'quiet'

export const QTY_SENSITIVITIES: { value: QtySensitivity; label: string; z: number; help: string }[] = [
  { value: 'normal', label: 'Normal', z: 2, help: 'Säger till vid tydliga avvikelser. Runt 6 varningar på 60 dagar med dagens ordrar.' },
  { value: 'calm', label: 'Lugn', z: 2.5, help: 'Bara stora avvikelser. Runt 2 varningar på 60 dagar.' },
  { value: 'quiet', label: 'Mycket lugn', z: 3, help: 'Nästan bara rena felslag, som en extra nolla. 1–2 varningar på 60 dagar.' },
]

/** Färre tidigare ordrar än så → vi säger ingenting */
export const MIN_HISTORY = 4
/** Antal tidigare ordrar som räknas (samma som p_limit i RPC:n) */
export const HISTORY_SIZE = 8

const RED_Z = 5
const RED_OVER_MAX = 1.5
const LOW_Z = -3
const LOW_MIN_USUAL = 4
const MAX_GAP_FACTOR = 2
const MAX_ORDER_FACTOR = 2
const ORDER_FACTOR_MIN_LINES = 3
const ORDER_FACTOR_TRIGGER = 1.3
const PEER_UP = 1.5
const MAD_TO_SD = 1.4826
const DAY = 86_400_000

export interface HistoryPoint {
  qty: number
  /** ISO-tid för ordern */
  at: string
}

export interface PeerPoint {
  /** Annan butiks antal samma dag */
  qty: number
  /** Den butikens vanliga antal (median av dess senaste ordrar), null om okänt */
  usual: number | null
}

export interface Baseline {
  n: number
  /** Median av historiken */
  usual: number
  min: number
  max: number
  /** Typisk svängning (MAD × 1,4826) */
  swing: number
  /** Median av antal dagar mellan ordrarna, null om det inte går att räkna */
  usualGap: number | null
}

export interface QtyCheck {
  level: QtyLevel | null
  qty: number
  base: Baseline
  expected: number
  /** Avvikelse i "svängningar" mot det väntade (negativt = färre) */
  z: number
  daysSince: number | null
  gapFactor: number
  orderFactor: number
  /** Andra butiker som beställer minst 1,5× sitt vanliga av varan samma dag */
  peersUp: number
  /** true om trenden sänkte varningen ett steg */
  downgraded: boolean
  /** Förslag på rättat antal, null om inget vettigt förslag finns */
  suggested: number | null
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

/** Svängrum runt ett väntat antal: varans spridning, men minst √väntat och minst 1 */
const noise = (expected: number, swing: number) => Math.max(swing, Math.sqrt(Math.max(expected, 0)), 1)

/** Statistik ur historiken (nyast först). null om underlaget är för litet. */
export function baseline(history: HistoryPoint[]): Baseline | null {
  if (history.length < MIN_HISTORY) return null
  const qtys = history.map(h => h.qty)
  const usual = median(qtys)
  const swing = median(qtys.map(q => Math.abs(q - usual))) * MAD_TO_SD
  const times = history.map(h => new Date(h.at).getTime()).sort((a, b) => b - a)
  const gaps: number[] = []
  for (let i = 0; i < times.length - 1; i++) gaps.push((times[i] - times[i + 1]) / DAY)
  return {
    n: history.length,
    usual,
    min: Math.min(...qtys),
    max: Math.max(...qtys),
    swing,
    usualGap: gaps.length ? median(gaps) : null,
  }
}

/**
 * Hela orderns storlek mot det vanliga: median av (antal / vanligt) över raderna.
 * Bara när minst 3 rader har historik och ordern är minst 30 % större — då är det
 * troligen ett event eller en helg och varje rad får räkna med mer (högst 2×).
 */
export function orderFactor(lines: { qty: number; usual: number }[]): number {
  const ratios = lines.filter(l => l.usual > 0).map(l => l.qty / l.usual)
  if (ratios.length < ORDER_FACTOR_MIN_LINES) return 1
  const m = median(ratios)
  return m >= ORDER_FACTOR_TRIGGER ? Math.min(m, MAX_ORDER_FACTOR) : 1
}

/** Typiska felslag först (extra nolla, dubbeltryck) om de landar nära det vanliga, annars väntat antal. */
export function suggestFix(qty: number, level: QtyLevel, base: Baseline, expected: number): number | null {
  const fix = level === 'low' ? Math.round(base.usual) : Math.max(1, Math.round(expected))
  if (level !== 'low') {
    const plausible = (v: number) => v >= base.usual * 0.5 && v <= base.max * 1.25
    const candidates: number[] = []
    if (qty >= 10 && qty % 10 === 0) candidates.push(qty / 10)
    const s = String(qty)
    if (/^(\d)\1+$/.test(s)) candidates.push(Number(s[0]))
    const typo = candidates.find(plausible)
    if (typo !== undefined) return typo
  }
  return fix > 0 && fix !== qty ? fix : null
}

export interface QtyCheckInput {
  qty: number
  orderedAt: string
  /** Butikens tidigare ordrar av varan, nyast först */
  history: HistoryPoint[]
  peers?: PeerPoint[]
  orderFactor?: number
  sensitivity?: QtySensitivity
}

/** Bedömer ett antal mot historiken. null när historiken är för kort för att säga något. */
export function checkQty(input: QtyCheckInput): QtyCheck | null {
  const base = baseline(input.history)
  if (!base) return null
  const { qty } = input
  const zLimit = QTY_SENSITIVITIES.find(s => s.value === (input.sensitivity ?? 'normal'))?.z ?? 2

  const newest = Math.max(...input.history.map(h => new Date(h.at).getTime()))
  const daysSince = Number.isFinite(newest) ? (new Date(input.orderedAt).getTime() - newest) / DAY : null
  const gapFactor = daysSince !== null && base.usualGap !== null
    ? clamp(daysSince / Math.max(base.usualGap, 1), 1, MAX_GAP_FACTOR)
    : 1
  const ordF = clamp(input.orderFactor ?? 1, 1, MAX_ORDER_FACTOR)
  const expected = base.usual * gapFactor * ordF

  const z = (qty - expected) / noise(expected, base.swing)
  // "För lite" jämförs mot det vanliga utan uppräkning — längre uppehåll gör inte färre rimligare
  const zLow = (qty - base.usual) / noise(base.usual, base.swing)

  let level: QtyLevel | null = null
  if (qty > base.max && z >= RED_Z && qty >= base.max * RED_OVER_MAX) level = 'red'
  else if (qty > base.max && z >= zLimit) level = 'amber'
  else if (base.usual >= LOW_MIN_USUAL && qty < base.min && zLow <= LOW_Z) level = 'low'

  const peersUp = (input.peers ?? []).filter(p => p.usual !== null && p.usual > 0 && p.qty >= p.usual * PEER_UP).length
  let downgraded = false
  if (peersUp > 0 && (level === 'red' || level === 'amber')) {
    level = level === 'red' ? 'amber' : null
    downgraded = true
  }

  return {
    level,
    qty,
    base,
    expected,
    z,
    daysSince,
    gapFactor,
    orderFactor: ordF,
    peersUp,
    downgraded,
    suggested: level ? suggestFix(qty, level, base, expected) : null,
  }
}

const NUM = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 })
export const fmtQty = (n: number) => NUM.format(n)

/** Förklaring på svenska, en rad per skäl. Visas i varningsrutan. */
export function explainQty(c: QtyCheck, unit = '', opts: { includeRange?: boolean } = {}): string[] {
  const u = unit ? ` ${unit.toLowerCase()}` : ''
  const lines: string[] = []
  lines.push(c.base.swing < 0.5
    ? `Brukar ${fmtQty(c.base.usual)}${u}, nästan alltid samma`
    : `Brukar ${fmtQty(c.base.usual)}${u}, svänger ±${fmtQty(c.base.swing)}`)
  if (opts.includeRange ?? true) {
    lines.push(`Högst ${fmtQty(c.base.max)} och lägst ${fmtQty(c.base.min)} de senaste ${c.base.n} ordrarna`)
  }
  if (c.gapFactor > 1.05 && c.daysSince !== null && c.base.usualGap !== null) {
    lines.push(`${Math.round(c.daysSince)} dagar sedan senast (brukar ${fmtQty(c.base.usualGap)}), så lite fler väntas`)
  }
  if (c.orderFactor > 1) {
    lines.push(`Hela ordern är ${Math.round((c.orderFactor - 1) * 100)} % större än vanligt`)
  }
  if (Math.abs(c.expected - c.base.usual) >= 0.5) {
    lines.push(`Väntat cirka ${fmtQty(c.expected)}${u}`)
  }
  if (c.peersUp > 0) {
    const who = c.peersUp === 1 ? '1 annan butik beställer' : `${c.peersUp} andra butiker beställer`
    lines.push(`${who} också mer idag${c.downgraded ? ', så varningen är sänkt' : ''}`)
  }
  return lines
}

// ── Hela tavlan ─────────────────────────────────────────────────────────────

/** En rad från RPC:n order_item_history */
export interface QtyHistoryRow {
  order_id: string
  product_id: string
  hist_qty: number[]
  hist_at: string[]
  peers: PeerPoint[]
}

export interface QtyFlag {
  /** orderId|productId */
  key: string
  orderId: string
  locationId: string
  productId: string
  /** Orderrader för produkten (oftast en) */
  itemIds: string[]
  locationName: string
  productName: string
  unit: string
  vendor: string
  check: QtyCheck & { level: QtyLevel }
  /** Nyast först */
  history: HistoryPoint[]
}

/**
 * Öppna varningar för väntande ordrar. En produkt som ligger på flera rader i
 * samma order räknas ihop. "Stämmer" (qty_confirmed = quantity på alla rader)
 * tystar varningen tills antalet ändras.
 */
export function flagOrders(orders: OrderWithDetails[], rows: QtyHistoryRow[], sensitivity: QtySensitivity = 'normal'): QtyFlag[] {
  const byKey = new Map(rows.map(r => [`${r.order_id}|${r.product_id}`, r]))
  const flags: QtyFlag[] = []

  for (const order of orders) {
    if (order.status !== 'pending' || order.no_order_vendor) continue

    const groups = new Map<string, OrderWithDetails['items']>()
    for (const item of order.items) {
      if (!item.product_id) continue
      groups.set(item.product_id, [...(groups.get(item.product_id) ?? []), item])
    }

    const lines = [...groups.entries()].map(([productId, items]) => {
      const row = byKey.get(`${order.id}|${productId}`)
      const history: HistoryPoint[] = row ? row.hist_qty.map((qty, i) => ({ qty, at: row.hist_at[i] })) : []
      return {
        productId,
        items,
        qty: items.reduce((s, i) => s + i.quantity, 0),
        history,
        peers: row?.peers ?? [],
        base: baseline(history),
      }
    })

    for (const line of lines) {
      // Orderns storlek räknas på de ANDRA raderna — annars förklarar två felslag i en
      // liten order bort sig själva som "stor order"
      const ordF = orderFactor(lines.filter(l => l !== line && l.base).map(l => ({ qty: l.qty, usual: l.base!.usual })))
      const check = checkQty({ qty: line.qty, orderedAt: order.created_at, history: line.history, peers: line.peers, orderFactor: ordF, sensitivity })
      if (!check?.level) continue
      const confirmed = line.items.every(i => i.qty_confirmed != null && i.qty_confirmed === i.quantity)
      if (confirmed) continue
      const first = line.items[0]
      flags.push({
        key: `${order.id}|${line.productId}`,
        orderId: order.id,
        locationId: order.location_id,
        productId: line.productId,
        itemIds: line.items.map(i => i.id),
        locationName: order.location?.name ?? '',
        productName: first.product?.name ?? '?',
        unit: first.unit_override || first.product?.unit || '',
        vendor: first.vendor_override ?? first.product?.vendor ?? '',
        check: check as QtyCheck & { level: QtyLevel },
        history: line.history,
      })
    }
  }
  return flags
}

const LEVEL_RANK: Record<QtyLevel, number> = { red: 0, amber: 1, low: 2 }

/** Värsta nivån i en lista (röd före gul före låg), null om tom */
export function worstLevel(flags: QtyFlag[]): QtyLevel | null {
  let worst: QtyLevel | null = null
  for (const f of flags) if (!worst || LEVEL_RANK[f.check.level] < LEVEL_RANK[worst]) worst = f.check.level
  return worst
}
