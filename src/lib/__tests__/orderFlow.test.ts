import { describe, it, expect } from 'vitest'
import {
  addDays, weekdayOf, stockholmDay, formatCountdown,
  expectedVendors, type ActivityRow,
  resolveExpectations, weekdayStats, formatWeekdays, type ExpectationConfig,
  responsibleFor, resolveRestaurant,
  findDuplicates, duplicateKey, planDuplicateRemove, planDuplicateMerge,
  pickOrderer, sameName, matchRestaurant,
  buildColumns, sortColumns, waitingDeadline, waitingText,
  validateTimes, flowSteps, timesFor, DEFAULT_FLOW_SETTINGS,
  aggregateVendorLines,
  orderedEarly, ownSendTime, lastTimeFor, sendStepKey, sendTimeFor, withDayOverrides, locationOverrideText,
  expandDeviations, openDayBefore, type LocationDayOverride, type LocationDeviation,
} from '../orderFlow'
import { product, item, order } from './fixtures'

// Måndag 14 december 2026. 09:00Z = 10:00 i Stockholm (vintertid).
const TODAY = '2026-12-14'
const at = (day: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  // Vintertid: Stockholm = UTC+1
  return new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), h - 1, m)).toISOString()
}

describe('datumhjälpare', () => {
  it('räknar dagar och veckodagar', () => {
    expect(weekdayOf(TODAY)).toBe(1)
    expect(addDays(TODAY, -7)).toBe('2026-12-07')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('använder Stockholm-tid för dagen', () => {
    // 23:30Z den 13:e är 00:30 den 14:e i Stockholm
    expect(stockholmDay('2026-12-13T23:30:00Z')).toBe(TODAY)
  })
  it('formaterar nedräkning', () => {
    expect(formatCountdown(228)).toBe('3 h 48 min')
    expect(formatCountdown(45)).toBe('45 min')
    expect(formatCountdown(120)).toBe('2 h')
  })
})

// ── Förväntade dagar ─────────────────────────────────────────────────────────

const act = (vendor: string, weeksAgo: number[], over: Partial<ActivityRow> = {}): ActivityRow[] =>
  weeksAgo.map(k => ({ location_id: 'loc-a', vendor, day: addDays(TODAY, -7 * k), first_time: '14:00', kind: 'order', ...over }))

describe('expectedVendors', () => {
  it('väntar en leverantör som beställs samma veckodag de flesta veckor', () => {
    const rows = act('Kho', [1, 2, 3, 4, 5, 6, 8, 10, 12])
    const [e] = expectedVendors(rows, TODAY)
    expect(e).toMatchObject({ locationId: 'loc-a', vendor: 'Kho', hits: 9, observed: 12, lastDay: '2026-12-07' })
  })

  it('väntar inte en leverantör under tröskeln', () => {
    // 4 av 12 måndagar, plus onsdagar varje vecka (räknas inte för måndag)
    const wednesdays = act('Kho', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]).map(r => ({ ...r, day: addDays(r.day, 2) }))
    expect(expectedVendors([...act('Kho', [1, 4, 8, 12]), ...wednesdays], TODAY)).toEqual([])
  })

  it('väntar ett nytt mönster de senaste sex veckorna även när tolv veckor är under tröskeln', () => {
    // 3 av de senaste 6 måndagarna, men bara 3 av 12 (paret syntes för 12 veckor sedan)
    const rows = [...act('Gården Malmö', [2, 4, 6]), ...act('Gården Malmö', [12]).map(r => ({ ...r, day: addDays(r.day, 3) }))]
    expect(expectedVendors(rows, TODAY)[0]).toMatchObject({ vendor: 'Gården Malmö', hits: 3, observed: 6 })
  })

  it('räknar bara veckodagar sedan paret syntes första gången', () => {
    // Ny leverantör: 3 måndagar av 3 möjliga
    expect(expectedVendors(act('Tingstad', [1, 2, 3]), TODAY)).toHaveLength(1)
  })

  it('kräver minst tre träffar', () => {
    expect(expectedVendors(act('Tingstad', [1, 2]), TODAY)).toEqual([])
  })

  it('räknar "ingen beställning" som att leverantören hör till dagen', () => {
    const rows = [...act('Easy Asia', [1, 2]), ...act('Easy Asia', [3], { kind: 'no_order', first_time: null })]
    expect(expectedVendors(rows, TODAY)[0]).toMatchObject({ vendor: 'Easy Asia', hits: 3 })
  })

  it('bryr sig inte om dagens eller framtida rader eller andra veckodagar', () => {
    const rows = [
      ...act('Kho', [0, 0, 0]),
      ...act('Kho', [1, 2, 3]).map(r => ({ ...r, day: addDays(r.day, 1) })), // tisdagar
    ]
    expect(expectedVendors(rows, TODAY)).toEqual([])
  })

  it('tar medianen av första ordertiden som vanlig tid', () => {
    const rows = act('Kho', [1, 2, 3]).map((r, i) => ({ ...r, first_time: ['09:00', '15:00', '11:00'][i] }))
    expect(expectedVendors(rows, TODAY)[0].usualTime).toBe('11:00')
  })

  it('håller isär butiker', () => {
    const rows = [...act('Kho', [1, 2, 3]), ...act('Kho', [1], { location_id: 'loc-b' })]
    expect(expectedVendors(rows, TODAY).map(e => e.locationId)).toEqual(['loc-a'])
  })
})

// ── Dubbletter ───────────────────────────────────────────────────────────────

const gaoDen = product({ name: 'Gao den', vendor: 'Kho' })
const fankal = product({ name: 'Fänkål', vendor: 'Kho' })
const hanhTim = product({ name: 'Hanh Tim', vendor: 'Kho' })
const varlok = product({ name: 'Vårlök', vendor: 'Gården Malmö' })
const tuiBe = product({ name: 'Tui Be', vendor: 'Tingstad' })

const kho = (over: Parameters<typeof order>[0] = {}) => order({
  locationName: 'Woso Triangeln',
  created_at: at(TODAY, '15:25'),
  items: [item({ product: gaoDen, quantity: 2 }), item({ product: fankal, quantity: 1 }), item({ product: hanhTim, quantity: 1 })],
  ...over,
})

// ── Inställda förväntningar (fas 2) ──────────────────────────────────────────

const config = (vendor: string, mode: ExpectationConfig['mode'], weekdays: number[] = [], over: Partial<ExpectationConfig> = {}): ExpectationConfig =>
  ({ locationId: 'loc-a', vendor, mode, weekdays, responsibleId: null, reserveId: null, ...over })

describe('resolveExpectations', () => {
  const kho = act('Kho', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])

  it('utan inställning: samma som historiken', () => {
    expect(resolveExpectations(kho, TODAY, [])).toEqual(expectedVendors(kho, TODAY))
    expect(resolveExpectations(kho, TODAY, [])[0]).toMatchObject({ vendor: 'Kho', source: 'auto' })
  })

  it('"vid behov" räknas ur historiken', () => {
    expect(resolveExpectations(kho, TODAY, [config('Kho', 'auto')])).toHaveLength(1)
    expect(resolveExpectations(act('Kho', [1, 9]), TODAY, [config('Kho', 'auto')])).toEqual([])
  })

  it('"aldrig" stänger av även när historiken säger annat', () => {
    expect(resolveExpectations(kho, TODAY, [config('Kho', 'off')])).toEqual([])
  })

  it('fasta dagar väntas på sina dagar oavsett historik', () => {
    // Måndag: fast mån/tor, ingen historik alls
    const [e] = resolveExpectations([], TODAY, [config('FDC', 'fixed', [1, 4])])
    expect(e).toMatchObject({ locationId: 'loc-a', vendor: 'FDC', source: 'fixed', hits: 0, usualTime: null })
    // Tisdag: inte en av dagarna
    expect(resolveExpectations([], addDays(TODAY, 1), [config('FDC', 'fixed', [1, 4])])).toEqual([])
  })

  it('fasta dagar ersätter historiken för paret men behåller vanlig tid', () => {
    // Kho brukar beställas måndagar men är inställd på bara tisdagar
    expect(resolveExpectations(kho, TODAY, [config('Kho', 'fixed', [2])])).toEqual([])
    const [e] = resolveExpectations(kho, addDays(TODAY, 1), [config('Kho', 'fixed', [2])])
    expect(e).toMatchObject({ vendor: 'Kho', source: 'fixed' })
    const [m] = resolveExpectations(kho, TODAY, [config('Kho', 'fixed', [1])])
    expect(m).toMatchObject({ source: 'fixed', hits: 12, observed: 12, usualTime: '14:00' })
  })

  it('inställningen gäller bara sin butik och leverantör', () => {
    const other = act('Kho', [1, 2, 3, 4], { location_id: 'loc-b' })
    const result = resolveExpectations([...kho, ...other], TODAY, [config('Kho', 'off')])
    expect(result.map(e => e.locationId)).toEqual(['loc-b'])
  })
})

