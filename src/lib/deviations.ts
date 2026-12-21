// Hjälp till Settings → Beställningsflöde → Avvikande dagar: texter, helgdagar och vad som brukar
// beställas under en period. Själva regeln (vad som väntas) ligger i orderFlow.ts (expandDeviations).
// Ren logik utan React; testas i __tests__/deviations.test.ts.

import { addDays, weekdayOf, type ExpectationConfig, type LocationDeviation, type WeekdayStat } from './orderFlow'
import { shortDay } from './flowExample'

type Period = Pick<LocationDeviation, 'from_day' | 'to_day'>

/** "24/12" */
export const dayMonth = (day: string): string => `${Number(day.slice(8))}/${Number(day.slice(5, 7))}`

/** "tor 24/12" eller "tor 24/12 – fre 25/12" */
export const periodText = (p: Period): string =>
  p.from_day === p.to_day ? shortDay(p.from_day) : `${shortDay(p.from_day)} – ${shortDay(p.to_day)}`

/** "Stängt" / "Senast 10:00" */
export const deviationTag = (d: Pick<LocationDeviation, 'kind' | 'order_by'>): string =>
  d.kind === 'closed' ? 'Stängt' : `Senast ${d.order_by}`

/** "Alla verksamheter", "Chao och Gustav", "Chao, Gustav och 3 till" */
export function storesText(ids: string[], locations: { id: string; name: string }[]): string {
  const names = locations.filter(l => ids.includes(l.id)).map(l => l.name)
  if (names.length > 1 && names.length === locations.length) return 'Alla verksamheter'
  return names.length <= 2 ? names.join(' och ') : `${names.slice(0, 2).join(', ')} och ${names.length - 2} till`
}

/** Periodens dagar, högst en vecka (då är alla veckodagar med). */
const firstWeek = (p: Period): string[] =>
  Array.from({ length: 7 }, (_, k) => addDays(p.from_day, k)).filter(d => d <= p.to_day)

/** Veckodagarna butiken brukar beställa från leverantören: valda dagar, annars historikens. */
export function usualWeekdays(
  stats: Map<string, WeekdayStat[]>, configs: ExpectationConfig[], locationId: string, vendor: string,
): number[] {
  const c = configs.find(x => x.locationId === locationId && x.vendor === vendor)
  if (c?.mode === 'off') return []
  if (c?.mode === 'fixed') return c.weekdays
  return (stats.get(`${locationId}|${vendor}`) ?? []).filter(s => s.expected).map(s => s.weekday)
}

/** Vad de valda butikerna brukar beställa under perioden: leverantör → butiker, flest butiker först. */
export function usualInPeriod(
  stats: Map<string, WeekdayStat[]>, configs: ExpectationConfig[], locationIds: string[], period: Period,
): { vendor: string; locationIds: string[] }[] {
  const weekdays = new Set(firstWeek(period).map(weekdayOf))
  const vendors = new Set([...[...stats.keys()].map(k => k.slice(k.indexOf('|') + 1)), ...configs.map(c => c.vendor)])
  return [...vendors]
    .map(vendor => ({
      vendor,
      locationIds: locationIds.filter(id => usualWeekdays(stats, configs, id, vendor).some(d => weekdays.has(d))),
    }))
    .filter(x => x.locationIds.length > 0)
    .sort((a, b) => b.locationIds.length - a.locationIds.length || a.vendor.localeCompare(b.vendor, 'sv'))
}

/** Första dagen i perioden, från och med i dag, som infaller på någon av veckodagarna. */
export const firstDayOn = (period: Period, weekdays: number[], today: string): string | null =>
  firstWeek({ from_day: period.from_day > today ? period.from_day : today, to_day: period.to_day })
    .find(d => weekdays.includes(weekdayOf(d))) ?? null

/** En annan avvikande dag som redan gäller någon av butikerna under samma tid. */
export const overlapping = (d: LocationDeviation, all: LocationDeviation[]): LocationDeviation | null =>
  all.find(o => o.id !== d.id && o.from_day <= d.to_day && o.to_day >= d.from_day
    && o.location_ids.some(id => d.location_ids.includes(id))) ?? null

// ── Helgdagar ────────────────────────────────────────────────────────────────

export interface Holiday { name: string; day: string }

/** Påskdagen (Gauss/Meeus för den gregorianska kalendern) */
export function easterSunday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const n = h + l - 7 * m + 114
  return `${year}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`
}

/** Dagarna då det är vanligt att ha stängt eller andra tider */
export function holidays(year: number): Holiday[] {
  const easter = easterSunday(year)
  // Midsommarafton är fredagen 19–25 juni
  const midsummer = Array.from({ length: 7 }, (_, k) => `${year}-06-${19 + k}`).find(d => weekdayOf(d) === 5) as string
  return [
    { name: 'Nyårsdagen', day: `${year}-01-01` },
    { name: 'Trettondagen', day: `${year}-01-06` },
    { name: 'Långfredagen', day: addDays(easter, -2) },
    { name: 'Påskafton', day: addDays(easter, -1) },
    { name: 'Påskdagen', day: easter },
    { name: 'Annandag påsk', day: addDays(easter, 1) },
    { name: 'Första maj', day: `${year}-05-01` },
    { name: 'Kristi himmelsfärd', day: addDays(easter, 39) },
    { name: 'Nationaldagen', day: `${year}-06-06` },
    { name: 'Midsommarafton', day: midsummer },
    { name: 'Midsommardagen', day: addDays(midsummer, 1) },
    { name: 'Julafton', day: `${year}-12-24` },
    { name: 'Juldagen', day: `${year}-12-25` },
    { name: 'Annandag jul', day: `${year}-12-26` },
    { name: 'Nyårsafton', day: `${year}-12-31` },
  ].sort((a, b) => a.day.localeCompare(b.day))
}

/** De närmaste helgdagarna, i dag räknas */
export function upcomingHolidays(today: string, count = 5): Holiday[] {
  const year = Number(today.slice(0, 4))
  return [...holidays(year), ...holidays(year + 1)].filter(h => h.day >= today).slice(0, count)
}

/** "Julafton och Juldagen" när varje dag i perioden är en helgdag, annars null */
export function holidayText(p: Period): string | null {
  const year = Number(p.from_day.slice(0, 4))
  const names = [...holidays(year), ...holidays(year + 1)].filter(h => h.day >= p.from_day && h.day <= p.to_day)
  if (!names.length || names.length > 3 || addDays(p.from_day, names.length - 1) !== p.to_day) return null
  return names.length === 1 ? names[0].name : `${names.slice(0, -1).map(h => h.name).join(', ')} och ${names[names.length - 1].name}`
}
