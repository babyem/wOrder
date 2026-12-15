import { describe, expect, it } from 'vitest'
import { stockholmInstant, type ExtraSend } from '../orderFlow'
import { earlierOrders, extraOrderNotes, findRepeats, linesText, repeatKey, repeatedLines } from '../repeatOrder'
import { item, order, product } from './fixtures'

const TODAY = '2026-12-15' // tisdag
const at = (hhmm: string, day = TODAY) => stockholmInstant(day, hhmm).toISOString()
const lax = product({ name: 'Lax Bowl', vendor: 'Kho' })
const hanh = product({ name: 'Hanh Tim', vendor: 'Kho' })
const ris = product({ name: 'Ris', vendor: 'Kho' })
const gurka = product({ name: 'Gurka', vendor: 'Gården Malmö' })

const sent = order({
  id: 'first', created_at: at('10:54'), done_vendors: ['Kho'],
  items: [item({ product: lax, quantity: 2 }), item({ product: hanh, quantity: 1 }), item({ product: gurka, quantity: 3 })],
})
const late = order({
  id: 'second', created_at: at('14:51'),
  items: [item({ product: lax, quantity: 4 }), item({ product: ris, quantity: 1 })],
})
const loc = sent.location_id

describe('earlierOrders', () => {
  const q = { locationId: loc, vendor: 'Kho', before: at('15:00') }

  it('ger dagens ordrar till leverantören med tid och varor', () => {
    const [e] = earlierOrders([sent], q)
    expect(e).toMatchObject({ orderId: 'first', at: '10:54', sent: true })
    expect(linesText(e.lines)).toBe('Lax Bowl 2, Hanh Tim 1')
  })

  it('en leverantör som inte är klar är inte skickad, en klar order är det för alla', () => {
    expect(earlierOrders([sent], { ...q, vendor: 'Gården Malmö' })[0].sent).toBe(false)
    expect(earlierOrders([{ ...sent, status: 'done', done_vendors: [] }], q)[0].sent).toBe(true)
  })

  it('räknar inte andra butiker, gårdagen, borttagna, stoppade eller senare ordrar', () => {
    const others = [
      { ...sent, location_id: 'loc-annan' },
      { ...sent, created_at: at('22:30', '2026-12-14') },
      { ...sent, deleted_at: at('11:00') },
      { ...sent, status: 'stopped' as const },
      { ...sent, created_at: at('16:00') },
    ]
    expect(earlierOrders(others, q)).toEqual([])
  })

  it('dagen är svensk tid: 00:30 hör till i dag', () => {
    expect(earlierOrders([{ ...sent, created_at: at('00:30') }], q)).toHaveLength(1)
  })

  it('strukna rader räknas inte och samma vara summeras', () => {
    const o = order({ created_at: at('10:00'), items: [
      item({ product: lax, quantity: 2 }), item({ product: lax, quantity: 1 }), item({ product: ris, quantity: 5, notify_excluded: true }),
    ] })
    expect(linesText(earlierOrders([o], q)[0].lines)).toBe('Lax Bowl 3')
  })

  it('följer den leverantör raden är flyttad till', () => {
    const o = order({ created_at: at('10:00'), items: [item({ product: gurka, quantity: 2, vendor_override: 'Kho' })] })
    expect(earlierOrders([o], q)).toHaveLength(1)
    expect(earlierOrders([o], { ...q, vendor: 'Gården Malmö' })).toEqual([])
  })
})

describe('findRepeats', () => {
  it('visar varorna som redan är skickade samma dag, med det tidigare antalet', () => {
    const r = findRepeats([late, sent])
    expect([...r.keys()]).toEqual([repeatKey('second', 'Kho')])
    const hit = r.get(repeatKey('second', 'Kho'))!
    expect(hit.at).toBe('10:54')
    expect(linesText(hit.lines)).toBe('Lax Bowl 2')
  })

  it('andra varor är ingen upprepning', () => {
    expect(findRepeats([{ ...late, items: [item({ product: ris, quantity: 1 })] }, sent]).size).toBe(0)
  })

  it('två öppna ordrar lämnas till dubblettrutan', () => {
    expect(findRepeats([late, { ...sent, done_vendors: [] }]).size).toBe(0)
  })

  it('klara ordrar och klara leverantörer får ingen rad', () => {
    expect(findRepeats([{ ...late, status: 'done' }, sent]).size).toBe(0)
    expect(findRepeats([{ ...late, done_vendors: ['Kho'] }, sent]).size).toBe(0)
  })

  it('summerar flera tidigare ordrar', () => {
    const second = { ...sent, id: 'mid', created_at: at('11:30') }
    const hit = findRepeats([late, second, sent]).get(repeatKey('second', 'Kho'))!
    expect(hit.at).toBe('10:54 och 11:30')
    expect(linesText(hit.lines)).toBe('Lax Bowl 4')
  })
})

describe('extraOrderNotes', () => {
  const plan = (over: Partial<ExtraSend> = {}) => [{ vendor: 'Kho', action: 'send' as const, reason: null, at: new Date(at('15:05')), ...over }]

  it('ny vara: säger att det redan är skickat och när den här går', () => {
    const extra = { ...late, items: [item({ product: ris, quantity: 1 })] }
    expect(extraOrderNotes(extra, [sent], plan())).toEqual([{
      vendor: 'Kho', extra: true, text: ['Beställde även 10:54, redan skickat', 'Skickas automatiskt ca 15:05'],
    }])
  })

  it('samma vara igen: säger vilken, och att den inte går av sig själv', () => {
    expect(extraOrderNotes(late, [sent], plan({ action: 'hold', reason: 'repeat' }))[0].text)
      .toEqual(['Beställde även 10:54, redan skickat', 'Samma varor då: Lax Bowl 2', 'Skickas inte av sig själv, kolla på tavlan'])
  })

  it('första ordern efter utskicket är sen men inte extra', () => {
    expect(extraOrderNotes(late, [], plan())).toEqual([{ vendor: 'Kho', extra: false, text: ['Skickas automatiskt ca 15:05'] }])
    expect(extraOrderNotes(late, [], plan({ action: 'hold', reason: 'qty' }))[0].text).toEqual(['Skickas inte av sig själv (ovanligt antal), kolla på tavlan'])
  })

  it('inget att säga om en order i tid, eller om en leverantör som alltid sköts för hand', () => {
    expect(extraOrderNotes(late, [], [])).toEqual([])
    expect(extraOrderNotes(late, [], plan({ action: 'hold', reason: 'special' }))).toEqual([])
  })
})

describe('repeatedLines', () => {
  it('jämför på produkt', () => {
    const earlier = earlierOrders([sent], { locationId: loc, vendor: 'Kho', before: at('15:00') })
    expect(repeatedLines([{ productId: ris.id }], earlier)).toEqual([])
    expect(linesText(repeatedLines([{ productId: lax.id }, { productId: ris.id }], earlier))).toBe('Lax Bowl 2')
  })
})