describe('weekdayStats', () => {
  it('ger de sannolika veckodagarna för "vid behov"', () => {
    // Måndagar och torsdagar i tolv veckor, en enstaka lördag
    const thursdays = act('Kho', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).map(r => ({ ...r, day: addDays(r.day, 3) }))
    const saturday = act('Kho', [2]).map(r => ({ ...r, day: addDays(r.day, 5) }))
    const rows = [...act('Kho', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), ...thursdays, ...saturday]
    const stats = weekdayStats(rows, TODAY).get('loc-a|Kho')!
    expect(stats.map(s => s.weekday)).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(stats.filter(s => s.expected).map(s => s.weekday)).toEqual([1, 4])
    // Nästa måndag räknar i dag (ingen Kho-order ännu) som en av de tolv
    expect(stats.find(s => s.weekday === 1)).toMatchObject({ hits: 11, observed: 12 })
    expect(stats.find(s => s.weekday === 6)).toMatchObject({ hits: 1, expected: false })
  })

  it('räknar med dagens order', () => {
    // Tre måndagar inklusive i dag räcker för nästa måndag
    const rows = act('Tingstad', [0, 1, 2])
    expect(weekdayStats(rows, TODAY).get('loc-a|Tingstad')!.find(s => s.weekday === 1)).toMatchObject({ hits: 3, expected: true })
  })
})

describe('formatWeekdays', () => {
  it('skriver dagarna i svensk ordning', () => {
    expect(formatWeekdays([4, 1])).toBe('mån, tor')
    expect(formatWeekdays([0, 6])).toBe('lör, sön')
    expect(formatWeekdays([1, 2, 3, 4, 5])).toBe('mån–fre')
    expect(formatWeekdays([0, 1, 2, 3, 4, 5, 6])).toBe('alla dagar')
    expect(formatWeekdays([])).toBe('')
  })
})

