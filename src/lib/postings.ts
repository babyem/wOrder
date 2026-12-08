// Gap detection for the Fortnox posting log.

export interface PostingDay {
  qopla_shop_id: string
  business_date: string
  status: string
}

const DAY_MS = 86_400_000
const toMs = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`)
const toYmd = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const weekday = (ymd: string) => new Date(toMs(ymd)).getUTCDay()

/** Last day that should be booked by now: yesterday, or the day before until noon. */
export function lastDueDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).format(now) // "2026-12-08 00:38"
  const [date, hour] = parts.split(' ')
  return toYmd(toMs(date) - (Number(hour) >= 12 ? 1 : 2) * DAY_MS)
}

/**
 * Days per shop that should have been booked but weren't, newest first.
 * A day counts if it has a failed run, or if it has no row at all on a weekday the
 * shop is normally open (booked at least twice) — so closed weekends don't warn.
 */
export function findMissingDays(
  postings: PostingDay[],
  shopIds: string[],
  until: string,
  windowDays = 60,
): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const windowStart = toYmd(toMs(until) - (windowDays - 1) * DAY_MS)

  for (const shopId of shopIds) {
    const status = new Map<string, string>()
    const openCount = new Array<number>(7).fill(0)
    let first = ''
    for (const p of postings) {
      if (p.qopla_shop_id !== shopId) continue
      status.set(p.business_date, p.status)
      if (p.status !== 'error') openCount[weekday(p.business_date)]++
      if (!first || p.business_date < first) first = p.business_date
    }
    if (!first) continue

    const missing: string[] = []
    const start = first > windowStart ? first : windowStart
    for (let ms = toMs(until); ms >= toMs(start); ms -= DAY_MS) {
      const day = toYmd(ms)
      const s = status.get(day)
      if (s === 'error' || (!s && openCount[weekday(day)] >= 2)) missing.push(day)
    }
    if (missing.length) out.set(shopId, missing)
  }
  return out
}
