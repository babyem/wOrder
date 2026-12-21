// Ren logik bakom "Dagens flöde" på /admin/orders: vilka leverantörer som väntas i dag,
// dubbletter, vem som beställer, kolumnernas status och tiderna. Ingen React och inga
// nätverksanrop här — testas i src/lib/__tests__/orderFlow.test.ts.

import { chefsHoldReason, isChefsVendor } from './chefsOrder'
import type { OrderWithDetails } from '../types'
import type { LocationItems } from './express'
import { toSlug } from './slug'

export const TZ = 'Europe/Stockholm'

// ── Datum och tid (Stockholm) ────────────────────────────────────────────────

const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
const clockFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })

/** 'YYYY-MM-DD' i Stockholm-tid. */
export const stockholmDay = (d: Date | string): string => dayFormat.format(typeof d === 'string' ? new Date(d) : d)

/** 'HH:MM' i Stockholm-tid. */
export const stockholmClock = (d: Date | string): string => clockFormat.format(typeof d === 'string' ? new Date(d) : d)

const parseDay = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

export const addDays = (day: string, n: number): string =>
  new Date(parseDay(day) + n * 86_400_000).toISOString().slice(0, 10)

/** 0 = söndag … 6 = lördag */
export const weekdayOf = (day: string): number => new Date(parseDay(day)).getUTCDay()

export const isWeekend = (day: string): boolean => {
  const w = weekdayOf(day)
  return w === 0 || w === 6
}

export const toMinutes = (t: string): number => {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + (m || 0)
}

/** "3 h 48 min", "45 min", "2 h" */
export function formatCountdown(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const rest = m % 60
  return rest ? `${h} h ${rest} min` : `${h} h`
}

export const effectiveVendor = (item: OrderWithDetails['items'][number]): string | null =>
  item.vendor_override ?? item.product?.vendor ?? null

// ── Förväntade leverantörer ──────────────────────────────────────────────────

export interface ActivityRow {
  location_id: string
  vendor: string
  day: string            // YYYY-MM-DD
  first_time: string | null // HH:MM
  kind: 'order' | 'no_order'
}

export interface ExpectOptions {
  /** Hur många veckor bakåt som räknas */
  weeks: number
  /** Minst så många av veckodagarna måste ha en order */
  minHits: number
  /** …och minst den här andelen av veckodagarna sedan paret dök upp första gången */
  minShare: number
  /** Ett nytt mönster räcker också: minst `recentMinHits` av de senaste `recentWeeks` veckodagarna */
  recentWeeks: number
  recentMinHits: number
}

export const EXPECT_DEFAULTS: ExpectOptions = { weeks: 12, minHits: 3, minShare: 0.5, recentWeeks: 6, recentMinHits: 3 }

export interface Expectation {
  locationId: string
  vendor: string
  /** Antal av de jämförbara veckodagarna med en order eller ett "ingen beställning" */
  hits: number
  /** Antal jämförbara veckodagar (samma veckodag, sedan paret syntes första gången) */
  observed: number
  /** Medianen av första ordertiden de dagarna */
  usualTime: string | null
  /** Senaste dagen med aktivitet för paret */
  lastDay: string | null
  /** 'auto' = räknat ur historiken (vid behov), 'fixed' = fast veckodag enligt inställningen */
  source: 'auto' | 'fixed'
}

/** Siffrorna för ett par (butik × leverantör) en viss dag, oavsett om det väntas eller inte */
export interface PairStat extends Expectation {
  expected: boolean
}

const pairKey = (locationId: string, vendor: string) => `${locationId}|${vendor}`

/**
 * Leverantörer som en butik "brukar" beställa från den här veckodagen. Bara dagar före
 * `day` räknas. Andelen räknas mot veckodagarna sedan paret syntes första gången i fönstret,
 * så en ny leverantör kan väntas efter `minHits` veckor i stället för först efter halva fönstret.
 * Ett nyare mönster (t.ex. 3 av de senaste 6) räcker också, så att en ändrad vana inte späds ut
 * av äldre veckor.
 */
export function expectedVendors(activity: ActivityRow[], day: string, opts: ExpectOptions = EXPECT_DEFAULTS): Expectation[] {
  return pairStats(activity, day, opts)
    .filter(p => p.expected)
    .map(({ expected: _expected, ...e }) => e)
}

const byUsualTime = (a: Expectation, b: Expectation) =>
  a.locationId.localeCompare(b.locationId) || (a.usualTime ?? '99').localeCompare(b.usualTime ?? '99') || a.vendor.localeCompare(b.vendor, 'sv')

/** Samma räkning som `expectedVendors`, men för alla par med aktivitet i fönstret. */
export function pairStats(activity: ActivityRow[], day: string, opts: ExpectOptions = EXPECT_DEFAULTS): PairStat[] {
  const from = addDays(day, -opts.weeks * 7)
  const weekday = weekdayOf(day)
  const byPair = new Map<string, ActivityRow[]>()
  for (const row of activity) {
    if (!row.vendor || row.day >= day || row.day < from) continue
    const key = pairKey(row.location_id, row.vendor)
    const list = byPair.get(key) ?? []
    list.push(row)
    byPair.set(key, list)
  }

  const result: PairStat[] = []
  for (const rows of byPair.values()) {
    const firstDay = rows.reduce((min, r) => (r.day < min ? r.day : min), rows[0].day)
    const lastDay = rows.reduce((max, r) => (r.day > max ? r.day : max), rows[0].day)
    const hitDays = new Set(rows.filter(r => weekdayOf(r.day) === weekday).map(r => r.day))

    const count = (weeks: number) => {
      let observed = 0
      let hits = 0
      for (let k = 1; k <= weeks; k++) {
        const d = addDays(day, -7 * k)
        if (d < firstDay) break
        observed++
        if (hitDays.has(d)) hits++
      }
      return { observed, hits }
    }
    const long = count(opts.weeks)
    const recent = count(opts.recentWeeks)
    const longOk = long.observed > 0 && long.hits >= opts.minHits && long.hits / long.observed >= opts.minShare
    const recentOk = recent.hits >= opts.recentMinHits
    // Visa siffrorna för regeln som slog till (helst den längre)
    const { hits, observed } = longOk || !recentOk ? long : recent

    const times = rows
      .filter(r => r.kind === 'order' && r.first_time && hitDays.has(r.day))
      .map(r => r.first_time as string)
      .sort()
    result.push({
      locationId: rows[0].location_id,
      vendor: rows[0].vendor,
      hits,
      observed,
      usualTime: times.length ? times[Math.floor((times.length - 1) / 2)] : null,
      lastDay,
      source: 'auto',
      expected: longOk || recentOk,
    })
  }
  return result.sort(byUsualTime)
}

// ── Inställt per butik × leverantör (fas 2) ─────────────────────────────────

export type ExpectMode = 'auto' | 'fixed' | 'off'

export interface ExpectationConfig {
  locationId: string
  vendor: string
  /** auto = vid behov (ur historiken), fixed = fasta veckodagar, off = väntas aldrig */
  mode: ExpectMode
  /** 0 = söndag … 6 = lördag */
  weekdays: number[]
  responsibleId: string | null
  reserveId: string | null
}

/** Antal dagar från `from` till `to` (YYYY-MM-DD) */
const daysBetween = (from: string, to: string): number => Math.round((parseDay(to) - parseDay(from)) / 86_400_000)

/** Så många olika orderdagar krävs innan takten mellan beställningarna går att lita på */
export const EARLY_MIN_ORDER_DAYS = 4

/**
 * Par som redan är beställda inför `day`: den senaste ordern lades nyss, mätt mot hur ofta paret
 * brukar beställa (medianen av dagarna mellan orderdagarna). En veckobeställning som lagts en
 * eller två dagar tidigare än vanligt räknas alltså som veckans, medan en leverantör som beställs
 * varannan dag eller oftare aldrig täcks av gårdagens order. Värdet är dagen ordern lades.
 */
export function orderedEarly(activity: ActivityRow[], day: string, opts: ExpectOptions = EXPECT_DEFAULTS): Map<string, string> {
  const from = addDays(day, -opts.weeks * 7)
  const daysByPair = new Map<string, Set<string>>()
  for (const row of activity) {
    if (!row.vendor || row.kind !== 'order' || row.day >= day || row.day < from) continue
    const key = pairKey(row.location_id, row.vendor)
    daysByPair.set(key, (daysByPair.get(key) ?? new Set<string>()).add(row.day))
  }
  const covered = new Map<string, string>()
  for (const [key, set] of daysByPair) {
    if (set.size < EARLY_MIN_ORDER_DAYS) continue
    const days = [...set].sort()
    const gaps = days.slice(1).map((d, i) => daysBetween(days[i], d)).sort((a, b) => a - b)
    const usualGap = gaps[Math.floor((gaps.length - 1) / 2)]
    const last = days[days.length - 1]
    if (daysBetween(last, day) * 3 <= usualGap) covered.set(key, last)
  }
  return covered
}

/** Leverantörens tider en avvikande dag (härledda ur butikernas avvikelser, withDayOverrides), eller null. */
export const dayOverride = (vendor: VendorSendTimes | null | undefined, day: string): VendorDayOverride | null =>
  vendor?.day_overrides?.find(o => o.day === day) ?? null

/**
 * Dagens förväntade leverantörer med inställningarna: fasta dagar gäller oavsett historik,
 * "aldrig" stänger av, och par utan inställning (eller "vid behov") räknas ur historiken.
 *
 * Två saker justerar sedan dagen:
 *  - Avvikande dagar per butik och leverantör (`overrides`, migration 058): 'none' = ingen
 *    beställning den dagen, 'order' = beställningen väntas den dagen, vilken veckodag det än är.
 *  - Redan beställt (orderedEarly): ett par som räknas ur historiken väntas inte när veckans
 *    order nyss har lagts. Fasta dagar och avvikande dagar är inställda för hand och väntas ändå.
 */
export function resolveExpectations(
  activity: ActivityRow[], day: string, configs: ExpectationConfig[], opts: ExpectOptions = EXPECT_DEFAULTS,
  overrides: LocationDayOverride[] = [],
): Expectation[] {
  const stats = pairStats(activity, day, opts)
  const statByPair = new Map(stats.map(s => [pairKey(s.locationId, s.vendor), s]))
  const configByPair = new Map(configs.map(c => [pairKey(c.locationId, c.vendor), c]))
  const weekday = weekdayOf(day)
  const result: Expectation[] = []

  for (const { expected, ...s } of stats) {
    const c = configByPair.get(pairKey(s.locationId, s.vendor))
    if (expected && (!c || c.mode === 'auto')) result.push(s)
  }
  for (const c of configs) {
    if (c.mode !== 'fixed' || !c.weekdays.includes(weekday)) continue
    const s = statByPair.get(pairKey(c.locationId, c.vendor))
    result.push({
      locationId: c.locationId,
      vendor: c.vendor,
      hits: s?.hits ?? 0,
      observed: s?.observed ?? 0,
      usualTime: s?.usualTime ?? null,
      lastDay: s?.lastDay ?? null,
      source: 'fixed',
    })
  }

  const kindOf = new Map(overrides.filter(o => o.day === day).map(o => [pairKey(o.location_id, o.vendor), o.kind]))
  const has = new Set(result.map(e => pairKey(e.locationId, e.vendor)))
  for (const o of overrides) {
    const key = pairKey(o.location_id, o.vendor)
    if (o.day !== day || o.kind !== 'order' || has.has(key)) continue
    has.add(key)
    const s = statByPair.get(key)
    result.push({
      locationId: o.location_id, vendor: o.vendor, hits: s?.hits ?? 0, observed: s?.observed ?? 0,
      usualTime: s?.usualTime ?? null, lastDay: s?.lastDay ?? null, source: 'fixed',
    })
  }

  const early = orderedEarly(activity, day, opts)
  return result
    .filter(e => {
      const key = pairKey(e.locationId, e.vendor)
      const kind = kindOf.get(key)
      if (kind === 'none') return false
      return kind === 'order' || !(e.source === 'auto' && early.has(key))
    })
    .sort(byUsualTime)
}

// ── Avvikande dagar för hela verksamheter (migration 060) ───────────────────

/**
 * En dag eller period då valda butiker avviker (location_deviations):
 * 'closed' = stängt, inget väntas. Med `order_before` flyttas det som brukar beställas de dagarna
 *            till den närmast föregående öppna dagen.
 * 'time'   = det som brukar beställas den dagen ska beställas senast `order_by`.
 */