describe('findDuplicates', () => {
  it('flaggar samma butik, leverantör och dag med gemensam produkt', () => {
    const a = kho()
    const b = kho({ created_at: at(TODAY, '15:31') })
    const [g] = findDuplicates([b, a])
    expect(g).toMatchObject({ vendor: 'Kho', day: TODAY, orderIds: [a.id, b.id], shared: 3, identical: true })
    expect(g.rows).toEqual({ [a.id]: 3, [b.id]: 3 })
  })

  it('flaggar aldrig ordrar till olika leverantörer', () => {
    const orders = [
      order({ locationName: 'Lets Grab', created_at: at(TODAY, '15:41'), items: [item({ product: tuiBe, quantity: 5 })] }),
      order({ locationName: 'Lets Grab', created_at: at(TODAY, '15:40'), items: [item({ product: gaoDen, quantity: 2 })] }),
      order({ locationName: 'Lets Grab', created_at: at(TODAY, '15:36'), items: [item({ product: varlok, quantity: 1 })] }),
    ]
    expect(findDuplicates(orders)).toEqual([])
  })

  it('flaggar inte samma produkt flyttad till en annan leverantör', () => {
    const a = kho()
    const b = kho({ created_at: at(TODAY, '15:31'), items: [item({ product: gaoDen, quantity: 2, vendor_override: 'Easy Asia' })] })
    expect(findDuplicates([a, b])).toEqual([])
  })

  it('kräver minst en gemensam produkt', () => {
    const a = kho({ items: [item({ product: gaoDen, quantity: 2 })] })
    const b = kho({ created_at: at(TODAY, '16:00'), items: [item({ product: fankal, quantity: 1 })] })
    expect(findDuplicates([a, b])).toEqual([])
  })

  it('kräver samma butik och samma dag', () => {
    const a = kho()
    expect(findDuplicates([a, kho({ locationName: 'Izakai Emporia' })])).toEqual([])
    expect(findDuplicates([a, kho({ created_at: at(addDays(TODAY, -1), '15:25') })])).toEqual([])
  })

  it('bryr sig bara om öppna ordrar och leverantörer som inte är klara', () => {
    const a = kho()
    expect(findDuplicates([a, kho({ status: 'done' })])).toEqual([])
    expect(findDuplicates([a, kho({ done_vendors: ['Kho'] })])).toEqual([])
    expect(findDuplicates([a, kho({ deleted_at: at(TODAY, '16:00') })])).toEqual([])
    expect(findDuplicates([a, kho({ items: [], no_order_vendor: 'Kho' })])).toEqual([])
  })

  it('räknar inte strukna rader', () => {
    const a = kho({ items: [item({ product: gaoDen, quantity: 2 })] })
    const b = kho({ items: [item({ product: gaoDen, quantity: 2, notify_excluded: true })] })
    expect(findDuplicates([a, b])).toEqual([])
  })

  it('markerar delvis lika ordrar som inte identiska', () => {
    const a = kho({ items: [item({ product: gaoDen, quantity: 2 })] })
    const b = kho({ created_at: at(TODAY, '15:40'), items: [item({ product: gaoDen, quantity: 2 }), item({ product: hanhTim, quantity: 1 })] })
    expect(findDuplicates([a, b])[0]).toMatchObject({ shared: 1, identical: false })
  })

  it('flaggar en flerleverantörsorder bara för den gemensamma leverantören', () => {
    const a = kho({ items: [item({ product: gaoDen, quantity: 2 }), item({ product: varlok, quantity: 10 })] })
    const b = kho({ created_at: at(TODAY, '15:40'), items: [item({ product: gaoDen, quantity: 2 }), item({ product: product({ name: 'Cu cai', vendor: 'Gården Malmö' }), quantity: 3 })] })
    expect(findDuplicates([a, b]).map(g => g.vendor)).toEqual(['Kho'])
  })

  it('kedjar ihop ordrar som delar produkter och lämnar andra utanför', () => {
    const a = kho({ created_at: at(TODAY, '10:00'), items: [item({ product: gaoDen, quantity: 1 })] })
    const b = kho({ created_at: at(TODAY, '11:00'), items: [item({ product: gaoDen, quantity: 1 }), item({ product: fankal, quantity: 1 })] })
    const c = kho({ created_at: at(TODAY, '12:00'), items: [item({ product: fankal, quantity: 1 })] })
    const d = kho({ created_at: at(TODAY, '13:00'), items: [item({ product: hanhTim, quantity: 1 })] })
    const groups = findDuplicates([d, c, b, a])
    expect(groups).toHaveLength(1)
    expect(groups[0].orderIds).toEqual([a.id, b.id, c.id])
  })

  it('döljer en grupp som fått "Behåll båda" tills en ny order kommer in', () => {
    const a = kho()
    const b = kho({ created_at: at(TODAY, '15:31') })
    const dismissed = new Set([duplicateKey('Kho', [b.id, a.id])])
    expect(findDuplicates([a, b], dismissed)).toEqual([])
    const c = kho({ created_at: at(TODAY, '16:00') })
    expect(findDuplicates([a, b, c], dismissed)).toHaveLength(1)
  })
})

