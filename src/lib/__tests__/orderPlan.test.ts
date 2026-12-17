import { describe, it, expect } from 'vitest'
import { MAYBE, MAX_QUESTIONS, NO_VENDOR, PICKED, chanceToday, planOrder, shelfQuestions, uniqueLines, type PlanLine, type VendorPlan } from '../orderPlan'
import type { HistoryRow } from '../suggest'

// En order = flera rader med samma order_id. Torsdagar i oktober–december 2026.
let seq = 0
const order = (day: string, lines: [string, number][], vendor: string | null = 'Gården', time = '09:00:00Z'): HistoryRow[] => {
  const order_id = `o${++seq}`
  return lines.map(([product_id, quantity]) => ({ order_id, created_at: `${day}T${time}`, product_id, quantity, unit: 'st', vendor }))
}
const THURSDAYS = ['2026-10-22', '2026-10-29', '2026-11-05', '2026-11-12', '2026-11-19', '2026-11-26', '2026-12-03', '2026-12-10']
const weekly = THURSDAYS.flatMap((d, i) => order(d, [['roman', 12], ['avokado', i % 2 ? 2 : 4], ...(i % 4 === 0 ? [['dill', 1] as [string, number]] : [])]))
const one = (rows: HistoryRow[], day: string, vendor = 'Gården') => planOrder(rows, day).find(p => p.vendor === vendor)

describe('planOrder', () => {
  it('väljer en leverantör som beställs varje torsdag på torsdagen, men inte på fredagen', () => {
    expect(one(weekly, '2026-12-17')!.chance).toBeGreaterThan(PICKED)
    expect(one(weekly, '2026-12-11')!.chance).toBeLessThan(MAYBE)
  })

  it('föreslår det som är med minst varannan gång, med det vanliga antalet', () => {
    const { usual } = one(weekly, '2026-12-17')!
    expect(usual.map(l => [l.product_id, l.quantity])).toEqual([['roman', 12], ['avokado', 3]])
    expect(usual[0].lastOrdered).toBe('2026-12-10')
  })

  it('använder veckodagens antal när veckodagen finns minst två gånger', () => {
    const rows = [
      ...order('2026-12-01', [['roman', 4]]), ...order('2026-12-08', [['roman', 4]]), // tisdagar
      ...order('2026-12-03', [['roman', 10]]), ...order('2026-12-10', [['roman', 12]]), ...order('2026-12-05', [['roman', 4]]),
    ]
    expect(one(rows, '2026-12-17')!.usual[0].quantity).toBe(11)
  })

  it('frågar om en vara som borde vara på väg att ta slut', () => {
    const rows = THURSDAYS.flatMap((d, i) => order(d, [['roman', 12], ...([0, 3, 5].includes(i) ? [['dill', 1] as [string, number]] : [])]))
    expect(one(rows, '2026-12-17')!.check.map(l => l.product_id)).toEqual(['dill'])
    // Nyss beställd: ingen fråga
    expect(one([...rows, ...order('2026-12-15', [['dill', 1]])], '2026-12-17')!.check).toEqual([])
  })

  it('räknar leverantören som beställd i dag och slutar föreslå den', () => {
    const plan = one([...weekly, ...order('2026-12-17', [['roman', 12]])], '2026-12-17')!
    expect(plan.orderedToday).toBe(true)
    expect(plan.chance).toBe(0)
  })

  it('räknar dagen i svensk tid: 23:30 UTC är nästa dag', () => {
    expect(one([...weekly, ...order('2026-12-16', [['roman', 12]], 'Gården', '23:30:00Z')], '2026-12-17')!.orderedToday).toBe(true)
    expect(one([...weekly, ...order('2026-12-16', [['roman', 12]], 'Gården', '22:30:00Z')], '2026-12-17')!.orderedToday).toBe(false)
  })

  it('gissar inte på färre än tre beställningsdagar, och två beställningar samma dag är en', () => {
    const rows = [...order('2026-12-03', [['cola', 8]], 'Nassim'), ...order('2026-12-03', [['cola', 2]], 'Nassim', '15:00:00Z'), ...order('2026-12-10', [['cola', 8]], 'Nassim')]
    expect(planOrder(rows, '2026-12-17')).toEqual([])
    const three = planOrder([...rows, ...order('2026-11-26', [['cola', 10]], 'Nassim')], '2026-12-17')
    expect(three[0].usual[0].quantity).toBe(10) // 10, 8 + 2 och 8
  })

  it('klarar varor utan leverantör och tom historik', () => {
    expect(planOrder(THURSDAYS.flatMap(d => order(d, [['x', 1]], null)), '2026-12-17')[0].vendor).toBe(NO_VENDOR)
    expect(planOrder([], '2026-12-17')).toEqual([])
  })

  it('lägger troligaste leverantören först', () => {
    const rows = [...THURSDAYS.slice(0, 3).flatMap(d => order(d, [['lax', 5]], 'FDC')), ...weekly]
    expect(planOrder(rows, '2026-12-17').map(p => p.vendor)).toEqual(['Gården', 'FDC'])
  })
})

describe('chanceToday', () => {
  it('är alltid en andel mellan 0 och 1, även i ytterlägena', () => {
    for (const [days, today] of [[[0, 1, 2], 3], [[0, 1, 2], 90], [[0, 7, 14, 21], 28], [[0, 30, 60], 61]] as [number[], number][]) {
      const chance = chanceToday(days, today)
      expect(chance).toBeGreaterThan(0)
      expect(chance).toBeLessThan(1)
    }
  })
})

describe('shelfQuestions', () => {
  const line = (product_id: string, share: number): PlanLine => ({ product_id, share, quantity: 1, lastOrdered: '2026-12-01' })
  const vendor = (name: string, check: PlanLine[]): VendorPlan => ({ vendor: name, chance: 1, orderedToday: false, usual: [], check })
  const kho = vendor('Kho', [line('a', 0.2), line('b', 0.3), line('c', 0.25), line('d', 0.16)])

  it('tar de vanligaste varorna, högst tre', () => {
    expect(shelfQuestions([kho], new Set()).map(l => l.product_id)).toEqual(['b', 'c', 'a'])
  })

  it('behåller en besvarad fråga när en ny leverantör har vanligare varor', () => {
    const fdc = vendor('FDC', [line('x', 0.4), line('y', 0.45), line('z', 0.48)])
    const shown = shelfQuestions([kho, fdc], new Set(['a'])).map(l => l.product_id)
    expect(shown).toContain('a')
    expect(shown).toHaveLength(MAX_QUESTIONS)
  })

  it('frågar en gång om en vara som köps från två leverantörer, och inte om det som redan är med', () => {
    const fdc = { ...vendor('FDC', [line('b', 0.2), line('x', 0.4)]), usual: [line('c', 0.9)] }
    expect(shelfQuestions([kho, fdc], new Set()).map(l => l.product_id)).toEqual(['x', 'b', 'a'])
    expect(uniqueLines([line('a', 1), line('b', 1), line('a', 0.5)]).map(l => l.product_id)).toEqual(['a', 'b'])
  })
})