export interface LocationDeviation {
  id?: string
  location_ids: string[]
  /** YYYY-MM-DD */
  from_day: string
  /** YYYY-MM-DD, till och med */
  to_day: string
  kind: 'closed' | 'time'
  /** HH:MM, bara för 'time' */
  order_by: string | null
  order_before: boolean
  updated_at?: string | null
}

const covers = (d: LocationDeviation, locationId: string, day: string): boolean =>
  d.from_day <= day && d.to_day >= day && d.location_ids.includes(locationId)

/** Sista öppna dagen före en stängd period i butiken; flera stängda perioder i följd hoppas över. */
export function openDayBefore(deviations: LocationDeviation[], locationId: string, fromDay: string): string {
  let day = addDays(fromDay, -1)
  while (deviations.some(d => d.kind === 'closed' && covers(d, locationId, day))) day = addDays(day, -1)
  return day
}

/**
 * Räknar om verksamheternas avvikande dagar till avvikelser per butik och leverantör för `days`,
 * så att resolveExpectations och withDayOverrides hanterar dem som vilka andra som helst. Bara
 * leverantörer som butiken annars väntas beställa från räknas. En egen avvikelse (`overrides`) för
 * samma butik, leverantör och dag vinner.
 */
export function expandDeviations(
  deviations: LocationDeviation[], overrides: LocationDayOverride[], activity: ActivityRow[], configs: ExpectationConfig[], days: string[],
): LocationDayOverride[] {
  if (!deviations.length) return overrides
  const key = (o: Pick<LocationDayOverride, 'location_id' | 'vendor' | 'day'>) => `${pairKey(o.location_id, o.vendor)}|${o.day}`
  const own = new Set(overrides.map(key))
  const derived = new Map<string, LocationDayOverride>()
  const put = (o: LocationDayOverride) => { if (!own.has(key(o))) derived.set(key(o), o) }

  // Det som annars väntas en dag, med historiken före `asOf` (samma svar hela den dagen)
  const cache = new Map<string, Expectation[]>()
  const usual = (day: string, asOf: string, locationId: string): string[] => {
    const id = `${day}|${asOf}`
    const list = cache.get(id) ?? resolveExpectations(activity.filter(r => r.day < asOf), day, configs)
    cache.set(id, list)
    return list.filter(e => e.locationId === locationId).map(e => e.vendor)
  }

  // Flyttade beställningar först, så att dagens egen avvikelse skriver över dem
  for (const d of deviations) {
    if (d.kind !== 'closed' || !d.order_before) continue
    for (const location_id of d.location_ids) {
      const target = openDayBefore(deviations, location_id, d.from_day)
      if (!days.includes(target)) continue
      const timed = deviations.find(x => x.kind === 'time' && covers(x, location_id, target))
      // En vecka täcker alla veckodagar
      for (let k = 0; k < 7 && addDays(d.from_day, k) <= d.to_day; k++) {
        for (const vendor of usual(addDays(d.from_day, k), target, location_id)) {
          put({
            location_id, vendor, day: target, kind: 'order', order_by: timed?.order_by ?? null,
            updated_at: timed?.updated_at ?? d.updated_at ?? null,
          })
        }
      }
    }
  }
  for (const kind of ['time', 'closed'] as const) {
    for (const d of deviations) {
      if (d.kind !== kind) continue
      for (const day of days) {
        for (const location_id of d.location_ids) {
          if (!covers(d, location_id, day)) continue
          for (const vendor of usual(day, day, location_id)) {
            put({
              location_id, vendor, day, kind: kind === 'closed' ? 'none' : 'order',
              order_by: kind === 'closed' ? null : d.order_by, updated_at: d.updated_at ?? null,
            })
          }
        }
      }
    }
  }
  return [...overrides, ...derived.values()]
}

export interface WeekdayStat {
  weekday: number
  hits: number
  observed: number
  expected: boolean
}

/**
 * Veckodagsprofil per par för "vid behov": för var och en av de kommande sju dagarna räknas
 * samma regel som på tavlan, med all historik fram till och med `today`. Nyckel 'locationId|vendor'.
 */
export function weekdayStats(activity: ActivityRow[], today: string, opts: ExpectOptions = EXPECT_DEFAULTS): Map<string, WeekdayStat[]> {
  const out = new Map<string, WeekdayStat[]>()
  for (let k = 1; k <= 7; k++) {
    const day = addDays(today, k)
    for (const s of pairStats(activity, day, opts)) {
      const key = pairKey(s.locationId, s.vendor)
      const list = out.get(key) ?? []
      list.push({ weekday: weekdayOf(day), hits: s.hits, observed: s.observed, expected: s.expected })
      out.set(key, list)
    }
  }
  for (const list of out.values()) list.sort((a, b) => MONDAY_FIRST.indexOf(a.weekday) - MONDAY_FIRST.indexOf(b.weekday))
  return out
}

/** Veckodagarna i svensk ordning (måndag först) */
export const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0]
export const WEEKDAY_SHORT = ['sön', 'mån', 'tis', 'ons', 'tor', 'fre', 'lör']

/** "mån, tor" — "mån–fre" för en hel arbetsvecka, "alla dagar" för hela veckan */
export function formatWeekdays(days: number[]): string {
  const set = new Set(days)
  if (set.size === 7) return 'alla dagar'
  if (set.size === 5 && [1, 2, 3, 4, 5].every(d => set.has(d))) return 'mån–fre'
  return MONDAY_FIRST.filter(d => set.has(d)).map(d => WEEKDAY_SHORT[d]).join(', ')
}

// ── Dubbletter ───────────────────────────────────────────────────────────────

export interface DuplicateGroup {
  /** Nyckeln som sparas vid "Behåll båda" */
  key: string
  locationId: string
  vendor: string
  day: string
  /** Äldst först — den första behålls vid "Ta bort" och "Slå ihop" */
  orderIds: string[]
  /** Antal rader till leverantören per order */
  rows: Record<string, number>
  /** Antal produkter som finns i minst två av ordrarna */
  shared: number
  /** Alla ordrar har exakt samma produkter och antal till leverantören */
  identical: boolean
}

export const duplicateKey = (vendor: string, orderIds: string[]): string =>
  `${vendor}|${[...orderIds].sort().join(',')}`

const isOpenOrder = (o: OrderWithDetails) => o.status === 'pending' && !o.deleted_at && !o.no_order_vendor

/** Rader till leverantören som räknas: inte strukna. Produkt → summerat antal. */
function vendorLines(order: OrderWithDetails, vendor: string): Map<string, number> {
  const lines = new Map<string, number>()
  for (const item of order.items) {
    if (item.notify_excluded || effectiveVendor(item) !== vendor) continue
    lines.set(item.product_id, (lines.get(item.product_id) ?? 0) + item.quantity)
  }
  return lines
}

const sameLines = (a: Map<string, number>, b: Map<string, number>) =>
  a.size === b.size && [...a].every(([pid, qty]) => b.get(pid) === qty)

/**
 * Samma butik + samma leverantör + samma dag, minst två öppna ordrar och minst en gemensam
 * produkt. Ordrar till olika leverantörer flaggas aldrig. Ordrar som delar produkter
 * kedjas ihop (A~B och B~C blir en grupp); en order utan gemensam produkt hålls utanför.
 */
export function findDuplicates(orders: OrderWithDetails[], dismissed: ReadonlySet<string> = new Set()): DuplicateGroup[] {
  const buckets = new Map<string, { order: OrderWithDetails; lines: Map<string, number> }[]>()
  for (const order of orders) {
    if (!isOpenOrder(order)) continue
    const done = new Set(order.done_vendors ?? [])
    const day = stockholmDay(order.created_at)
    const vendors = new Set(order.items.map(effectiveVendor).filter((v): v is string => !!v && !done.has(v)))
    for (const vendor of vendors) {
      const lines = vendorLines(order, vendor)
      if (lines.size === 0) continue
      const key = `${order.location_id}|${vendor}|${day}`
      const list = buckets.get(key) ?? []
      list.push({ order, lines })
      buckets.set(key, list)
    }
  }

  const groups: DuplicateGroup[] = []
  for (const [bucketKey, entries] of buckets) {
    if (entries.length < 2) continue
    const [locationId, vendor, day] = bucketKey.split('|')
    entries.sort((a, b) => a.order.created_at.localeCompare(b.order.created_at))

    // Union-find över ordrar som delar minst en produkt
    const parent = entries.map((_, i) => i)
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
    const owners = new Map<string, number[]>()
    entries.forEach((e, i) => {
      for (const pid of e.lines.keys()) owners.set(pid, [...(owners.get(pid) ?? []), i])
    })
    for (const idx of owners.values()) {
      for (const i of idx.slice(1)) parent[find(i)] = find(idx[0])
    }

    const components = new Map<number, number[]>()
    entries.forEach((_, i) => components.set(find(i), [...(components.get(find(i)) ?? []), i]))
    for (const members of components.values()) {
      if (members.length < 2) continue
      const group = members.map(i => entries[i])
      const orderIds = group.map(g => g.order.id)
      const key = duplicateKey(vendor, orderIds)
      if (dismissed.has(key)) continue
      const shared = [...owners].filter(([, idx]) => idx.filter(i => members.includes(i)).length >= 2).length
      groups.push({
        key,
        locationId,
        vendor,
        day,
        orderIds,
        rows: Object.fromEntries(group.map(g => [g.order.id, g.lines.size])),
        shared,
        identical: group.every(g => sameLines(g.lines, group[0].lines)),
      })
    }
  }
  return groups
}

export interface NewOrderItem {
  order_id: string
  product_id: string
  quantity: number
  vendor_override: string | null
  unit_override: string | null
  notify_excluded: boolean
}

export interface DuplicatePlan {
  keepId: string
  quantityUpdates: { id: string; quantity: number }[]
  inserts: NewOrderItem[]
  /** Leverantörens rader i en senare order som också har rader till andra leverantörer */
  deleteItemIds: string[]
  /** Senare ordrar som bara har rader till leverantören — mjuk borttagning, går att återställa */
  softDeleteOrderIds: string[]
  /** Produkter som bara finns i de senare ordrarna (försvinner vid "Ta bort") */
  onlyInLater: number
}

function laterOrders(group: DuplicateGroup, orders: OrderWithDetails[]) {
  const byId = new Map(orders.map(o => [o.id, o]))
  const keep = byId.get(group.orderIds[0])
  if (!keep) throw new Error('Ordern som ska behållas finns inte längre')
  const later = group.orderIds.slice(1).map(id => {
    const o = byId.get(id)
    if (!o) throw new Error('En av ordrarna finns inte längre')
    return o
  })
  return { keep, later }
}

/** Den senare ordern tas bort helt om den bara gäller leverantören, annars bara dess rader dit. */
function removalSteps(later: OrderWithDetails[], vendor: string) {
  const deleteItemIds: string[] = []
  const softDeleteOrderIds: string[] = []
  for (const o of later) {
    if (o.items.every(i => effectiveVendor(i) === vendor)) softDeleteOrderIds.push(o.id)
    else deleteItemIds.push(...o.items.filter(i => effectiveVendor(i) === vendor).map(i => i.id))
  }
  return { deleteItemIds, softDeleteOrderIds }
}

/** "Ta bort <tid>": behåll den äldsta ordern, ta bort leverantörens del av de senare. */
export function planDuplicateRemove(group: DuplicateGroup, orders: OrderWithDetails[]): DuplicatePlan {
  const { keep, later } = laterOrders(group, orders)
  const kept = vendorLines(keep, group.vendor)
  const onlyInLater = new Set<string>()
  for (const o of later) for (const pid of vendorLines(o, group.vendor).keys()) if (!kept.has(pid)) onlyInLater.add(pid)
  return {
    keepId: keep.id,
    quantityUpdates: [],
    inserts: [],
    ...removalSteps(later, group.vendor),
    onlyInLater: onlyInLater.size,
  }
}

/**
 * "Slå ihop": allt hamnar i den äldsta ordern. En produkt som finns i flera ordrar får det
 * största antalet (en dubblett är samma behov inskrivet två gånger, inte dubbelt behov).
 * Produkter som bara finns i en senare order flyttas över.
 */