describe('planDuplicateRemove / planDuplicateMerge', () => {
  it('Ta bort: behåller den äldsta och tar bort en order som bara gäller leverantören', () => {
    const a = kho()
    const b = kho({ created_at: at(TODAY, '15:31') })
    const [g] = findDuplicates([a, b])
    expect(planDuplicateRemove(g, [a, b])).toEqual({
      keepId: a.id, quantityUpdates: [], inserts: [], deleteItemIds: [], softDeleteOrderIds: [b.id], onlyInLater: 0,
    })
  })

  it('Ta bort: tar bara leverantörens rader ur en order som har fler leverantörer', () => {
    const a = kho()
    const extra = item({ product: varlok, quantity: 10 })
    const b = kho({ created_at: at(TODAY, '15:31'), items: [item({ product: gaoDen, quantity: 2 }), item({ product: tuiBe, quantity: 1, vendor_override: 'Kho' }), extra] })
    const [g] = findDuplicates([a, b])
    const plan = planDuplicateRemove(g, [a, b])
    expect(plan.softDeleteOrderIds).toEqual([])
    expect(plan.deleteItemIds).toEqual(b.items.filter(i => i !== extra).map(i => i.id))
    expect(plan.onlyInLater).toBe(1) // Tui Be fanns bara i den senare
  })

  it('Slå ihop: största antalet för gemensamma produkter, unika flyttas över', () => {
    const a = kho({ items: [item({ product: gaoDen, quantity: 2 })] })
    const b = kho({ created_at: at(TODAY, '15:40'), items: [item({ product: gaoDen, quantity: 3 }), item({ product: hanhTim, quantity: 1, unit_override: 'kg' })] })
    const [g] = findDuplicates([a, b])
    const plan = planDuplicateMerge(g, [a, b])
    expect(plan.keepId).toBe(a.id)
    expect(plan.quantityUpdates).toEqual([{ id: a.items[0].id, quantity: 3 }])
    expect(plan.inserts).toEqual([{ order_id: a.id, product_id: hanhTim.id, quantity: 1, vendor_override: null, unit_override: 'kg', notify_excluded: false }])
    expect(plan.softDeleteOrderIds).toEqual([b.id])
  })

  it('Slå ihop: ändrar inget antal när den äldsta redan har mest', () => {
    const a = kho({ items: [item({ product: gaoDen, quantity: 5 })] })
    const b = kho({ created_at: at(TODAY, '15:40'), items: [item({ product: gaoDen, quantity: 2 })] })
    const [g] = findDuplicates([a, b])
    expect(planDuplicateMerge(g, [a, b]).quantityUpdates).toEqual([])
  })
})

// ── Vem som beställer ────────────────────────────────────────────────────────

const shift = (name: string, start = '10:00', end = '20:00') => ({ name, start, end })

describe('pickOrderer', () => {
  it('tar den som oftast beställer när hen jobbar', () => {
    expect(pickOrderer({ regulars: ['Bao', 'Toan'], shifts: [shift('Toan', '09:00', '15:00'), shift('Bao')] }))
      .toMatchObject({ name: 'Bao', start: '10:00', end: '20:00', reserve: false, regularOff: false, source: 'regular' })
  })

  it('tar nästa som brukar beställa när den ordinarie är ledig, markerat som reserv', () => {
    expect(pickOrderer({ regulars: ['Vuong', 'Manh'], shifts: [shift('Manh'), shift('Anna', '09:00', '22:00')] }))
      .toMatchObject({ name: 'Manh', reserve: true, regular: 'Vuong', regularOff: true, source: 'reserve' })
  })

  it('går på inställd ansvarig och reserv före historiken', () => {
    const shifts = [shift('Bao'), shift('Hai'), shift('Lien')]
    expect(pickOrderer({ responsible: 'Hai', reserve: 'Lien', regulars: ['Bao'], shifts })).toMatchObject({ name: 'Hai', reserve: false, source: 'responsible' })
    expect(pickOrderer({ responsible: 'Sara', reserve: 'Lien', regulars: ['Bao'], shifts })).toMatchObject({ name: 'Lien', reserve: true, regular: 'Sara', source: 'reserve' })
  })

  it('tar den med längst pass när varken ansvarig eller reserv jobbar', () => {
    expect(pickOrderer({ responsible: 'Sara', reserve: 'Lien', regulars: [], shifts: [shift('Thien', '15:00', '20:00'), shift('Trong', '10:00', '20:00')] }))
      .toMatchObject({ name: 'Trong', reserve: true, regularOff: true, source: 'schedule' })
  })

  it('markerar inte reserv när ingen ordinarie finns', () => {
    expect(pickOrderer({ regulars: [], shifts: [shift('Trong')] })).toMatchObject({ name: 'Trong', reserve: false, regularOff: false })
  })

  it('visar den ordinarie utan tider när butiken saknas i schemat', () => {
    expect(pickOrderer({ regulars: ['Vuong'], shifts: null })).toMatchObject({ name: 'Vuong', start: null, reserve: false, source: 'regular' })
  })

  it('säger att ingen beställer när ingen jobbar', () => {
    expect(pickOrderer({ regulars: ['Bao'], shifts: [] })).toMatchObject({ name: null, regularOff: true, source: 'none' })
  })

  it('matchar förnamn och ignorerar skiftläge och accenter', () => {
    expect(sameName('Bao Nguyen', 'bao')).toBe(true)
    expect(sameName('Lê', 'le')).toBe(true)
    expect(sameName('Nam', 'Nam2')).toBe(false)
  })
})

describe('pickOrderer med inställd reserv', () => {
  const shift = (name: string, start = '10:00', end = '20:00') => ({ name, start, end })

  it('inställd reserv utan ansvarig går före de andra som brukar beställa', () => {
    expect(pickOrderer({ reserve: 'Lien', regulars: ['Bao', 'Toan'], shifts: [shift('Toan'), shift('Lien', '10:00', '15:00')] }))
      .toMatchObject({ name: 'Lien', reserve: true, regular: 'Bao', source: 'reserve' })
  })

  it('utan ansvarig och reserv på plats: nästa som brukar beställa', () => {
    expect(pickOrderer({ reserve: 'Lien', regulars: ['Bao', 'Toan'], shifts: [shift('Toan')] }))
      .toMatchObject({ name: 'Toan', reserve: true, source: 'reserve' })
  })

  it('med ansvarig: bara den inställda reserven, sedan schemat', () => {
    expect(pickOrderer({ responsible: 'Sara', reserve: 'Lien', regulars: ['Bao'], shifts: [shift('Bao', '10:00', '14:00'), shift('Thien')] }))
      .toMatchObject({ name: 'Thien', reserve: true, source: 'schedule' })
  })

  it('reserven räknas inte två gånger om den är samma som ordinarie', () => {
    expect(pickOrderer({ reserve: 'Bao', regulars: ['Bao'], shifts: [shift('Trong')] }))
      .toMatchObject({ name: 'Trong', source: 'schedule' })
  })
})

