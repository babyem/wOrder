import { describe, expect, it } from 'vitest'
import type { ExpectationConfig, LocationDeviation, WeekdayStat } from '../orderFlow'
import {
  easterSunday, firstDayOn, holidayText, holidays, overlapping, periodText, storesText, upcomingHolidays, usualInPeriod,
} from '../deviations'

const stat = (weekday: number, expected = true): WeekdayStat => ({ weekday, hits: 6, observed: 6, expected })
const fixed = (locationId: string, vendor: string, weekdays: number[]): ExpectationConfig =>
  ({ locationId, vendor, mode: weekdays.length ? 'fixed' : 'off', weekdays, responsibleId: null, reserveId: null })
const dev = (o: Partial<LocationDeviation> = {}): LocationDeviation =>
  ({ id: 'd1', location_ids: ['a'], from_day: '2026-12-24', to_day: '2026-12-25', kind: 'closed', order_by: null, order_before: true, ...o })

describe('helgdagar', () => {
  it('påsk och midsommar', () => {
    expect([2025, 2026, 2027].map(easterSunday)).toEqual(['2025-04-20', '2026-04-05', '2027-03-28'])
    expect(holidays(2026).find(h => h.name === 'Midsommarafton')?.day).toBe('2026-06-19')
    expect(holidays(2027).find(h => h.name === 'Midsommarafton')?.day).toBe('2027-06-25')
  })

  it('de närmaste, över årsskiftet', () => {
    expect(upcomingHolidays('2026-12-25').map(h => h.day)).toEqual(['2026-12-25', '2026-12-26', '2026-12-31', '2027-01-01', '2027-01-06'])
  })

  it('periodens namn bara när varje dag är en helgdag', () => {
    expect(holidayText(dev())).toBe('Julafton och Juldagen')
    expect(holidayText({ from_day: '2026-12-31', to_day: '2027-01-01' })).toBe('Nyårsafton och Nyårsdagen')
    expect(holidayText({ from_day: '2026-12-23', to_day: '2026-12-24' })).toBeNull()
  })
})

describe('texter', () => {
  it('period och verksamheter', () => {
    expect(periodText(dev())).toBe('tor 24/12 – fre 25/12')
    const locs = ['a', 'b', 'c', 'd'].map(id => ({ id, name: id.toUpperCase() }))
    expect(storesText(['b', 'a'], locs)).toBe('A och B')
    expect(storesText(['a', 'b', 'c'], locs)).toBe('A, B och 1 till')
    expect(storesText(['a', 'b', 'c', 'd'], locs)).toBe('Alla verksamheter')
  })
})

describe('vad som brukar beställas', () => {
  const stats = new Map([['a|Kho', [stat(1), stat(4)]], ['b|Kho', [stat(4)]], ['a|FDC', [stat(4, false), stat(2)]]])

  it('räknar historik, valda dagar och "aldrig"', () => {
    expect(usualInPeriod(stats, [], ['a', 'b'], dev())).toEqual([{ vendor: 'Kho', locationIds: ['a', 'b'] }])
    expect(usualInPeriod(stats, [fixed('a', 'Kho', []), fixed('b', 'Gustav', [5])], ['a', 'b'], dev()))
      .toEqual([{ vendor: 'Gustav', locationIds: ['b'] }, { vendor: 'Kho', locationIds: ['b'] }])
  })

  it('första berörda dagen, inte före i dag', () => {
    expect(firstDayOn(dev(), [5], '2026-12-21')).toBe('2026-12-25')
    expect(firstDayOn(dev(), [4], '2026-12-25')).toBeNull()
  })
})

describe('krockar', () => {
  it('samma butik och dag, men inte med sig själv', () => {
    const other = dev({ id: 'd2', from_day: '2026-12-25', to_day: '2026-12-26' })
    expect(overlapping(dev(), [dev(), other])).toBe(other)
    expect(overlapping(dev({ location_ids: ['b'] }), [other])).toBeNull()
    expect(overlapping(dev({ to_day: '2026-12-24' }), [other])).toBeNull()
  })
})