export function planDuplicateMerge(group: DuplicateGroup, orders: OrderWithDetails[]): DuplicatePlan {
  const { keep, later } = laterOrders(group, orders)
  const keepItems = new Map<string, { id: string; quantity: number }>()
  for (const item of keep.items) {
    if (item.notify_excluded || effectiveVendor(item) !== group.vendor || keepItems.has(item.product_id)) continue
    keepItems.set(item.product_id, { id: item.id, quantity: item.quantity })
  }
  const updates = new Map<string, number>()   // item-id → nytt antal
  const inserts = new Map<string, NewOrderItem>() // produkt → ny rad
  const onlyInLater = new Set<string>()

  for (const o of later) {
    for (const item of o.items) {
      if (item.notify_excluded || effectiveVendor(item) !== group.vendor) continue
      const existing = keepItems.get(item.product_id)
      if (existing) {
        const best = Math.max(updates.get(existing.id) ?? existing.quantity, item.quantity)
        if (best !== existing.quantity) updates.set(existing.id, best)
        continue
      }
      onlyInLater.add(item.product_id)
      const pending = inserts.get(item.product_id)
      if (pending) pending.quantity = Math.max(pending.quantity, item.quantity)
      else inserts.set(item.product_id, {
        order_id: keep.id,
        product_id: item.product_id,
        quantity: item.quantity,
        // Behåll leverantören explicit om raden var flyttad i den senare ordern
        vendor_override: item.vendor_override ?? null,
        unit_override: item.unit_override ?? null,
        notify_excluded: false,
      })
    }
  }

  return {
    keepId: keep.id,
    quantityUpdates: [...updates].map(([id, quantity]) => ({ id, quantity })),
    inserts: [...inserts.values()],
    ...removalSteps(later, group.vendor),
    onlyInLater: onlyInLater.size,
  }
}

// ── Vem som beställer i dag ──────────────────────────────────────────────────

export interface ShiftInfo { name: string; start: string; end: string }

export interface OrdererInput {
  /** Inställd ansvarig. Annars används den som oftast beställer. */
  responsible?: string | null
  /** Inställd reserv. Annars används nästa i `regulars` (bara när ingen ansvarig är inställd). */
  reserve?: string | null
  /** De som brukar beställa, flest ordrar först */
  regulars: string[]
  /** Schemat för butiken i dag; null = butiken finns inte i schemat */
  shifts: ShiftInfo[] | null
}

export interface OrdererPick {
  name: string | null
  start: string | null
  end: string | null
  /** Någon annan än den ordinarie beställer i dag */
  reserve: boolean
  /** Den ordinarie (ansvarig eller den som oftast beställer) */
  regular: string | null
  /** Den ordinarie jobbar inte i dag enligt schemat */
  regularOff: boolean
  source: 'responsible' | 'regular' | 'reserve' | 'schedule' | 'none'
}

export const normalizeName = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ')

/** Samma person om hela namnet eller förnamnet stämmer ("Bao" = "Bao Nguyen"). */
export function sameName(a: string, b: string): boolean {
  const x = normalizeName(a)
  const y = normalizeName(b)
  if (!x || !y) return false
  return x === y || x.split(' ')[0] === y.split(' ')[0]
}

const shiftMinutes = (s: ShiftInfo) => toMinutes(s.end) - toMinutes(s.start)

/**
 * Ordinarie (ansvarig, annars den som oftast beställer) om hen jobbar i dag. Annars reserven
 * (inställd, annars nästa som brukar beställa) som jobbar. Annars den som har längst pass på
 * butiken i dag.
 */
export function pickOrderer({ responsible, reserve, regulars, shifts }: OrdererInput): OrdererPick {
  const regular = responsible || regulars[0] || null
  const regularSource = responsible ? 'responsible' : 'regular'

  if (shifts === null) {
    return { name: regular, start: null, end: null, reserve: false, regular, regularOff: false, source: regular ? regularSource : 'none' }
  }

  const onShift = (name: string | null | undefined) => (name ? shifts.find(s => sameName(s.name, name)) : undefined)
  const pick = (shift: ShiftInfo, name: string, source: OrdererPick['source'], isReserve: boolean): OrdererPick => ({
    name, start: shift.start, end: shift.end, reserve: isReserve, regular, regularOff: isReserve && !!regular, source,
  })

  const regularShift = onShift(regular)
  if (regular && regularShift) return pick(regularShift, regular, regularSource, false)

  // Inställd reserv först; utan inställd ansvarig även de andra som brukar beställa
  const backups = [reserve, ...(responsible ? [] : regulars.slice(1))]
    .filter((n): n is string => !!n && !(regular && sameName(n, regular)))
  for (const name of backups) {
    const s = onShift(name)
    if (s) return pick(s, name, 'reserve', true)
  }

  const longest = [...shifts].sort((a, b) =>
    shiftMinutes(b) - shiftMinutes(a) || a.start.localeCompare(b.start) || a.name.localeCompare(b.name, 'sv'))[0]
  if (longest) return pick(longest, longest.name, 'schedule', !!regular)

  return { name: null, start: null, end: null, reserve: false, regular, regularOff: !!regular, source: 'none' }
}

export interface ResponsibleIds { responsibleId: string | null; reserveId: string | null }

/**
 * Ansvarig och reserv för en butik och leverantör: leverantörens egna inställning vinner,
 * annars butikens. Samma person blir aldrig både ansvarig och reserv.
 */
export function responsibleFor(
  location: ResponsibleIds | null | undefined,
  vendor: ResponsibleIds | null | undefined,
  nameOf: (employeeId: string) => string | null | undefined,
): { responsible: string | null; reserve: string | null } {
  const responsibleId = vendor?.responsibleId ?? location?.responsibleId ?? null
  const reserveId = vendor?.reserveId ?? location?.reserveId ?? null
  const responsible = responsibleId ? nameOf(responsibleId) ?? null : null
  const reserve = reserveId && reserveId !== responsibleId ? nameOf(reserveId) ?? null : null
  return { responsible, reserve }
}

export type SchemaMode = 'auto' | 'manual' | 'none'

/** Schema-restaurangen för en butik med inställningen: auto = på namn, manual = vald, none = ingen. */
export function resolveRestaurant<T extends { id: string; name: string }>(
  locationName: string, restaurants: T[], mode: SchemaMode = 'auto', restaurantId: string | null = null,
): T | null {
  if (mode === 'none') return null
  if (mode === 'manual') return restaurants.find(r => r.id === restaurantId) ?? null
  return matchRestaurant(locationName, restaurants)
}

/** Schema-restaurang för en butik: samma namn, annars ett unikt namn som ingår som ord ("Izakai Lund" ↔ "LUND"). */
export function matchRestaurant<T extends { name: string }>(locationName: string, restaurants: T[]): T | null {
  const loc = normalizeName(locationName)
  const exact = restaurants.find(r => normalizeName(r.name) === loc)
  if (exact) return exact
  const words = new Set(loc.split(' '))
  const partial = restaurants.filter(r => {
    const name = normalizeName(r.name)
    return name.split(' ').every(w => words.has(w)) || loc.split(' ').every(w => name.split(' ').includes(w))
  })
  return partial.length === 1 ? partial[0] : null
}

// ── Kolumnerna på tavlan ─────────────────────────────────────────────────────

export type VendorState = 'ordered' | 'waiting' | 'no_order'

export interface VendorStatus {
  vendor: string
  state: VendorState
  expectation: Expectation | null
  /** Dagens ordrar med rader till leverantören */
  orderIds: string[]
  /** Dagens "ingen beställning"-besked, om det finns */
  noOrder: OrderWithDetails | null
  /** Väntas, och tiden den borde ha kommit har passerat ("saknas"). Annars är det bara "väntas". */
  late: boolean
}

/** 'waiting' = inget öppet, men en leverantör väntas senare i dag */
export type ColumnBucket = 'attention' | 'open' | 'waiting' | 'done' | 'empty'

export interface ColumnState {
  locationId: string
  vendors: VendorStatus[]
  handled: number
  total: number
  duplicates: DuplicateGroup[]
  /** Öppna ordrar som inte ligger i en dubblettruta */
  open: OrderWithDetails[]
  waiting: VendorStatus[]
  /** Klara/stoppade ordrar i det hämtade intervallet */
  history: OrderWithDetails[]
  bucket: ColumnBucket
}

const STATE_RANK: Record<VendorState, number> = { ordered: 0, no_order: 1, waiting: 2 }

export interface BuildColumnsInput {
  locationIds: string[]
  orders: OrderWithDetails[]
  expectations: Expectation[]
  /** 'locationId|vendor' som dolts i dag ("Dölj i dag") */
  hiddenGaps: ReadonlySet<string>
  duplicates: DuplicateGroup[]
  today: string
  /** Har beställningen dröjt för länge? (waitingDeadline) Utelämnad = allt som väntas räknas som sent. */
  isLate?: (vendor: string, expectation: Expectation | null) => boolean
}

/**
 * När en väntad beställning börjar saknas: den vanliga tiden (kontrolltiden om ingen finns), men
 * aldrig senare än leverantörens utskick. Efter det går ordern som ett eget, extra utskick.
 */
export const waitingDeadline = (expectation: Expectation | null, checkTime: string, sendTime: string | null): string =>
  [expectation?.usualTime ?? checkTime, sendTime].filter((t): t is string => !!t).sort()[0]

/** Raden under kolumnens ordrar: "Väntas ca 14:21: FDC, Gården Malmö" och "Saknas: Kho". */
export function waitingText(waiting: VendorStatus[]): { late: string; coming: string } {
  const late = waiting.filter(w => w.late).map(w => w.vendor)
  const coming = waiting.filter(w => !w.late)
  const times = new Set(coming.map(w => w.expectation?.usualTime ?? ''))
  const [only] = times
  return {
    late: late.length ? `Saknas: ${late.join(', ')}` : '',
    coming: !coming.length ? ''
      : times.size === 1 ? `Väntas${only ? ` ca ${only}` : ''}: ${coming.map(w => w.vendor).join(', ')}`
      : `Väntas: ${coming.map(w => `${w.vendor}${w.expectation?.usualTime ? ` ${w.expectation.usualTime}` : ''}`).join(', ')}`,
  }
}

export function buildColumns({ locationIds, orders, expectations, hiddenGaps, duplicates, today, isLate = () => true }: BuildColumnsInput): Map<string, ColumnState> {
  const columns = new Map<string, ColumnState>()
  const inDuplicate = new Set(duplicates.flatMap(d => d.orderIds))

  for (const locationId of locationIds) {
    const locOrders = orders.filter(o => o.location_id === locationId && !o.deleted_at)
    const todays = locOrders.filter(o => stockholmDay(o.created_at) === today)
    const statuses = new Map<string, VendorStatus>()
    const status = (vendor: string) => {
      let s = statuses.get(vendor)
      if (!s) {
        s = { vendor, state: 'waiting', expectation: null, orderIds: [], noOrder: null, late: false }
        statuses.set(vendor, s)
      }
      return s
    }

    for (const e of expectations) {
      if (e.locationId === locationId && !hiddenGaps.has(pairKey(locationId, e.vendor))) status(e.vendor).expectation = e
    }
    for (const o of todays) {
      if (o.no_order_vendor) {
        const s = status(o.no_order_vendor)
        s.noOrder = o
        if (s.state !== 'ordered') s.state = 'no_order'
        continue
      }
      const vendors = new Set(o.items.map(effectiveVendor).filter((v): v is string => !!v))
      for (const v of vendors) {
        const s = status(v)
        // En stoppad order räknas som "ingen beställning" — backoffice har tagit ställning
        if (o.status === 'stopped') {
          if (s.state === 'waiting') s.state = 'no_order'
        } else {
          s.state = 'ordered'
          s.orderIds.push(o.id)
        }
      }
    }

    for (const s of statuses.values()) s.late = s.state === 'waiting' && isLate(s.vendor, s.expectation)
    const vendors = [...statuses.values()].sort((a, b) =>
      STATE_RANK[a.state] - STATE_RANK[b.state]
      || (a.expectation?.usualTime ?? '99').localeCompare(b.expectation?.usualTime ?? '99')
      || a.vendor.localeCompare(b.vendor, 'sv'))
    const waiting = vendors.filter(v => v.state === 'waiting')
    const colDuplicates = duplicates.filter(d => d.locationId === locationId)
    const open = locOrders
      .filter(o => o.status === 'pending' && !inDuplicate.has(o.id))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
    const history = locOrders
      .filter(o => o.status !== 'pending')
      .sort((a, b) => b.created_at.localeCompare(a.created_at))

    const bucket: ColumnBucket = colDuplicates.length > 0 || waiting.some(w => w.late) ? 'attention'
      : open.length > 0 ? 'open'
      : waiting.length > 0 ? 'waiting'
      : todays.length > 0 ? 'done'
      : 'empty'

    columns.set(locationId, {
      locationId,
      vendors,
      handled: vendors.length - waiting.length,
      total: vendors.length,
      duplicates: colDuplicates,
      open,
      waiting,
      history,
      bucket,
    })
  }
  return columns
}