describe('responsibleFor', () => {
  const names: Record<string, string> = { e1: 'Bao', e2: 'Yeu', e3: 'Lien', e4: 'Toan' }
  const nameOf = (id: string) => names[id]

  it('butikens ansvarig och reserv', () => {
    expect(responsibleFor({ responsibleId: 'e1', reserveId: 'e2' }, null, nameOf)).toEqual({ responsible: 'Bao', reserve: 'Yeu' })
  })

  it('leverantörens inställning vinner, var för sig', () => {
    expect(responsibleFor({ responsibleId: 'e1', reserveId: 'e2' }, { responsibleId: 'e3', reserveId: null }, nameOf))
      .toEqual({ responsible: 'Lien', reserve: 'Yeu' })
    expect(responsibleFor({ responsibleId: 'e1', reserveId: 'e2' }, { responsibleId: null, reserveId: 'e4' }, nameOf))
      .toEqual({ responsible: 'Bao', reserve: 'Toan' })
  })

  it('samma person blir inte både ansvarig och reserv', () => {
    expect(responsibleFor({ responsibleId: 'e1', reserveId: 'e3' }, { responsibleId: 'e3', reserveId: null }, nameOf))
      .toEqual({ responsible: 'Lien', reserve: null })
  })

  it('inget inställt, eller borttagen anställd', () => {
    expect(responsibleFor(null, null, nameOf)).toEqual({ responsible: null, reserve: null })
    expect(responsibleFor({ responsibleId: 'gone', reserveId: null }, null, nameOf)).toEqual({ responsible: null, reserve: null })
  })
})

describe('resolveRestaurant', () => {
  const restaurants = [{ id: 'r1', name: 'Woso Triangeln' }, { id: 'r2', name: 'China Box' }, { id: 'r3', name: 'LUND' }]

  it('auto matchar på namn', () => {
    expect(resolveRestaurant('Izakai Lund', restaurants)?.id).toBe('r3')
    expect(resolveRestaurant('Chao', restaurants, 'auto')).toBeNull()
  })

  it('vald restaurang', () => {
    expect(resolveRestaurant('Chao', restaurants, 'manual', 'r2')?.name).toBe('China Box')
    expect(resolveRestaurant('Chao', restaurants, 'manual', 'saknas')).toBeNull()
  })

  it('"finns inte i schemat" även när namnet matchar', () => {
    expect(resolveRestaurant('Woso Triangeln', restaurants, 'none')).toBeNull()
  })
})

describe('matchRestaurant', () => {
  const restaurants = [{ name: 'Woso Emporia' }, { name: 'LUND' }, { name: 'China Box' }, { name: 'Bar' }]
  it('matchar samma namn och ett unikt ord', () => {
    expect(matchRestaurant('Woso Emporia', restaurants)?.name).toBe('Woso Emporia')
    expect(matchRestaurant('Izakai Lund', restaurants)?.name).toBe('LUND')
  })
  it('gissar inte', () => {
    expect(matchRestaurant('Chao', restaurants)).toBeNull()
    expect(matchRestaurant('Lager', restaurants)).toBeNull()
  })
})

// ── Kolumner ─────────────────────────────────────────────────────────────────

