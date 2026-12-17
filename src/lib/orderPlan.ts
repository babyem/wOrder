// Reglerna bakom "Att beställa i dag" på personalsidan: vilka leverantörer butiken brukar beställa
// från just i dag, vad som brukar vara med och vad någon borde kolla i hyllan. Räknas fram ur
// butikens egen historik. Ingen React här — testas i src/lib/__tests__/orderPlan.test.ts.

import { median, type HistoryRow } from './suggest'
import { stockholmDay } from './orderFlow'

/** Varor utan leverantör. Sidan visar dem som "Övrigt" på det valda språket. */
export const NO_VENDOR = ''

export interface PlanLine {
  product_id: string
  quantity: number
  /** 'YYYY-MM-DD' */
  lastOrdered: string
  /** Hur ofta varan varit med de senaste tolv gångerna, 0–1 */
  share: number
}

export interface VendorPlan {
  /** NO_VENDOR för varor utan leverantör */
  vendor: string
  /** Chansen att butiken beställer härifrån i dag, 0–1. 0 när det redan är gjort. */
  chance: number
  orderedToday: boolean
  /** Brukar vara med */
  usual: PlanLine[]
  /** Borde vara på väg att ta slut: någon tittar i hyllan */
  check: PlanLine[]
}

/** Förvald i rutan. 90 % av de förvalda beställdes, räknat på dagar då butiken beställde något (2026-11-19 – 12-17). */
export const PICKED = 0.4
/** Visas som "kanske". Under detta syns leverantören bara i listan med alla varor. */
export const MAYBE = 0.15

const DAY_MS = 86_400_000
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS
const dayString = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10)
const gaps = (days: number[]) => days.slice(1).map((d, i) => d - days[i])
const logit = (p: number) => Math.log(p / (1 - p))

/**
 * Chansen för en leverantör en viss dag, ur tre saker: hur ofta det blivit just den veckodagen
 * de senaste åtta veckorna, hur lång tid som gått mot det vanliga, och hur ofta det gått exakt
 * så här länge förut. Vikterna är framräknade på alla butikers beställningar 2026-09-19 – 11-18
 * och provade på 2026-11-19 – 12-17. `days` är beställningsdagarna som dagnummer, äldst först.
 */
export function chanceToday(days: number[], today: number): number {
  const seen = new Set(days)
  const between = gaps(days)
  const since = today - days[days.length - 1]
  let weeks = 0, hits = 0
  for (let d = today - 7; d >= days[0] && weeks < 8; d -= 7) { weeks++; if (seen.has(d)) hits++ }
  const weekday = (hits + 0.3) / (weeks + 1.5)
  const late = Math.min(since / (median(between.slice(-8)) || 7), 2)
  const near = between.slice(-12)
  const exact = Math.min(0.95, (near.filter(g => g === since).length + 0.3) / (near.filter(g => g >= since).length + 1))
  return 1 / (1 + Math.exp(0.84 - 0.89 * logit(weekday) - 1.04 * late - 0.39 * logit(exact)))
}

/** Förslaget för en dag ('YYYY-MM-DD'), troligaste leverantören först. Tre beställningsdagar krävs för en gissning. */
export function planOrder(rows: HistoryRow[], day: string): VendorPlan[] {
  const today = dayNumber(day)
  // leverantör → dag → vara → antal. Två beställningar samma dag räknas som en.
  const vendors = new Map<string, Map<number, Map<string, number>>>()
  const dayOf = new Map<string, number>()
  for (const r of rows) {
    if (!dayOf.has(r.created_at)) dayOf.set(r.created_at, dayNumber(stockholmDay(r.created_at)))
    const vendor = r.vendor || NO_VENDOR, d = dayOf.get(r.created_at)!
    if (!vendors.has(vendor)) vendors.set(vendor, new Map())
    const days = vendors.get(vendor)!
    if (!days.has(d)) days.set(d, new Map())
    days.get(d)!.set(r.product_id, (days.get(d)!.get(r.product_id) ?? 0) + r.quantity)
  }

  const plans: VendorPlan[] = []
  for (const [vendor, all] of vendors) {
    const orderedToday = all.has(today)
    const orders = [...all].filter(([d]) => d < today).sort((a, b) => a[0] - b[0])
    if (orders.length < 3) {
      if (orderedToday) plans.push({ vendor, chance: 0, orderedToday, usual: [], check: [] })
      continue
    }
    const recent = orders.slice(-12)
    const products = new Map<string, { day: number; quantity: number }[]>()
    for (const [d, items] of orders) {
      for (const [id, quantity] of items) products.set(id, [...(products.get(id) ?? []), { day: d, quantity }])
    }

    const usual: PlanLine[] = [], check: PlanLine[] = []
    for (const [product_id, times] of products) {
      if (times.length < 2) continue
      const last = times[times.length - 1].day
      const since = today - last
      // Samma veckodag om den finns minst två gånger, annars alla
      const sameWeekday = times.filter(t => (today - t.day) % 7 === 0).map(t => t.quantity)
      const quantity = Math.max(1, Math.round(median(sameWeekday.length >= 2 ? sameWeekday : times.map(t => t.quantity))))
      const share = recent.filter(([, items]) => items.has(product_id)).length / recent.length
      const line: PlanLine = { product_id, quantity, lastOrdered: dayString(last), share }
      const usualGap = median(gaps(times.map(t => t.day)).slice(-6))
      if (times.length / orders.length >= 0.5) usual.push(line)
      else if (times.length >= 3 && share >= 0.15 && since >= usualGap * 0.9 && since <= usualGap * 2.5) check.push(line)
    }
    plans.push({ vendor, chance: orderedToday ? 0 : chanceToday(orders.map(([d]) => d), today), orderedToday, usual, check })
  }
  return plans.sort((a, b) => b.chance - a.chance)
}

/** Samma vara kan ha beställts från två leverantörer. Den första gäller. */
export function uniqueLines(lines: PlanLine[]): PlanLine[] {
  const seen = new Set<string>()
  return lines.filter(l => !seen.has(l.product_id) && seen.add(l.product_id))
}

/** Så många hyllfrågor visas på en gång */
export const MAX_QUESTIONS = 3

/**
 * Hyllfrågorna för de valda leverantörerna, vanligaste varan först. En besvarad fråga ligger kvar
 * på sin plats även om en ny leverantör med vanligare varor väljs, annars försvann svaret.
 */
export function shelfQuestions(chosen: VendorPlan[], answered: ReadonlySet<string>): PlanLine[] {
  const usual = new Set(chosen.flatMap(p => p.usual).map(l => l.product_id))
  const all = uniqueLines(chosen.flatMap(p => p.check).sort((a, b) => b.share - a.share)).filter(l => !usual.has(l.product_id))
  let free = MAX_QUESTIONS - all.filter(l => answered.has(l.product_id)).length
  return all.filter(l => answered.has(l.product_id) || free-- > 0)
}