const BUCKET_RANK: Record<ColumnBucket, number> = { attention: 0, open: 1, waiting: 2, done: 3, empty: 4 }

/**
 * Dubblett eller saknas först, sedan öppna ordrar, sedan de som väntar på en order, sedan klara. Inom varje grupp gäller
 * den manuella ordningen (dra i kolumnerna). Butiker utan något i dag hamnar i `empty`.
 */
export function sortColumns<T extends { id: string }>(locations: T[], columns: Map<string, ColumnState>): { active: T[]; empty: T[] } {
  const rank = (l: T) => BUCKET_RANK[columns.get(l.id)?.bucket ?? 'empty']
  const sorted = locations
    .map((l, i) => ({ l, i }))
    .sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i)
    .map(x => x.l)
  return {
    active: sorted.filter(l => rank(l) < BUCKET_RANK.empty),
    empty: sorted.filter(l => rank(l) === BUCKET_RANK.empty),
  }
}

// ── Tider ────────────────────────────────────────────────────────────────────

export interface FlowTimes { remind: string; check: string; send: string }

export interface FlowSettings {
  weekday: FlowTimes
  weekend: FlowTimes
  boardOverview: boolean
  remindersEnabled: boolean
  autoSend: boolean
  dryRun: boolean
  /** SMS via 46elks när push saknas eller inte öppnats inom SMS_AFTER_MINUTES */
  smsFallback: boolean
  /** SMS från Macen (Meddelanden), om den är på: SMS-leverantörernas ordrar och personalens påminnelser */
  macSms: boolean
  /** Automatiskt utskick: ordern läggs direkt hos Chefs Culinar (n8n-webhooken) */
  chefsAuto: boolean
  /** Egen text i påminnelserna per språk, null = standardtexten (DEFAULT_REMINDER_TEXTS) */
  reminderTexts: Record<ReminderLanguage, string | null>
}