describe('buildColumns och sortColumns', () => {
  const locs = ['loc-A', 'loc-B', 'loc-C', 'loc-D'].map((id, i) => ({ id, sort: i }))
  const expectation = (locationId: string, vendor: string) => ({ locationId, vendor, hits: 6, observed: 6, usualTime: '14:00', lastDay: '2026-12-07', source: 'auto' as const })

  it('räknar status per leverantör och x/y', () => {
    const ordered = order({ location_id: 'loc-A', created_at: at(TODAY, '15:25'), items: [item({ product: gaoDen, quantity: 1 })] })
    const noOrder = order({ location_id: 'loc-A', created_at: at(TODAY, '10:12'), items: [], no_order_vendor: 'Easy Asia' })
    const cols = buildColumns({
      locationIds: ['loc-A'],
      orders: [ordered, noOrder],
      expectations: [expectation('loc-A', 'Kho'), expectation('loc-A', 'Tingstad'), expectation('loc-A', 'Easy Asia')],
      hiddenGaps: new Set(),
      duplicates: [],
      today: TODAY,
    })
    const col = cols.get('loc-A')!
    expect(col.vendors.map(v => [v.vendor, v.state])).toEqual([['Kho', 'ordered'], ['Easy Asia', 'no_order'], ['Tingstad', 'waiting']])
    expect([col.handled, col.total]).toEqual([2, 3])
    expect(col.bucket).toBe('attention')
  })

  it('väntas lugnt till den vanliga tiden, saknas efter den', () => {
    const base = { orders: [], hiddenGaps: new Set<string>(), duplicates: [], today: TODAY, locationIds: ['loc-A'] }
    const build = (clock: string, send: string | null) => buildColumns({
      ...base,
      expectations: [expectation('loc-A', 'Kho'), { ...expectation('loc-A', 'FDC'), usualTime: '15:00' }],
      isLate: (_, e) => clock > waitingDeadline(e, '13:00', send),
    }).get('loc-A')!
    const early = build('13:22', '20:30')
    expect(early.bucket).toBe('waiting')
    expect(waitingText(early.waiting)).toEqual({ late: '', coming: 'Väntas: Kho 14:00, FDC 15:00' })
    const later = build('14:10', '20:30')
    expect(later.bucket).toBe('attention')
    expect(waitingText(later.waiting)).toEqual({ late: 'Saknas: Kho', coming: 'Väntas ca 15:00: FDC' })
  })

  it('utskicket före den vanliga tiden är den riktiga gränsen; utan vanlig tid gäller kontrollen', () => {
    const e = expectation('loc-A', 'Kho')
    expect(waitingDeadline(e, '13:00', '13:30')).toBe('13:30')
    expect(waitingDeadline(e, '13:00', '20:30')).toBe('14:00')
    expect(waitingDeadline(e, '13:00', null)).toBe('14:00')
    expect(waitingDeadline({ ...e, usualTime: null }, '13:00', '20:30')).toBe('13:00')
    expect(waitingDeadline(null, '13:00', null)).toBe('13:00')
  })

  it('räknar en oväntad leverantör som beställd och hoppar över dolda', () => {
    const o = order({ location_id: 'loc-A', created_at: at(TODAY, '15:25'), items: [item({ product: tuiBe, quantity: 1 })] })
    const col = buildColumns({
      locationIds: ['loc-A'], orders: [o], expectations: [expectation('loc-A', 'Kho')],
      hiddenGaps: new Set(['loc-A|Kho']), duplicates: [], today: TODAY,
    }).get('loc-A')!
    expect(col.vendors.map(v => v.vendor)).toEqual(['Tingstad'])
    expect([col.handled, col.total, col.bucket]).toEqual([1, 1, 'open'])
  })

  it('lägger klara ordrar i historiken och sorterar kolumnerna efter behov', () => {
    const doneToday = order({ location_id: 'loc-A', status: 'done', created_at: at(TODAY, '09:00'), items: [item({ product: gaoDen, quantity: 1 })] })
    const doneOld = order({ location_id: 'loc-D', status: 'done', created_at: at(addDays(TODAY, -2), '09:00'), items: [item({ product: gaoDen, quantity: 1 })] })
    const openOld = order({ location_id: 'loc-C', created_at: at(addDays(TODAY, -1), '09:00'), items: [item({ product: gaoDen, quantity: 1 })] })
    const cols = buildColumns({
      locationIds: locs.map(l => l.id),
      orders: [doneToday, doneOld, openOld],
      expectations: [expectation('loc-B', 'Kho')],
      hiddenGaps: new Set(), duplicates: [], today: TODAY,
    })
    expect(cols.get('loc-A')).toMatchObject({ bucket: 'done', open: [], history: [doneToday] })
    expect(cols.get('loc-D')!.bucket).toBe('empty')
    const { active, empty } = sortColumns(locs, cols)
    expect(active.map(l => l.id)).toEqual(['loc-B', 'loc-C', 'loc-A'])
    expect(empty.map(l => l.id)).toEqual(['loc-D'])
  })

  it('visar dubblettordrar i rutan och inte bland de öppna', () => {
    const a = kho({ location_id: 'loc-A' })
    const b = kho({ location_id: 'loc-A', created_at: at(TODAY, '15:31') })
    const dups = findDuplicates([a, b])
    const col = buildColumns({ locationIds: ['loc-A'], orders: [a, b], expectations: [], hiddenGaps: new Set(), duplicates: dups, today: TODAY }).get('loc-A')!
    expect(col.open).toEqual([])
    expect(col.duplicates).toHaveLength(1)
    expect(col.bucket).toBe('attention')
  })
})

// ── Tider ────────────────────────────────────────────────────────────────────

describe('tider', () => {
  it('validerar format och ordning', () => {
    expect(validateTimes({ remind: '10:00', check: '13:00', send: '20:30' })).toBeNull()
    expect(validateTimes({ remind: '13:00', check: '13:00', send: '20:30' })).toMatch(/ordning/)
    expect(validateTimes({ remind: '10:00', check: '21:00', send: '20:30' })).toMatch(/ordning/)
    expect(validateTimes({ remind: '9:00', check: '13:00', send: '20:30' })).toMatch(/TT:MM/)
  })

  it('väljer helgtider på lördag och söndag', () => {
    expect(timesFor(DEFAULT_FLOW_SETTINGS, '2026-12-19').send).toBe('13:00')
    expect(timesFor(DEFAULT_FLOW_SETTINGS, '2026-12-20').send).toBe('13:00')
    expect(timesFor(DEFAULT_FLOW_SETTINGS, TODAY).send).toBe('20:30')
  })

  it('räknar ut stegen och nedräkningen till nästa', () => {
    const steps = flowSteps({ ...DEFAULT_FLOW_SETTINGS, autoSend: true }, new Date(at(TODAY, '16:42')), new Set(['remind']))
    expect(steps.map(s => [s.key, s.state])).toEqual([['remind', 'done'], ['check', 'passed'], ['send', 'next']])
    expect(steps[2]).toMatchObject({ enabled: true, minutesLeft: 228 })
    expect(steps[0].enabled).toBe(false)
  })

  it('ändrade tider gäller samma dag om tiden inte har passerat', () => {
    const now = new Date(at(TODAY, '12:00'))
    const later = { ...DEFAULT_FLOW_SETTINGS, weekday: { remind: '10:00', check: '14:00', send: '21:00' } }
    expect(flowSteps(later, now).map(s => s.state)).toEqual(['passed', 'next', 'later'])
  })
})

describe('aggregateVendorLines', () => {
  it('summerar per artikel och enhet och listar butikerna', () => {
    const lines = aggregateVendorLines(new Map([
      ['Lets Grab', [{ product: 'Hanh Tim', quantity: 2, unit: 'St' }, { product: 'Lax', quantity: 1, unit: 'Låda' }]],
      ['Woso Triangeln', [{ product: 'Hanh Tim', quantity: 1, unit: 'St' }, { product: 'Hanh Tim', quantity: 1, unit: 'kg' }]],
    ]))
    expect(lines[0]).toEqual({ product: 'Hanh Tim', unit: 'St', total: 3, stores: [{ name: 'Lets Grab', quantity: 2 }, { name: 'Woso Triangeln', quantity: 1 }] })
    expect(lines).toHaveLength(3)
  })
})

// ── Redan beställt och avvikande dagar ───────────────────────────────────────

