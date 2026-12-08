import { describe, expect, it } from 'vitest'
import { findMissingDays, lastDueDate } from '../postings'

const row = (business_date: string, status = 'ok') => ({ qopla_shop_id: 'a', business_date, status })

// Mondays and Tuesdays only: 2026-11-02/03, 09/10, 16/17.
const weekdays = ['2026-11-02', '2026-11-03', '2026-11-09', '2026-11-10', '2026-11-16', '2026-11-17']

describe('findMissingDays', () => {
  it('reports a gap on a normally open weekday, not on closed days', () => {
    const rows = weekdays.filter(d => d !== '2026-11-09').map(d => row(d))
    rows.push(row('2026-11-23'))
    expect(findMissingDays(rows, ['a'], '2026-11-23').get('a')).toEqual(['2026-11-09'])
  })

  it('reports failed days', () => {
    const rows = [...weekdays.map(d => row(d)), row('2026-11-18', 'error')]
    expect(findMissingDays(rows, ['a'], '2026-11-18').get('a')).toEqual(['2026-11-18'])
  })

  it('ignores shops without history', () => {
    expect(findMissingDays([], ['a'], '2026-11-18').size).toBe(0)
  })
})

describe('lastDueDate', () => {
  it('waits until noon before expecting yesterday', () => {
    expect(lastDueDate(new Date('2026-12-07T23:38:00Z'))).toBe('2026-12-06')
    expect(lastDueDate(new Date('2026-12-08T12:00:00Z'))).toBe('2026-12-07')
  })
})