export const DEFAULT_FLOW_SETTINGS: FlowSettings = {
  weekday: { remind: '10:00', check: '13:00', send: '20:30' },
  weekend: { remind: '10:00', check: '11:30', send: '13:00' },
  boardOverview: true,
  remindersEnabled: false,
  autoSend: false,
  dryRun: true,
  smsFallback: false,
  macSms: false,
  chefsAuto: false,
  reminderTexts: { sv: null, vi: null },
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** Felmeddelande på svenska, eller null om tiderna är giltiga. */
export function validateTimes(t: FlowTimes): string | null {
  if (![t.remind, t.check, t.send].every(x => TIME_RE.test(x))) return 'Ange tiderna som TT:MM.'
  if (!(t.remind < t.check && t.check < t.send)) return 'Tiderna måste ligga i ordning: påminnelse, sedan kontroll, sedan utskick.'
  return null
}

export const timesFor = (settings: FlowSettings, day: string): FlowTimes =>
  isWeekend(day) ? settings.weekend : settings.weekday

export type StepKey = 'remind' | 'check' | 'send'

export interface FlowStep {
  key: StepKey
  time: string
  /** Steget är påslaget (påminnelser resp. automatiskt utskick) */
  enabled: boolean
  /** done = har körts i dag, passed = tiden har passerat utan körning, next = nästa steg */
  state: 'done' | 'passed' | 'next' | 'later'
  minutesLeft: number | null
}

export function flowSteps(settings: FlowSettings, now: Date, doneKeys: ReadonlySet<string> = new Set()): FlowStep[] {
  const times = timesFor(settings, stockholmDay(now))
  const nowMin = toMinutes(stockholmClock(now))
  let nextFound = false
  return (['remind', 'check', 'send'] as const).map(key => {
    const time = times[key]
    const enabled = key === 'send' ? settings.autoSend : settings.remindersEnabled
    const left = toMinutes(time) - nowMin
    let state: FlowStep['state']
    if (doneKeys.has(key)) state = 'done'
    else if (left <= 0) state = 'passed'
    else if (!nextFound) { state = 'next'; nextFound = true }
    else state = 'later'
    return { key, time, enabled, state, minutesLeft: left > 0 ? left : null }
  })
}

// ── Leverantörsvyn ───────────────────────────────────────────────────────────

export interface VendorLine {
  product: string
  unit: string
  total: number
  stores: { name: string; quantity: number }[]
}

/** Alla butikers rader till en leverantör sammanställda per artikel och enhet, störst först. */
export function aggregateVendorLines(locations: LocationItems): VendorLine[] {
  const lines = new Map<string, VendorLine>()
  for (const [store, items] of locations) {
    for (const item of items) {
      const key = `${item.product}|${item.unit}`
      const line = lines.get(key) ?? { product: item.product, unit: item.unit, total: 0, stores: [] }
      line.total += item.quantity
      const existing = line.stores.find(s => s.name === store)
      if (existing) existing.quantity += item.quantity
      else line.stores.push({ name: store, quantity: item.quantity })
      lines.set(key, line)
    }
  }
  return [...lines.values()].sort((a, b) => b.total - a.total || a.product.localeCompare(b.product, 'sv'))
}

// ── Påminnelser (fas 3) ──────────────────────────────────────────────────────
// Används både av appen och av servern (api/_lib/orderFlowRoutes.js via den genererade
// api/_lib/orderFlow.gen.js, se scripts/gen-server-lib.mjs).

/** Ett steg körs från sin tid och så här många minuter framåt, så att ett missat anrop tas igen. */
export const STEP_GRACE_MINUTES = 30
/** SMS skickas om pushen inte har öppnats inom så här många minuter. */
export const SMS_AFTER_MINUTES = 30
/**
 * SMS-reserv via 46elks. Av tills vidare (Tony 2026-12-14: 46elks används inte än). Gäller inte
 * SMS från Macen, som styrs av FlowSettings.macSms: påminnelserna går då som SMS när Macen är på
 * och personen har ett nummer, annars som push.
 */
export const SMS_FALLBACK_AVAILABLE = false

export type ReminderStep = 'remind' | 'check'
/** 'ahead' = dagen före, till ordinarie som är ledig i morgon (planAheadNotices) */
export type ReminderKind = ReminderStep | 'manual' | 'ahead'
export type ReminderRole = 'orderer' | 'responsible' | 'reserve'

export interface DueReminder {
  /** Steget som ska köras nu */
  run: ReminderStep | null
  /** Tidigare steg som hann passera samtidigt; de markeras som överhoppade */
  skip: ReminderStep[]
}

/**
 * Vilket påminnelsesteg som ska köras nu. Ett steg körs högst en gång per dag (`handled`), från
 * sin tid och STEP_GRACE_MINUTES framåt. Ändrades tiderna i dag efter att stegets tid passerat
 * väntar steget till i morgon. Hinner båda stegen bli aktuella körs bara kontrollen, som
 * påminner samma personer och fler.
 */
export function dueReminderStep(
  settings: FlowSettings, now: Date, handled: ReadonlySet<StepKey>, timesChangedAt: Date | string | null = null,
): DueReminder {
  if (!settings.remindersEnabled) return { run: null, skip: [] }
  const today = stockholmDay(now)
  const nowMin = toMinutes(stockholmClock(now))
  const times = timesFor(settings, today)
  const changedMin = timesChangedAt && stockholmDay(timesChangedAt) === today ? toMinutes(stockholmClock(timesChangedAt)) : -1

  const due = (['remind', 'check'] as const).filter(key => {
    const t = toMinutes(times[key])
    return !handled.has(key) && t <= nowMin && nowMin < t + STEP_GRACE_MINUTES && changedMin < t
  })
  if (!due.length) return { run: null, skip: [] }
  return { run: due[due.length - 1], skip: due.slice(0, -1) }
}

/** Steget i order_flow_runs för påminnelsen dagen före */
export const AHEAD_STEP = 'ahead'

/**
 * Ska påminnelsen dagen före köras nu? Den slås på per butik (order_location_settings,
 * migration 059), så steget körs när påminnelser är på och butikerna väljs i aheadNotices.
 * Samma tid som dagens påminnelse, och samma regler som
 * dueReminderStep: en gång per dag, STEP_GRACE_MINUTES framåt, och en tid som ändrats i dag efter
 * att den passerat väntar till i morgon.
 */
export function dueAheadStep(
  settings: FlowSettings, now: Date, handled: ReadonlySet<string>, timesChangedAt: Date | string | null = null,
): boolean {
  if (!settings.remindersEnabled || handled.has(AHEAD_STEP)) return false
  const today = stockholmDay(now)
  const nowMin = toMinutes(stockholmClock(now))
  const t = toMinutes(timesFor(settings, today).remind)
  const changedMin = timesChangedAt && stockholmDay(timesChangedAt) === today ? toMinutes(stockholmClock(timesChangedAt)) : -1
  return t <= nowMin && nowMin < t + STEP_GRACE_MINUTES && changedMin < t
}

export interface ReminderPeople {
  /** Den som beställer i dag enligt pickOrderer */
  orderer: string | null
  /** Ordinarie (ansvarig, annars den som oftast beställer) jobbar inte i dag enligt schemat (pickOrderer) */
  regularOff?: boolean
  /** Inställd ansvarig och reserv (responsibleFor) */
  responsible: string | null
  reserve: string | null
  /** De som brukar beställa, flest ordrar först */
  regulars: string[]
}

export interface ReminderRecipient { name: string; role: ReminderRole }

/**
 * Vem som får en påminnelse. Är ordinarie (ansvarig, utan inställning den som oftast beställer)
 * ledig i dag enligt schemat går allt till reserven (utan inställning: nästa som brukar beställa)
 * och bara till hen, i alla steg. Annars:
 *  - Påminnelsetiden och "Påminn nu": den som beställer i dag.
 *  - Kontrollen: ansvarig, och dagens beställare om det är någon annan.
 * Ledig ordinarie utan reserv: ingen påminns automatiskt och backoffice får en notis
 * (unremindedPairs). "Påminn nu" går då till den som beställer i dag, annars ordinarie: du har
 * själv tryckt.
 */
export function reminderRecipients(kind: ReminderKind, p: ReminderPeople): ReminderRecipient[] {
  const responsible = p.responsible || p.regulars[0] || null
  const reserve = p.reserve || (p.responsible ? null : p.regulars.find(n => !responsible || !sameName(n, responsible)) ?? null)
  if (p.regularOff) {
    if (reserve) return [{ name: reserve, role: 'reserve' }]
    const name = kind === 'manual' ? p.orderer || responsible : null
    return name ? [{ name, role: 'orderer' }] : []
  }
  if (kind !== 'check') {
    const name = p.orderer || responsible
    return name ? [{ name, role: 'orderer' }] : []
  }
  const list: ReminderRecipient[] = []
  const add = (name: string | null, role: ReminderRole) => {
    if (name && !list.some(r => sameName(r.name, name))) list.push({ name, role })
  }
  add(responsible, 'responsible')
  add(p.orderer, 'orderer')
  return list
}

export interface UnremindedPair {
  locationId: string
  vendor: string
  /** Ordinarie (inställd ansvarig, annars den som oftast beställer), eller null om ingen finns */
  responsible: string | null
  /** Ordinarie är ledig i dag enligt schemat */
  regularOff: boolean
}

/** Det som saknas men som ingen påminns om: ansvarig är ledig och ingen reserv finns, eller ingen är vald. */
export function unremindedPairs(
  kind: ReminderKind,
  waiting: { locationId: string; vendor: string }[],
  peopleFor: (locationId: string, vendor: string) => ReminderPeople,
): UnremindedPair[] {
  return waiting.flatMap(w => {
    const p = peopleFor(w.locationId, w.vendor)
    if (reminderRecipients(kind, p).length) return []
    return [{ ...w, responsible: p.responsible || p.regulars[0] || null, regularOff: !!p.regularOff }]
  })
}

/** Notisen till backoffice om det ingen påminns om, en rad per butik och orsak. Null om inget finns. */
export function unremindedSummary(
  pairs: UnremindedPair[], locationName: (locationId: string) => string,
): { title: string; body: string } | null {
  if (!pairs.length) return null
  const why = (p: UnremindedPair) => !p.responsible ? 'ingen ansvarig är vald'
    : p.regularOff ? `${firstNameOf(p.responsible)} är ledig och ingen reserv finns`
    : `${firstNameOf(p.responsible)} går inte att nå`
  const lines = new Map<string, { head: string; vendors: string[] }>()
  for (const p of pairs) {
    const key = `${p.locationId}|${why(p)}`
    const line = lines.get(key) ?? { head: `${locationName(p.locationId)} (${why(p)})`, vendors: [] }
    if (!line.vendors.includes(p.vendor)) line.vendors.push(p.vendor)
    lines.set(key, line)
  }
  return {
    title: pairs.length === 1 ? 'En beställning saknas och ingen påminns' : `${pairs.length} beställningar saknas och ingen påminns`,
    body: [...lines.values()].map(l => `${l.head}: ${joinSwedish(l.vendors.sort((a, b) => a.localeCompare(b, 'sv')))}`).join('\n'),
  }
}

/**
 * Det som väntas och saknas, men bara för leverantörerna med "Påminn personalen" på
 * (vendors.remind_staff, migration 053). De andra syns som saknade på tavlan utan att någon får
 * en påminnelse. En leverantör som inte finns i listan räknas som av.
 */
export function remindedOnly<T extends { vendor: string }>(
  waiting: T[], vendors: { name: string; remind_staff?: boolean | null }[],
): T[] {
  const on = new Set(vendors.filter(v => v.remind_staff).map(v => v.name))
  return waiting.filter(w => on.has(w.vendor))
}

export interface ReminderNotice {
  locationId: string
  recipient: string
  /** En rad per leverantör: mottagarens roll kan skilja (egen ansvarig per leverantör) */
  items: { vendor: string; role: ReminderRole }[]
}

/**
 * En notis per mottagare och butik, med alla leverantörer som väntar där. `peopleFor` ger
 * personerna för ett par (butikens och leverantörens inställningar, schemat).
 */
export function planReminderNotices(
  kind: ReminderKind,
  waiting: { locationId: string; vendor: string }[],
  peopleFor: (locationId: string, vendor: string) => ReminderPeople,
): ReminderNotice[] {
  const notices: ReminderNotice[] = []
  for (const { locationId, vendor } of waiting) {
    for (const r of reminderRecipients(kind, peopleFor(locationId, vendor))) {
      let n = notices.find(x => x.locationId === locationId && normalizeName(x.recipient) === normalizeName(r.name))
      if (!n) {
        n = { locationId, recipient: r.name, items: [] }
        notices.push(n)
      }
      if (!n.items.some(i => i.vendor === vendor)) n.items.push({ vendor, role: r.role })
    }
  }
  for (const n of notices) n.items.sort((a, b) => a.vendor.localeCompare(b.vendor, 'sv'))
  return notices
}

export interface AheadInput {
  /** Det som väntas i morgon (resolveExpectations för morgondagen, bara leverantörer som påminner) */
  tomorrow: { locationId: string; vendor: string }[]
  /** Par (pairKey) som väntas i dag, eller redan har en order i dag */
  today: ReadonlySet<string>
  /** Ordinarie för paret: inställd ansvarig, annars den som oftast beställer */
  regularFor: (locationId: string, vendor: string) => string | null
  /** Butikens pass i dag och i morgon; null = butiken finns inte i schemat */
  shiftsToday: (locationId: string) => ShiftInfo[] | null
  shiftsTomorrow: (locationId: string) => ShiftInfo[] | null
}

/**
 * Påminnelsen dagen före: ordinarie jobbar i dag men inte i morgon, och i morgon väntas en
 * beställning. Hen får veta det i dag och kan lägga den direkt. En notis per person och butik.
 *
 * Ingen notis när schemat inte säger något säkert (butiken saknas i schemat, eller morgondagen
 * har inga pass inlagda), eller när leverantören väntas eller redan är beställd i dag: då är
 * dagens order just dagens.
 */
export function planAheadNotices({ tomorrow, today, regularFor, shiftsToday, shiftsTomorrow }: AheadInput): ReminderNotice[] {
  const notices: ReminderNotice[] = []
  for (const { locationId, vendor } of tomorrow) {
    if (today.has(pairKey(locationId, vendor))) continue
    const regular = regularFor(locationId, vendor)
    const now = shiftsToday(locationId)
    const next = shiftsTomorrow(locationId)
    if (!regular || !now || !next?.length) continue
    if (!now.some(s => sameName(s.name, regular)) || next.some(s => sameName(s.name, regular))) continue
    let n = notices.find(x => x.locationId === locationId && normalizeName(x.recipient) === normalizeName(regular))
    if (!n) {
      n = { locationId, recipient: regular, items: [] }
      notices.push(n)
    }
    if (!n.items.some(i => i.vendor === vendor)) n.items.push({ vendor, role: 'responsible' })
  }
  for (const n of notices) n.items.sort((a, b) => a.vendor.localeCompare(b.vendor, 'sv'))
  return notices
}

/**
 * Par som redan är beställda i förväg: i går fick ordinarie påminnelsen dagen före (`aheadRows`
 * = gårdagens rader i order_reminders med steget 'ahead'), och samma dag lades en order till
 * leverantören. De räknas inte som saknade i dag, så reserven får ingen påminnelse.
 */
export function orderedAhead(
  aheadRows: { location_id: string; vendor: string }[],
  orders: {
    location_id: string; created_at: string; status: string; deleted_at?: string | null
    items: { vendor_override?: string | null; product?: { vendor?: string | null } | null }[]
  }[],
  today: string,
): Set<string> {
  const yesterday = addDays(today, -1)
  const covered = new Set<string>()
  for (const r of aheadRows) {
    const hit = orders.some(o => o.location_id === r.location_id && !o.deleted_at && o.status !== 'stopped'
      && stockholmDay(o.created_at) === yesterday && o.items.some(i => (i.vendor_override ?? i.product?.vendor ?? null) === r.vendor))
    if (hit) covered.add(pairKey(r.location_id, r.vendor))
  }
  return covered
}

function joinNames(list: string[], and: string): string {
  if (list.length <= 1) return list[0] ?? ''
  return `${list.slice(0, -1).join(', ')} ${and} ${list[list.length - 1]}`
}

/** "Kho", "Kho och Tingstad", "Kho, Tingstad och FDC" */
export const joinSwedish = (list: string[]): string => joinNames(list, 'och')

const firstNameOf = (name: string) => name.trim().split(/\s+/)[0]

/** Språket i personens påminnelser (employee_contacts.language, migration 051) */
export type ReminderLanguage = 'sv' | 'vi'

/** Knappen "Ingen beställning" på beställningssidan finns bara för den här leverantören (NoOrderButton) */
export const NO_ORDER_BUTTON_VENDOR = 'Kho'

/** Längsta texten "Påminn nu" tar emot (länken kommer till) */
export const REMINDER_TEXT_MAX = 500

/**
 * Klockslaget att beställa före: den tidigaste utskickstiden av leverantörernas. null när det
 * automatiska utskicket är av eller tiden redan har gått, då nämner påminnelsen ingen tid.
 */
export function reminderDeadline(settings: FlowSettings, vendors: VendorSendTimes[], now: Date): string | null {
  if (!settings.autoSend || settings.dryRun || !vendors.length) return null
  const day = stockholmDay(now)
  const first = vendors.map(v => sendTimeFor(settings, v, day)).sort()[0]
  return first > stockholmClock(now) ? first : null
}

/** Fälten som fylls i när påminnelsen skickas. Samma namn i alla språk. */
export const REMINDER_FIELDS = [
  { field: '{namn}', label: 'Namn' },
  { field: '{leverantör}', label: 'Leverantör' },
  { field: '{butik}', label: 'Butik' },
  { field: '{när}', label: 'Senaste tid' },
  { field: '{ingen}', label: 'Ingen beställning' },
] as const

/** Längsta texten som går att spara i Settings (samma gräns i databasen, migration 052) */
export const REMINDER_TEMPLATE_MAX = 300

/** Standardtexterna, som går att ändra i Settings → Beställningsflöde */
export const DEFAULT_REMINDER_TEXTS: Record<ReminderLanguage, string> = {
  sv: 'Hej {namn}! {leverantör} saknas i dag. Beställ {när} {ingen}.',
  vi: 'Hej {namn}! Hôm nay chưa có đơn cho {leverantör}. Đặt {när} {ingen}.',
}

/** Standardtexten vid kontrollen. En egen text gäller både påminnelsen och kontrollen. */
const DEFAULT_CHECK_TEXTS: Record<ReminderLanguage, string> = {
  sv: 'Hej {namn}! {leverantör} saknas fortfarande i dag. Beställ {när} {ingen}.',
  vi: 'Hej {namn}! Hôm nay vẫn chưa có đơn cho {leverantör}. Đặt {när} {ingen}.',
}

/** Texten dagen före (planAheadNotices). Den egna texten i Settings gäller inte här. */
export const AHEAD_REMINDER_TEXTS: Record<ReminderLanguage, string> = {
  sv: 'Hej {namn}! Du jobbar inte i morgon, men {leverantör} ska beställas i morgon. Lägg beställningen redan i dag.',
  vi: 'Hej {namn}! Ngày mai bạn không đi làm, nhưng ngày mai cần đặt hàng {leverantör}. Hãy đặt luôn trong hôm nay.',
}

const normalizeField = (field: string) => field.normalize('NFC').toLowerCase()

/** Varför en text inte går att spara, på svenska, eller null om den är bra. */
export function reminderTemplateProblem(template: string): string | null {
  const text = template.trim()
  if (!text) return 'Skriv en text.'
  if (text.length > REMINDER_TEMPLATE_MAX) return `Texten får vara högst ${REMINDER_TEMPLATE_MAX} tecken.`
  const known = new Set<string>(REMINDER_FIELDS.map(f => f.field))
  const unknown = (text.match(/\{[^{}]*\}/g) ?? []).find(f => !known.has(normalizeField(f)))
  return unknown ? `${unknown} finns inte. Använd knapparna ovanför texten.` : null
}

export interface ReminderTextParams {
  kind: ReminderKind
  vendors: string[]
  recipient: string | null
  locationName: string
  language: ReminderLanguage
  /** Se reminderDeadline */
  deadline: string | null
  /** FlowSettings.reminderTexts */
  texts: Record<ReminderLanguage, string | null>
}

/**
 * Påminnelsens text, utan länk: samma i "Påminn nu", i SMS:et och i notisen. Fälten i texten fylls
 * i, och ett fält som inte gäller (inget namn, ingen "Ingen beställning"-knapp) försvinner tillsammans
 * med mellanslaget framför. Knappnamnet står på svenska i båda språken, som på beställningssidan.
 */
export function reminderText({ kind, vendors, recipient, locationName, language, deadline, texts }: ReminderTextParams): string {
  const vi = language === 'vi'
  const canSkip = vendors.length === 1 && vendors[0] === NO_ORDER_BUTTON_VENDOR
  const values: Record<string, string> = {
    '{namn}': recipient ? firstNameOf(recipient) : '',
    '{leverantör}': vi ? joinNames(vendors, 'và') : joinSwedish(vendors),
    '{butik}': locationName,
    '{när}': deadline ? `${vi ? 'trước' : 'före'} ${deadline}` : vi ? 'ngay' : 'nu',
    '{ingen}': canSkip ? `${vi ? 'hoặc bấm' : 'eller tryck'} "Ingen beställning"` : '',
  }
  const template = kind === 'ahead'
    ? AHEAD_REMINDER_TEXTS[language]
    : texts[language] ?? (kind === 'check' ? DEFAULT_CHECK_TEXTS : DEFAULT_REMINDER_TEXTS)[language]
  return template.replace(/([ \t]*)(\{[^{}]*\})/g, (all, space: string, field: string) => {
    const value = values[normalizeField(field)]
    if (value === undefined) return all
    return value && space + value
  }).trim()
}

/** Rubriken i notisen. Texten under är reminderText. */
export const reminderTitle = (kind: ReminderKind, locationName: string): string =>
  kind === 'check' ? `Saknas fortfarande · ${locationName}`
    : kind === 'ahead' ? `Beställ redan i dag · ${locationName}`
    : `Dags att beställa · ${locationName}`

/** SMS:et: texten och länken på egen rad. */
export const reminderSms = (text: string, url: string): string => `${text.trim()}\n${url}`

/** Texten ur ett SMS från reminderSms, utan länken (när SMS:et inte gick och blir en notis). */
export const reminderTextFromSms = (body: string): string => body.replace(/\s*https?:\/\/\S+\s*$/, '').trim()

/** Det som behövs av en påminnelse (deliverNotice på servern) för att säga varför den inte gick fram */
export interface DeliveredNotice {
  location: string
  recipient: string
  vendors: string[]
  status?: string
  phone: boolean
  macOff: boolean
}

/**
 * Notisen till backoffice om påminnelser som ingen fick, eller null om alla är skickade (eller
 * väntar på Macen). Samma orsak för alla sägs en gång i rubriken, annars efter varje namn.
 */
export function missedReminders(notices: DeliveredNotice[]): { title: string; body: string } | null {
  const missed = notices.filter(n => n.status === 'no_contact' || n.status === 'failed')
  if (!missed.length) return null
  const why = (n: DeliveredNotice) => {
    if (n.macOff) return 'Macen är av'
    if (n.status === 'failed') return 'gick inte fram'
    return n.phone ? 'notiser saknas' : 'nummer och notiser saknas'
  }
  const reasons = [...new Set(missed.map(why))]
  const who = (n: DeliveredNotice) => `${firstNameOf(n.recipient)} · ${n.location}: ${joinSwedish(n.vendors)}`
  const title = missed.length === 1 ? 'En påminnelse gick inte iväg' : `${missed.length} påminnelser gick inte iväg`
  return reasons.length === 1
    ? { title: `${title} (${reasons[0]})`, body: missed.map(who).join('\n') }
    : { title, body: missed.map(n => `${who(n)} (${why(n)})`).join('\n') }
}

export interface ReminderLinkParams {
  vendors: string[]
  employeeId: string | null
  token: string | null
}

/** Länken i påminnelsen: butikens beställningssida med leverantörerna, personen och notisens token. */
export function reminderPath(locationName: string, { vendors, employeeId, token }: ReminderLinkParams): string {
  const q = new URLSearchParams()
  if (vendors.length) q.set('leverantor', vendors.join(','))
  if (employeeId) q.set('anstalld', employeeId)
  if (token) q.set('paminn', token)
  const qs = q.toString()
  return `/order/${toSlug(locationName)}${qs ? `?${qs}` : ''}`
}

export function parseReminderParams(search: string): ReminderLinkParams {
  const q = new URLSearchParams(search)
  const vendors = (q.get('leverantor') ?? '').split(',').map(v => v.trim()).filter(Boolean)
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const employeeId = q.get('anstalld')
  const token = q.get('paminn')
  return {
    vendors,
    employeeId: employeeId && uuid.test(employeeId) ? employeeId : null,
    token: token && uuid.test(token) ? token : null,
  }
}

/** Mobilnummer som +46…; svenska nummer får landskod. null om det inte ser ut som ett nummer. */
export function toE164(phone: string | null | undefined): string | null {
  if (!phone) return null
  const raw = phone.trim().replace(/[\s\-().]/g, '')
  let digits: string
  if (raw.startsWith('+')) digits = raw.slice(1)
  else if (raw.startsWith('00')) digits = raw.slice(2)
  else if (raw.startsWith('0')) digits = `46${raw.slice(1)}`
  else if (raw.startsWith('46')) digits = raw
  else return null
  if (!/^\d+$/.test(digits)) return null
  // Svenska nummer: 46 + 7–9 siffror (utan nolla). Andra länder: 8–15 siffror totalt.
  if (digits.startsWith('46')) {
    const national = digits.slice(2)
    if (national.startsWith('0') || national.length < 7 || national.length > 9) return null
  } else if (digits.length < 8 || digits.length > 15) return null
  return `+${digits}`
}

/** Hela namnet först, annars ett förnamn som bara en av personerna har. */
export function findByName<T extends { name: string }>(name: string | null | undefined, people: T[]): T | null {
  if (!name) return null
  const n = normalizeName(name)
  if (!n) return null
  const exact = people.filter(p => normalizeName(p.name) === n)
  if (exact.length) return exact[0]
  const first = n.split(' ')[0]
  const byFirst = people.filter(p => normalizeName(p.name).split(' ')[0] === first)
  return byFirst.length === 1 ? byFirst[0] : null
}

export interface SentReminderRow {
  token: string
  location_id: string
  vendor: string
  channel: 'push' | 'sms' | 'none'
  status: 'sent' | 'failed' | 'no_contact'
  sent_at: string
  opened_at: string | null
  sms_at: string | null
}

/**
 * Notiser (token) som ska få SMS nu: skickade som push, inte öppnade, inget SMS än, äldre än
 * SMS_AFTER_MINUTES, och minst en av leverantörerna väntar fortfarande. Ger de väntande per token.
 */
export function smsFallbackDue(
  rows: SentReminderRow[], now: Date, stillWaiting: (locationId: string, vendor: string) => boolean,
  afterMinutes = SMS_AFTER_MINUTES,
): Map<string, string[]> {
  const byToken = new Map<string, SentReminderRow[]>()
  for (const r of rows) byToken.set(r.token, [...(byToken.get(r.token) ?? []), r])
  const cutoff = now.getTime() - afterMinutes * 60_000
  const due = new Map<string, string[]>()
  for (const [token, list] of byToken) {
    const pushed = list.every(r => r.channel === 'push' && r.status === 'sent')
    const untouched = list.every(r => !r.opened_at && !r.sms_at)
    const old = list.every(r => new Date(r.sent_at).getTime() <= cutoff)
    if (!pushed || !untouched || !old) continue
    const vendors = list.filter(r => stillWaiting(r.location_id, r.vendor)).map(r => r.vendor)
    if (vendors.length) due.set(token, vendors)
  }
  return due
}

// ── Automatiskt utskick (fas 4) ──────────────────────────────────────────────
// Vid utskickstiden mailas öppna ordrar till leverantören på samma sätt som Order-knappen gör
// (orderEmail + edge-funktionen send-email). SMS går via Macen och Chefs Culinar via n8n när de
// brytarna är på. Tingstad och Chefs
// Culinar skickas för hand. Används av tavlan (vad som kommer att hända) och av servern (gör det).

export { orderEmail } from './orderEmail'
export { groupAutoSends, autoSendMessage } from './autoSendMessage'
export { chefsErrorIsUnclear, chefsOrder, readChefsResponse } from './chefsOrder'
export type { OrderEmail, EmailItem, EmailVendor } from './orderEmail'
export { flagOrders, HISTORY_SIZE } from './qtyAnomaly'
export { extraOrderNotes, findRepeats } from './repeatOrder'

/** Ögonblicket då klockan i Stockholm visar `time` ('HH:MM') på `day` ('YYYY-MM-DD'). */
export function stockholmInstant(day: string, time: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const wanted = Date.UTC(y, m - 1, d, h, mi)
  let t = wanted
  // Två varv räcker även kring sommartidsbytet
  for (let i = 0; i < 2; i++) {
    const [ly, lm, ld] = stockholmDay(new Date(t)).split('-').map(Number)
    const [lh, lmi] = stockholmClock(new Date(t)).split(':').map(Number)
    t += wanted - Date.UTC(ly, lm - 1, ld, lh, lmi)
  }
  return new Date(t)
}

/** Leverantörens egna utskickstider (vendors, migration 048). Tom = den vanliga tiden. */
export interface VendorSendTimes {
  id?: string
  name: string
  send_weekday?: string | null
  send_weekend?: string | null
  /** När tiden senast ändrades (sätts av databasen) */
  send_changed_at?: string | null
  /** Sista tid för dagen (migration 056): det som kommit efter utskicket skickas samlat då */
  last_weekday?: string | null
  last_weekend?: string | null
  /** Skicka varje sen order för sig efter så här många minuter; null = av */
  extra_minutes?: number | null
  /** Avvikande dagar: leverantörens tider en enstaka dag, härledda ur butikernas avvikelser (withDayOverrides) */
  day_overrides?: VendorDayOverride[] | null
}

/** Leverantörens tider en enstaka dag */
export interface VendorDayOverride {
  /** YYYY-MM-DD */
  day: string
  /** Utskickstid den dagen; null = som vanligt */
  send_time?: string | null
  /** Sista tid den dagen; null = som vanligt */
  last_time?: string | null
  updated_at?: string | null
}

/**
 * En avvikande dag för en butik och en leverantör (order_day_overrides, migration 058):
 * 'none' = ingen beställning den dagen, 'order' = beställ den dagen, senast `order_by`.
 */
export interface LocationDayOverride {
  id?: string
  location_id: string
  /** Leverantörens namn */
  vendor: string
  /** YYYY-MM-DD */
  day: string
  kind: 'none' | 'order'
  /** HH:MM, bara för 'order'. null = leverantörens vanliga tid (flyttad från en stängd dag) */
  order_by: string | null
  updated_at?: string | null
}

/** "senast 11:00" / "ingen beställning" */
export const locationOverrideText = (o: Pick<LocationDayOverride, 'kind' | 'order_by'>): string =>
  o.kind === 'none' ? 'ingen beställning' : `senast ${o.order_by}`

/**
 * Leverantörerna med dagens avvikande tider: har en butik "beställ senast 11:00" en dag går hela
 * leverantörens utskick 11:00 den dagen (den tidigaste tiden om flera butiker har var sin).
 * Det som kommer senare den dagen följer leverantörens regel för sena ordrar.
 */
export function withDayOverrides<T extends VendorSendTimes>(vendors: T[], overrides: LocationDayOverride[]): T[] {
  const byVendor = new Map<string, Map<string, VendorDayOverride>>()
  for (const o of overrides) {
    if (o.kind !== 'order' || !o.order_by) continue
    const days = byVendor.get(o.vendor) ?? new Map<string, VendorDayOverride>()
    const cur = days.get(o.day)
    days.set(o.day, {
      day: o.day,
      send_time: cur?.send_time && cur.send_time < o.order_by ? cur.send_time : o.order_by,
      updated_at: [cur?.updated_at, o.updated_at].filter((x): x is string => !!x).sort().pop() ?? null,
    })
    byVendor.set(o.vendor, days)
  }
  return vendors.map(v => ({ ...v, day_overrides: [...(byVendor.get(v.name)?.values() ?? [])] }))
}

/**
 * Leverantörens sista tid den dagen, eller null om ingen är satt. En avvikande dag kan ha sin
 * egen; flyttas bara utskicket den dagen förbi den vanliga sista tiden gäller ingen sista tid.
 */
export function lastTimeFor(vendor: VendorSendTimes | null | undefined, day: string): string | null {
  const o = dayOverride(vendor, day)
  if (o?.last_time) return o.last_time
  const usual = (isWeekend(day) ? vendor?.last_weekend : vendor?.last_weekday) || null
  return usual && o?.send_time && usual <= o.send_time ? null : usual
}

/** Gränserna för "skicka efter X minuter" (samma i databasen, migration 056) */
export const EXTRA_MINUTES_MIN = 5
export const EXTRA_MINUTES_MAX = 240

/** Vad som händer med ordrar efter utskicket: "samlat 17:30 · helg 15:00", "efter 10 min", "nästa dag" */
export function lateRuleText(v: VendorSendTimes): string {
  const last = v.last_weekday && v.last_weekend
    ? (v.last_weekday === v.last_weekend ? v.last_weekday : `${v.last_weekday} · helg ${v.last_weekend}`)
    : v.last_weekday ? `${v.last_weekday} vardag` : v.last_weekend ? `${v.last_weekend} helg` : null
  if (v.extra_minutes != null) return `efter ${v.extra_minutes} min${last ? `, till ${last}` : ''}`
  return last ? `samlat ${last}` : 'nästa dag'
}

/** Leverantörens egen utskickstid den dagen (en avvikande dag vinner), eller null om den vanliga gäller. */
export const ownSendTime = (vendor: VendorSendTimes | null | undefined, day: string): string | null =>
  dayOverride(vendor, day)?.send_time || (isWeekend(day) ? vendor?.send_weekend : vendor?.send_weekday) || null

/** "14:00 · helg 11:00", "14:00 vardag", eller null när den vanliga tiden gäller alla dagar. */
export function ownTimesText(v: VendorSendTimes): string | null {
  if (v.send_weekday && v.send_weekend) return v.send_weekday === v.send_weekend ? v.send_weekday : `${v.send_weekday} · helg ${v.send_weekend}`
  if (v.send_weekday) return `${v.send_weekday} vardag`
  if (v.send_weekend) return `${v.send_weekend} helg`
  return null
}

/** Klockslaget då leverantörens ordrar skickas den dagen. */
export const sendTimeFor = (settings: FlowSettings, vendor: VendorSendTimes | null | undefined, day: string): string =>
  ownSendTime(vendor, day) ?? timesFor(settings, day).send

/**
 * Steget i order_flow_runs som skickar leverantören den dagen: 'send' för alla med vanlig tid,
 * 'send:<id>' för den som har en egen. Varje steg körs högst en gång per dag.
 */
export const sendStepKey = (vendor: VendorSendTimes | null | undefined, day: string): string =>
  vendor?.id && ownSendTime(vendor, day) ? `send:${vendor.id}` : 'send'

/**
 * Dagens utskick tar ordrar lagda sedan gårdagens utskickstid. Har leverantören en egen tid gäller
 * den tidigaste av den egna och den vanliga: då faller inget bort dagen efter att tiden flyttats.
 * (Det som redan var med i gårdagens utskick sorteras bort med `handled` i planAutoSend.)
 */
export function autoSendWindowStart(settings: FlowSettings, day: string, vendor?: VendorSendTimes | null): Date {
  const prev = addDays(day, -1)
  const usual = timesFor(settings, prev).send
  const own = ownSendTime(vendor, prev)
  return stockholmInstant(prev, own && own < usual ? own : usual)
}

/**
 * Läget för ett utskick i dag. 'due' = ska köras nu: från utskickstiden och STEP_GRACE_MINUTES
 * framåt, högst en gång per dag. 'passed' = tiden gick förbi utan utskick, t.ex. för att den
 * flyttades i dag till ett klockslag som redan passerat; då väntar utskicket till i morgon.
 */
export type SendPhase = 'later' | 'due' | 'passed' | 'ran'

function sendPhase(time: string, now: Date, ran: boolean, changedAt: Date | string | null | undefined): SendPhase {
  if (ran) return 'ran'
  const nowMin = toMinutes(stockholmClock(now))
  const t = toMinutes(time)
  if (nowMin < t) return 'later'
  const changedMin = changedAt && stockholmDay(changedAt) === stockholmDay(now) ? toMinutes(stockholmClock(changedAt)) : -1
  return nowMin < t + STEP_GRACE_MINUTES && changedMin < t ? 'due' : 'passed'
}

/** Läget för leverantörens utskick i dag (eget steg eller det vanliga). */
export function vendorSendPhase(
  settings: FlowSettings, vendor: VendorSendTimes | null | undefined, now: Date, handled: ReadonlySet<string>,
  timesChangedAt: Date | string | null = null,
): SendPhase {
  const today = stockholmDay(now)
  const own = ownSendTime(vendor, today)
  // Tiden kan ha flyttats i dag på leverantören eller som en avvikande dag: den senaste ändringen gäller
  const o = dayOverride(vendor, today)
  const changed = [vendor?.send_changed_at, o?.send_time ? o.updated_at : null]
    .filter((x): x is string => !!x).sort().pop() ?? null
  return sendPhase(own ?? timesFor(settings, today).send, now, handled.has(sendStepKey(vendor, today)),
    own ? changed : timesChangedAt)
}

/** Ska det vanliga utskicket (alla utan egen tid) köras nu? */
export function dueSendStep(
  settings: FlowSettings, now: Date, handled: ReadonlySet<string>, timesChangedAt: Date | string | null = null,
): boolean {
  return settings.autoSend && vendorSendPhase(settings, null, now, handled, timesChangedAt) === 'due'
}

export interface DueSends {
  /** Stegen att markera i order_flow_runs: 'send' och/eller 'send:<id>' */
  steps: string[]
  /** Leverantörer vars egen tid är inne */
  vendors: string[]
  /** Det vanliga utskicket är inne */
  main: boolean
}

/** Alla utskick som ska köras nu: det vanliga och leverantörer med egen tid. */
export function dueSends(
  settings: FlowSettings, now: Date, handled: ReadonlySet<string>, timesChangedAt: Date | string | null,
  vendors: VendorSendTimes[],
): DueSends {
  if (!settings.autoSend) return { steps: [], vendors: [], main: false }
  const today = stockholmDay(now)
  const own = vendors.filter(v => v.id && ownSendTime(v, today) && vendorSendPhase(settings, v, now, handled) === 'due')
  const main = dueSendStep(settings, now, handled, timesChangedAt)
  return {
    steps: [...(main ? ['send'] : []), ...own.map(v => sendStepKey(v, today))],
    vendors: own.map(v => v.name),
    main,
  }
}

/**
 * Är leverantören med i utskicket som körs nu? `steps` är stegen som det här anropet fick låsa.
 * En leverantör med egen tid i dag går aldrig med i det vanliga utskicket.
 */
export const inSendRun = (steps: readonly string[], vendor: VendorSendTimes | null | undefined, day: string): boolean =>
  steps.includes(sendStepKey(vendor, day))

export type AutoHoldReason = 'duplicate' | 'qty' | 'repeat' | 'sms' | 'no_email' | 'choose' | 'special' | 'mac_off' | 'no_customer' | 'no_article' | 'no_time' | 'tried'

/** Kort förklaring på kortet: "För hand: Kho (skickas via SMS)" */
export const AUTO_HOLD_TEXT: Record<AutoHoldReason, string> = {
  duplicate: 'dubblett',
  qty: 'ovanligt antal',
  repeat: 'samma varor redan skickade i dag',
  sms: 'skickas via SMS',
  no_email: 'ingen e-post',
  choose: 'ingen tidigare e-post',
  special: 'egen beställningsväg',
  mac_off: 'Macen var av, SMS:et skickades inte',
  no_customer: 'butiken saknar kundnummer',
  no_article: 'en vara saknar artikelnummer',
  no_time: 'hann inte skickas',
  tried: 'redan provad för hand, kolla hos leverantören',
}

/** mail, SMS från Macen, eller beställning direkt hos Chefs Culinar */
export type SendChannel = 'email' | 'sms' | 'chefs'

export interface AutoVendorInfo extends VendorSendTimes {
  contacts?: { type: string; value: string; label?: string | null }[] | null
  email?: string | null
  phone?: string | null
  use_chefsculinar?: boolean | null
}

export interface LastSend {
  vendor_name: string
  channel: 'email' | 'sms' | string
  contact_value: string
}

export type AutoRoute =
  | { kind: 'email'; email: string; label: string | null }
  | { kind: 'sms'; phone: string; label: string | null }
  /** Beställs hos Chefs Culinar på butikens kundnummer (bara när chefsAuto är på) */
  | { kind: 'chefs' }
  | { kind: 'hold'; reason: Exclude<AutoHoldReason, 'duplicate' | 'qty' | 'repeat' | 'mac_off'> }

const normEmail = (s: string) => s.trim().toLowerCase()

/** "+46 70-123 45 67", "070-123 45 67" och "0046701234567" blir samma nummer */
export function normPhone(s: string): string {
  const p = s.replace(/[^\d+]/g, '')
  if (p.startsWith('00')) return `+${p.slice(2)}`
  if (p.startsWith('0')) return `+46${p.slice(1)}`
  if (p.startsWith('46')) return `+${p}`
  return p
}

/**
 * Hur når utskicket leverantören? Samma väg som den senaste ordern för hand: senast via e-post →
 * samma adress igen, senast via SMS → SMS till samma nummer (går bara när SMS via Macen är
 * påslaget, annars för hand; se planAutoSend). Utan historik bara mail, och bara om leverantören
 * har exakt en e-postadress och inget telefonnummer. Chefs Culinar beställs direkt hos dem (går
 * bara när brytaren är på). Tingstad har ett eget flöde (granskning, betalning): alltid för hand.
 */
export function autoSendRoute(vendor: AutoVendorInfo | null | undefined, last: LastSend | null | undefined): AutoRoute {
  const name = (vendor?.name ?? last?.vendor_name ?? '').toLowerCase().replace(/[\s-]/g, '')
  if (isChefsVendor(name)) return { kind: 'chefs' }
  if (name.includes('tingstad') || vendor?.use_chefsculinar) return { kind: 'hold', reason: 'special' }

  const contacts = Array.isArray(vendor?.contacts) && vendor.contacts.length
    ? vendor.contacts.filter(c => c && typeof c.value === 'string' && c.value.trim())
    : [
        ...(vendor?.email ? [{ type: 'email', value: vendor.email, label: null }] : []),
        ...(vendor?.phone ? [{ type: 'phone', value: vendor.phone, label: null }] : []),
      ]
  const emails = contacts.filter(c => c.type === 'email')
  const phones = contacts.filter(c => c.type === 'phone')
  if (last && last.channel === 'sms') {
    const same = phones.find(p => normPhone(p.value) === normPhone(last.contact_value))
    return same ? { kind: 'sms', phone: same.value.trim(), label: same.label?.trim() || null } : { kind: 'hold', reason: 'sms' }
  }
  if (!emails.length) return { kind: 'hold', reason: 'no_email' }
  if (last && last.channel !== 'email') return { kind: 'hold', reason: 'sms' }

  if (last) {
    const same = emails.find(e => normEmail(e.value) === normEmail(last.contact_value))
    if (same) return { kind: 'email', email: same.value.trim(), label: same.label?.trim() || null }
  }
  if (emails.length === 1 && (phones.length === 0 || last)) {
    return { kind: 'email', email: emails[0].value.trim(), label: emails[0].label?.trim() || null }
  }
  return { kind: 'hold', reason: 'choose' }
}

export interface AutoSendDecision {
  orderId: string
  locationId: string
  vendor: string
  action: 'send' | 'hold'
  reason: AutoHoldReason | null
  /** Hur det skickas */
  channel: SendChannel | null
  /** E-postadressen, telefonnumret eller kundnumret hos Chefs Culinar */
  contact: string | null
  contactLabel: string | null
}

export interface AutoSendInput {
  orders: OrderWithDetails[]
  /** Ordrar lagda före det här ögonblicket är inte med (autoSendWindowStart), per leverantör */
  since: Date | ((vendor: string) => Date)
  /** Bara de här leverantörerna (egna utskickstider). Utelämnad = alla. */
  include?: (vendor: string) => boolean
  /** `${orderId}|${vendor}` som redan varit med i ett utskick: skickas aldrig en gång till */
  handled?: ReadonlySet<string>
  duplicates: DuplicateGroup[]
  /** `${orderId}|${vendor}` med varningen "Ovanligt antal" */
  qtyFlagged: ReadonlySet<string>
  vendors: AutoVendorInfo[]
  lastSends: LastSend[]
  /** SMS via Macen påslaget (FlowSettings.macSms). Av: SMS-leverantörer hålls kvar för hand. */
  macSms?: boolean
  /** Chefs Culinar påslaget (FlowSettings.chefsAuto). Av: hålls kvar för hand. */
  chefs?: boolean
  /** Ordrar som någon redan försökt lägga hos Chefs Culinar för hand: de kan vara lagda */
  tried?: ReadonlySet<string>
}

/**
 * Vad utskicket gör med varje öppen order × leverantör: skicka (mail eller SMS) eller håll kvar
 * (skäl). Leverantörer som redan är klara på ordern och rader som är strukna räknas inte.
 * Dubbletter och "Ovanligt antal" hålls alltid kvar tills någon har valt. Flera ordrar till samma
 * leverantör blir ett meddelande (groupAutoSends).
 */
export function planAutoSend({
  orders, since, include, handled, duplicates, qtyFlagged, vendors, lastSends, macSms = false, chefs = false, tried,
}: AutoSendInput): AutoSendDecision[] {
  const vendorByName = new Map(vendors.map(v => [v.name, v]))
  const lastByVendor = new Map(lastSends.map(l => [l.vendor_name, l]))
  const dup = new Set(duplicates.flatMap(g => g.orderIds.map(id => `${id}|${g.vendor}`)))
  const sinceOf = typeof since === 'function' ? since : () => since

  const out: AutoSendDecision[] = []
  const open = orders.filter(isOpenOrder).sort((a, b) => a.created_at.localeCompare(b.created_at))
  for (const order of open) {
    const done = new Set(order.done_vendors ?? [])
    const names = [...new Set(order.items.map(effectiveVendor).filter((v): v is string => !!v && !done.has(v)))].sort()
    for (const vendor of names) {
      const key = `${order.id}|${vendor}`
      if (include && !include(vendor)) continue
      if (handled?.has(key) || new Date(order.created_at) < sinceOf(vendor)) continue
      if (vendorLines(order, vendor).size === 0) continue
      const base = { orderId: order.id, locationId: order.location_id, vendor }
      const hold = (reason: AutoHoldReason): AutoSendDecision =>
        ({ ...base, action: 'hold', reason, channel: null, contact: null, contactLabel: null })
      if (dup.has(key)) { out.push(hold('duplicate')); continue }
      if (qtyFlagged.has(key)) { out.push(hold('qty')); continue }
      const route = autoSendRoute(vendorByName.get(vendor) ?? { name: vendor }, lastByVendor.get(vendor))
      if (route.kind === 'email') out.push({ ...base, action: 'send', reason: null, channel: 'email', contact: route.email, contactLabel: route.label })
      else if (route.kind === 'sms' && macSms) out.push({ ...base, action: 'send', reason: null, channel: 'sms', contact: route.phone, contactLabel: route.label })
      else if (route.kind === 'chefs') {
        const reason = !chefs ? 'special' : tried?.has(order.id) ? 'tried' : chefsHoldReason(order, vendor)
        if (reason) out.push(hold(reason))
        else out.push({ ...base, action: 'send', reason: null, channel: 'chefs', contact: order.location!.chefsculinar_customer_id, contactLabel: null })
      }
      else out.push(hold(route.kind === 'hold' ? route.reason : 'sms'))
    }
  }
  return out
}

// ── Extra utskick: ordrar som kommer efter dagens utskick ────────────────────

/** Förvalet när "skicka efter X minuter" slås på för en leverantör (vendors.extra_minutes) */
export const EXTRA_WAIT_MINUTES = 10
/** Klockan (pg_cron) går var femte minut: tiden på kortet är när den faktiskt går */
const TICK_MS = 5 * 60_000
/** Raderna sparas strax efter ordern: en order lagd just före utskicket kan ha varit tom då */
const JUST_BEFORE_MS = 60_000

/** Dagens utskick som är gjorda: steget i order_flow_runs → när det kördes (null = okänt) */
export type SendRuns = ReadonlyMap<string, Date | string | null>

export interface ExtraSendInput extends Omit<AutoSendInput, 'since' | 'include'> {
  /** `${orderId}|${vendor}` med varor som butiken redan fått skickade samma dag (findRepeats) */
  repeats: ReadonlySet<string>
  /** `${orderId}|${vendor}` som redan är skickade enligt loggen, t.ex. en order som öppnats igen */
  sent: ReadonlySet<string>
}

export interface ExtraSend extends AutoSendDecision {
  /** När den går (eller hålls kvar) */
  at: Date
}

/**
 * Ordrar som kommit efter leverantörens utskick i dag. När de går bestäms per leverantör:
 *   - sista tid satt (lastTimeFor): allt som kommit dit skickas samlat då, ett meddelande.
 *   - extra_minutes satt: de skickas för sig, så många minuter efter den senaste av dem (flera
 *     butiker blir ett meddelande), dock senast vid sista tiden om en sådan finns.
 *   - inget av dem, eller ordern kom efter sista tiden: inget extra utskick, ordern följer med
 *     nästa dags utskick (lateAutoSends).
 * Samma regler som det
 * vanliga utskicket, och dessutom hålls en order kvar om butiken redan fått någon av varorna
 * skickad i dag. Bara ordrar som lagts efter utskicket räknas: det som lades före och ändå är öppet
 * är något du har rört, och en ihopslagen order likaså. Det som inte hinner före midnatt, eller
 * som klockan missat i STEP_GRACE_MINUTES, går med i nästa dags utskick (lateAutoSends).
 */
export function planExtraSends(input: ExtraSendInput, { settings, now, runs }: {
  settings: FlowSettings
  now: Date
  runs: SendRuns
}): ExtraSend[] {
  if (!settings.autoSend) return []
  const today = stockholmDay(now)
  const byName = new Map(input.vendors.map(v => [v.name, v]))
  const ranAt = (vendor: string): Date => {
    const v = byName.get(vendor)
    return new Date(runs.get(sendStepKey(v, today)) ?? stockholmInstant(today, sendTimeFor(settings, v, today)))
  }
  const created = new Map(input.orders.map(o => [o.id, new Date(o.created_at).getTime()]))
  const plan = planAutoSend({
    ...input,
    orders: input.orders.filter(o => !o.is_merged),
    handled: new Set([...(input.handled ?? []), ...input.sent]),
    since: v => new Date(ranAt(v).getTime() - JUST_BEFORE_MS),
    include: v => runs.has(sendStepKey(byName.get(v), today)),
  })
  const tick = (ms: number) => Math.ceil(ms / TICK_MS) * TICK_MS
  const lastAt = (vendor: string): number | null => {
    const t = lastTimeFor(byName.get(vendor), today)
    return t ? stockholmInstant(today, t).getTime() : null
  }
  // Kom ordern efter sista tiden, eller har leverantören varken sista tid eller minuter: nästa dag
  const inTime = plan.filter(d => {
    const last = lastAt(d.vendor)
    if (last !== null) return created.get(d.orderId)! <= last
    return byName.get(d.vendor)?.extra_minutes != null
  })
  const newest = new Map<string, number>()
  for (const d of inTime) newest.set(d.vendor, Math.max(newest.get(d.vendor) ?? 0, created.get(d.orderId)!))
  const goesAt = (vendor: string): number => {
    const last = lastAt(vendor)
    const minutes = byName.get(vendor)?.extra_minutes
    if (minutes == null) return tick(last!)
    const soon = tick(newest.get(vendor)! + minutes * 60_000)
    return last !== null ? Math.min(soon, tick(last)) : soon
  }
  return inTime
    .map((d): ExtraSend => ({
      ...d,
      ...(d.action === 'send' && input.repeats.has(`${d.orderId}|${d.vendor}`)
        && { action: 'hold', reason: 'repeat', channel: null, contact: null, contactLabel: null }),
      at: new Date(goesAt(d.vendor)),
    }))
    .filter(d => stockholmDay(d.at) === today && now.getTime() < d.at.getTime() + STEP_GRACE_MINUTES * 60_000)
}

/**
 * Öppna ordrar som missade dagens utskick och inte heller går som ett extra utskick (`extra`),
 * t.ex. för att tiden passerade utan utskick eller för att ordern är ihopslagen. `next` =
 * klockslaget i morgon om ordern följer med då, null = måste skickas för hand. Leverantörer som
 * ändå skickas för hand är inte med.
 */
export function lateAutoSends(input: Omit<AutoSendInput, 'since' | 'include'>, opts: {
  settings: FlowSettings
  now: Date
  /** Stegen som körts i dag (order_flow_runs) */
  ran: ReadonlySet<string>
  timesChangedAt?: string | null
  extra?: Pick<ExtraSend, 'orderId' | 'vendor'>[]
}): { orderId: string; vendor: string; next: string | null }[] {
  const today = stockholmDay(opts.now)
  const tomorrow = addDays(today, 1)
  const byName = new Map(input.vendors.map(v => [v.name, v]))
  const phase = (v: string) => vendorSendPhase(opts.settings, byName.get(v), opts.now, opts.ran, opts.timesChangedAt)
  const created = new Map(input.orders.map(o => [o.id, new Date(o.created_at)]))
  const extra = new Set((opts.extra ?? []).map(d => `${d.orderId}|${d.vendor}`))
  return planAutoSend({
    ...input,
    since: v => autoSendWindowStart(opts.settings, today, byName.get(v)),
    include: v => phase(v) === 'ran' || phase(v) === 'passed',
  }).filter(d => d.action === 'send' && !extra.has(`${d.orderId}|${d.vendor}`)).map(d => ({
    orderId: d.orderId,
    vendor: d.vendor,
    next: created.get(d.orderId)! >= autoSendWindowStart(opts.settings, tomorrow, byName.get(d.vendor))
      ? sendTimeFor(opts.settings, byName.get(d.vendor), tomorrow)
      : null,
  }))
}

/** Skäl som gäller leverantören, inte ordern: den skickas alltid för hand och det vet du redan */
const ALWAYS_BY_HAND: ReadonlySet<string> = new Set(['sms', 'no_email', 'choose', 'special'])

/** Hålls ordern kvar fast leverantören annars skickas automatiskt? */
export const holdsUnexpectedly = (reason: string | null | undefined): reason is AutoHoldReason =>
  !!reason && reason in AUTO_HOLD_TEXT && !ALWAYS_BY_HAND.has(reason)

/** En rad ur runAutoSend: ett meddelande, eller en order som hölls kvar */
export interface SendResult {
  vendor: string
  status: 'sent' | 'failed' | 'unclear' | 'queued' | 'dry' | 'held' | 'already' | 'would_send' | string
  reason?: string | null
  /** Butikerna i meddelandet, eller butiken vars order hölls kvar */
  locations?: string[]
  location?: string
}

/**
 * Pushen till backoffice efter ett extra utskick: "Kho (Woso Emporia): skickad". Null när det inte
 * finns något att berätta, t.ex. att en order till Tingstad ligger för hand som alltid.
 */
export function extraSendSummary(results: SendResult[]): { title: string; body: string } | null {
  const text = (r: SendResult): string | null => {
    switch (r.status) {
      case 'sent': return 'skickad'
      case 'queued': return 'SMS väntar på Macen'
      case 'dry': return 'skulle ha skickats'
      case 'failed': return 'gick inte iväg, skicka för hand'
      case 'unclear': return 'oklart om den gick fram, kolla där innan du skickar igen'
      case 'held': return holdsUnexpectedly(r.reason) ? `väntar på dig, ${AUTO_HOLD_TEXT[r.reason]}` : null
      default: return null
    }
  }
  const told = results.map(r => ({ r, text: text(r) })).filter(x => x.text)
  if (!told.length) return null
  const is = (...status: string[]) => told.some(x => status.includes(x.r.status))
  return {
    title: is('failed', 'unclear') ? 'Extra beställning: något gick fel'
      : is('held') ? 'Extra beställning väntar på dig'
      : is('dry') ? 'Torrkörning: extra beställning skickades inte'
      : is('queued') ? 'Extra beställning på väg'
      : 'Extra beställning skickad',
    body: told.map(({ r, text }) => {
      const where = r.locations?.join(', ') || r.location
      return `${r.vendor}${where ? ` (${where})` : ''}: ${text}`
    }).join('\n'),
  }
}

export interface AutoSendCounts {
  /** Meddelanden (ett per leverantör), mail och SMS */
  sent: number
  failed: number
  /** Torrkörning: skulle ha skickats */
  dry: number
  /** Hålls kvar för hand (inte dubbletter) */
  manual: number
  /** Dubblettgrupper som väntar på val */
  duplicates: number
  /** Butik × leverantör som väntas men saknas */
  missing: number
  /** SMS som Macen inte hunnit skicka när sammanfattningen gick (en senare notis berättar) */
  smsWaiting?: number
  /** Leverantörer vars SMS inte skickades för att Macen var av */
  macOff?: string[]
  /** Leverantörer som inte svarade: ordern kan vara lagd ändå (Chefs Culinar) */
  unclear?: string[]
}

/**
 * Pushen till backoffice efter utskicket: "3 skickade · 1 dubblett väntar · 2 saknas".
 * `vendors` = leverantörerna när utskicket bara gällde dem med egen tid; namnen står då först.
 */
export function autoSendSummary(c: AutoSendCounts, dryRun: boolean, vendors: string[] = []): { title: string; body: string } {
  const macOff = c.macOff ?? []
  const waiting = c.smsWaiting ?? 0
  const unclear = c.unclear ?? []
  const parts = [
    dryRun ? `${c.dry} skulle ha skickats` : `${c.sent} ${c.sent === 1 ? 'skickad' : 'skickade'}`,
    c.failed > 0 && `${c.failed} misslyckades`,
    unclear.length > 0 && `Oklart om ordern gick fram till ${unclear.join(', ')}, kolla där innan du skickar igen`,
    macOff.length > 0 && `Macen är av, SMS skickades inte till ${macOff.join(', ')}`,
    waiting > 0 && `${waiting} SMS väntar på Macen`,
    `${c.duplicates} ${c.duplicates === 1 ? 'dubblett' : 'dubbletter'} väntar`,
    `${c.missing} saknas`,
    c.manual > 0 && `${c.manual} för hand`,
  ].filter(Boolean)
  return {
    title: dryRun ? 'Torrkörning: inget skickades'
      : c.failed > 0 || unclear.length > 0 ? 'Utskick klart, men något misslyckades'
      : macOff.length > 0 ? 'Utskick klart, men Macen var av'
      : 'Beställningarna är skickade',
    body: `${vendors.length ? `${vendors.join(', ')}: ` : ''}${parts.join(' · ')}`,
  }
}