describe('orderedEarly', () => {
  // TODAY är en måndag. Veckobeställning på måndagar i sex veckor.
  const weekly = act('Easy Asia', [1, 2, 3, 4, 5, 6])
  const on = (vendor: string, daysAgo: number): ActivityRow =>
    ({ location_id: 'loc-a', vendor, day: addDays(TODAY, -daysAgo), first_time: '12:00', kind: 'order' })

  it('veckans order som lades dagen före räknas som dagens', () => {
    const rows = [...weekly, on('Easy Asia', 1)]
    expect(orderedEarly(rows, TODAY).get('loc-a|Easy Asia')).toBe(addDays(TODAY, -1))
    expect(resolveExpectations(rows, TODAY, [])).toEqual([])
  })

  it('två dagar före räcker för en veckobeställning, tre dagar gör det inte', () => {
    expect(resolveExpectations([...weekly, on('Easy Asia', 2)], TODAY, [])).toEqual([])
    expect(resolveExpectations([...weekly, on('Easy Asia', 3)], TODAY, [])).toHaveLength(1)
  })

  it('en leverantör som beställs varje dag täcks aldrig av gårdagens order', () => {
    const daily = Array.from({ length: 30 }, (_, i) => on('Kho', i + 1))
    expect(orderedEarly(daily, TODAY).size).toBe(0)
    expect(resolveExpectations(daily, TODAY, [])).toHaveLength(1)
  })

  it('"ingen beställning" i går täcker inte dagens', () => {
    const rows = [...weekly, { ...on('Easy Asia', 1), kind: 'no_order' as const }]
    expect(resolveExpectations(rows, TODAY, [])).toHaveLength(1)
  })

  it('för få orderdagar: takten går inte att lita på', () => {
    expect(orderedEarly([...act('Easy Asia', [1, 2]), on('Easy Asia', 1)], TODAY).size).toBe(0)
  })

  it('fasta dagar är inställda för hand och väntas ändå', () => {
    const rows = [...weekly, on('Easy Asia', 1)]
    expect(resolveExpectations(rows, TODAY, [config('Easy Asia', 'fixed', [1])])).toHaveLength(1)
  })
})

describe('avvikande dagar per butik', () => {
  const kho = act('Kho', [1, 2, 3, 4, 5, 6])
  const over = (o: Partial<LocationDayOverride> = {}): LocationDayOverride =>
    ({ location_id: 'loc-a', vendor: 'Kho', day: TODAY, kind: 'order', order_by: '11:00', ...o })
  const none = (o: Partial<LocationDayOverride> = {}) => over({ kind: 'none', order_by: null, ...o })

  it('"ingen beställning" tar bort leverantören den dagen, bara i den butiken', () => {
    const rows = [...kho, ...act('Kho', [1, 2, 3, 4], { location_id: 'loc-b' }), ...act('FDC', [1, 2, 3, 4])]
    const result = resolveExpectations(rows, TODAY, [], undefined, [none()])
    expect(result.map(e => `${e.locationId} ${e.vendor}`).sort()).toEqual(['loc-a FDC', 'loc-b Kho'])
    // Nästa vecka gäller det vanliga igen
    expect(resolveExpectations(rows, addDays(TODAY, 7), [], undefined, [none()])).toHaveLength(3)
  })

  it('"ingen beställning" gäller också fasta dagar', () => {
    expect(resolveExpectations([], TODAY, [config('Kho', 'fixed', [1])], undefined, [none()])).toEqual([])
  })

  it('"beställ senast" väntar butiken den dagen fast det inte är dess dag', () => {
    // Kho beställs torsdagar. Måndag är avvikande dag i loc-a.
    const thursdays = kho.map(r => ({ ...r, day: addDays(r.day, 3) }))
    expect(resolveExpectations(thursdays, TODAY, [])).toEqual([])
    const [e] = resolveExpectations(thursdays, TODAY, [], undefined, [over()])
    expect(e).toMatchObject({ locationId: 'loc-a', vendor: 'Kho', source: 'fixed' })
  })

  it('"beställ senast" väntas även när veckans order nyss lades, och även för "aldrig"', () => {
    const rows = [...kho, { location_id: 'loc-a', vendor: 'Kho', day: addDays(TODAY, -1), first_time: '12:00', kind: 'order' as const }]
    expect(resolveExpectations(rows, TODAY, [])).toEqual([])
    expect(resolveExpectations(rows, TODAY, [], undefined, [over()])).toHaveLength(1)
    expect(resolveExpectations([], TODAY, [config('Kho', 'off')], undefined, [over()])).toHaveLength(1)
  })

  it('butikens tid flyttar hela leverantörens utskick den dagen', () => {
    const [v] = withDayOverrides([{ id: 'v1', name: 'Kho', send_weekday: '14:00', last_weekday: '17:30' }], [over()])
    expect(ownSendTime(v, TODAY)).toBe('11:00')
    expect(sendStepKey(v, TODAY)).toBe('send:v1')
    expect(lastTimeFor(v, TODAY)).toBe('17:30')
    // Dagen efter gäller det vanliga
    expect(ownSendTime(v, addDays(TODAY, 1))).toBe('14:00')
  })

  it('flera butiker samma dag: den tidigaste tiden gäller', () => {
    const [v] = withDayOverrides([{ id: 'v1', name: 'Kho' }], [over({ order_by: '12:00' }), over({ location_id: 'loc-b', order_by: '10:30' })])
    expect(sendTimeFor(DEFAULT_FLOW_SETTINGS, v, TODAY)).toBe('10:30')
    expect(sendStepKey(v, addDays(TODAY, 1))).toBe('send')
  })

  it('"ingen beställning" ändrar inte leverantörens tider, och andra leverantörer rörs inte', () => {
    const [a, b] = withDayOverrides([{ id: 'v1', name: 'Kho', send_weekday: '14:00' }, { id: 'v2', name: 'FDC' }], [none(), over({ vendor: 'Gustav' })])
    expect(ownSendTime(a, TODAY)).toBe('14:00')
    expect(ownSendTime(b, TODAY)).toBeNull()
  })

  it('utskick som flyttas förbi den vanliga sista tiden: ingen sista tid den dagen', () => {
    const [v] = withDayOverrides([{ id: 'v1', name: 'Kho', send_weekday: '14:00', last_weekday: '17:30' }], [over({ order_by: '18:00' })])
    expect(lastTimeFor(v, TODAY)).toBeNull()
  })

  it('beskriver avvikelsen', () => {
    expect(locationOverrideText(over())).toBe('senast 11:00')
    expect(locationOverrideText(none())).toBe('ingen beställning')
  })
})

describe('avvikande dagar för hela verksamheter', () => {
  // TODAY är en måndag och Kho och FDC beställs på måndagar i loc-a, Kho även i loc-b
  const rows = [
    ...act('Kho', [1, 2, 3, 4, 5, 6]), ...act('FDC', [1, 2, 3, 4, 5, 6]),
    ...act('Kho', [1, 2, 3, 4, 5, 6], { location_id: 'loc-b' }),
  ]
  const SUNDAY = addDays(TODAY, -1)
  const closed = (o: Partial<LocationDeviation> = {}): LocationDeviation =>
    ({ location_ids: ['loc-a'], from_day: TODAY, to_day: TODAY, kind: 'closed', order_by: null, order_before: false, ...o })
  const timed = (o: Partial<LocationDeviation> = {}) => closed({ kind: 'time', order_by: '10:00', ...o })
  const expected = (day: string, devs: LocationDeviation[], own: LocationDayOverride[] = [], configs = [] as Parameters<typeof resolveExpectations>[2]) =>
    resolveExpectations(rows, day, configs, undefined, expandDeviations(devs, own, rows, configs, [day]))
      .map(e => `${e.locationId} ${e.vendor}`).sort()

  it('utan avvikelser ändras inget', () => {
    const own: LocationDayOverride[] = []
    expect(expandDeviations([], own, rows, [], [TODAY])).toBe(own)
  })

  it('stängt: inget väntas i de valda butikerna, övriga rörs inte', () => {
    expect(expected(TODAY, [closed()])).toEqual(['loc-b Kho'])
    expect(expected(TODAY, [closed({ location_ids: ['loc-a', 'loc-b'] })])).toEqual([])
    expect(expected(SUNDAY, [closed()])).toEqual([])
  })

  it('stängt gäller hela perioden och även fasta dagar', () => {
    const dev = closed({ from_day: addDays(TODAY, -3), to_day: addDays(TODAY, 3) })
    expect(expected(TODAY, [dev], [], [config('Gustav', 'fixed', [1])])).toEqual(['loc-b Kho'])
  })

  it('beställ dagen före: väntas sista öppna dagen i stället, med leverantörens vanliga tid', () => {
    const dev = closed({ order_before: true })
    expect(expected(SUNDAY, [dev])).toEqual(['loc-a FDC', 'loc-a Kho'])
    expect(expected(TODAY, [dev])).toEqual(['loc-b Kho'])
    const [v] = withDayOverrides([{ id: 'v1', name: 'Kho', send_weekend: '14:00' }], expandDeviations([dev], [], rows, [], [SUNDAY]))
    expect(ownSendTime(v, SUNDAY)).toBe('14:00')
  })

  it('beställ dagen före hoppar över en annan stängd period intill', () => {
    const sunday = closed({ from_day: addDays(TODAY, -2), to_day: SUNDAY })
    const dev = closed({ order_before: true })
    expect(openDayBefore([sunday, dev], 'loc-a', TODAY)).toBe(addDays(TODAY, -3))
    expect(expected(addDays(TODAY, -3), [sunday, dev])).toEqual(['loc-a FDC', 'loc-a Kho'])
    expect(expected(SUNDAY, [sunday, dev])).toEqual([])
  })

  it('beställt redan två dagar före: veckans order flyttas inte', () => {
    const early = [...rows, { location_id: 'loc-a', vendor: 'Kho', day: addDays(TODAY, -2), first_time: '12:00', kind: 'order' as const }]
    const moved = expandDeviations([closed({ order_before: true })], [], early, [], [SUNDAY])
    expect(moved.map(o => o.vendor)).toEqual(['FDC'])
  })

  it('beställ senast: tiden flyttar utskicket för det som brukar beställas den dagen', () => {
    const over = expandDeviations([timed()], [], rows, [], [SUNDAY, TODAY])
    const [kho, gustav] = withDayOverrides([{ id: 'v1', name: 'Kho', send_weekday: '14:00' }, { id: 'v2', name: 'Gustav', send_weekday: '11:15' }], over)
    expect(ownSendTime(kho, TODAY)).toBe('10:00')
    expect(ownSendTime(gustav, TODAY)).toBe('11:15')
    expect(over.every(o => o.day === TODAY)).toBe(true)
  })

  it('flyttad beställning till en dag med egen tid följer den tiden', () => {
    const over = expandDeviations([closed({ order_before: true }), timed({ from_day: SUNDAY, to_day: SUNDAY })], [], rows, [], [SUNDAY])
    expect(over.map(o => o.order_by)).toEqual(['10:00', '10:00'])
  })

  it('egen avvikelse för butik och leverantör vinner', () => {
    const own: LocationDayOverride = { location_id: 'loc-a', vendor: 'Kho', day: TODAY, kind: 'order', order_by: '09:00' }
    expect(expected(TODAY, [closed()], [own])).toEqual(['loc-a Kho', 'loc-b Kho'])
  })
})
