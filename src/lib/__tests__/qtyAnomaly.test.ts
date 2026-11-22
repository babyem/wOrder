import { describe, it, expect } from 'vitest'
import { baseline, checkQty, orderFactor, suggestFix, explainQty, flagOrders, worstLevel, type HistoryPoint, type QtyHistoryRow } from '../qtyAnomaly'
import { order, item, product } from './fixtures'

// Historik nyast först, en order var tredje dag bakåt från 2026-10-26
const hist = (qtys: number[], everyDays = 3, newest = '2026-10-26T09:00:00Z'): HistoryPoint[] =>
  qtys.map((qty, i) => ({ qty, at: new Date(new Date(newest).getTime() - i * everyDays * 86_400_000).toISOString() }))

const NEXT = '2026-10-29T09:00:00Z' // tre dagar efter senaste, alltså normalt uppehåll

describe('baseline', () => {
  it('kräver minst 4 tidigare ordrar', () => {
    expect(baseline(hist([4, 4, 4]))).toBeNull()
    expect(baseline(hist([4, 4, 4, 4]))?.usual).toBe(4)
  })

  it('räknar median, min, max, svängning och vanligt uppehåll', () => {
    const b = baseline(hist([4, 6, 6, 4, 1, 3, 5, 6]))!
    expect(b.usual).toBe(4.5)
    expect(b.min).toBe(1)
    expect(b.max).toBe(6)
    expect(b.swing).toBeCloseTo(1.5 * 1.4826, 3)
    expect(b.usualGap).toBeCloseTo(3, 5)
  })
})

describe('checkQty', () => {
  it('Cola Zero 11 när den brukar 4–6 → gul', () => {
    const c = checkQty({ qty: 11, orderedAt: NEXT, history: hist([4, 6, 6, 4, 1, 3, 5, 6]) })!
    expect(c.level).toBe('amber')
    expect(c.z).toBeGreaterThan(2)
  })

  it('extra nolla → röd, och förslaget är antalet utan nollan', () => {
    const c = checkQty({ qty: 40, orderedAt: NEXT, history: hist([4, 3, 4, 5, 4, 4, 3, 4]) })!
    expect(c.level).toBe('red')
    expect(c.suggested).toBe(4)
  })

  it('små tal larmar inte: 1 → 2 lådor gurka', () => {
    const c = checkQty({ qty: 2, orderedAt: NEXT, history: hist([1, 1, 1, 1, 1, 1, 1, 1]) })!
    expect(c.level).toBeNull()
  })

  it('aldrig varning om antalet inte är över det högsta hittills', () => {
    const c = checkQty({ qty: 9, orderedAt: NEXT, history: hist([3, 3, 9, 3, 3, 3, 3, 3]) })!
    expect(c.level).toBeNull()
  })

  it('en vara som svänger mycket tål mer än en stabil (båda dubblas)', () => {
    const stable = checkQty({ qty: 10, orderedAt: NEXT, history: hist([5, 5, 5, 5, 5, 5, 5, 5]) })!
    const volatile = checkQty({ qty: 30, orderedAt: NEXT, history: hist([8, 25, 12, 22, 9, 18, 24, 10]) })!
    expect(stable.level).toBe('amber')
    expect(volatile.level).toBeNull()
  })

  it('långt uppehåll räknar med fler och kan ta bort varningen', () => {
    const history = hist([4, 4, 5, 4, 4, 5, 4, 4])
    const normal = checkQty({ qty: 9, orderedAt: NEXT, history })!
    const late = checkQty({ qty: 9, orderedAt: '2026-11-01T09:00:00Z', history })! // 6 dagar i stället för 3
    expect(normal.level).toBe('amber')
    expect(late.gapFactor).toBe(2)
    expect(late.level).toBeNull()
  })

  it('stor order (event) räknar med mer på varje rad', () => {
    const history = hist([4, 4, 5, 4, 4, 5, 4, 4])
    expect(checkQty({ qty: 9, orderedAt: NEXT, history })!.level).toBe('amber')
    expect(checkQty({ qty: 9, orderedAt: NEXT, history, orderFactor: 2 })!.level).toBeNull()
  })

  it('andra butiker ökar samma dag → varningen sänks ett steg', () => {
    const history = hist([4, 3, 4, 5, 4, 4, 3, 4])
    const peers = [{ qty: 4, usual: 2 }]
    expect(checkQty({ qty: 9, orderedAt: NEXT, history, peers })!.level).toBeNull()
    const red = checkQty({ qty: 40, orderedAt: NEXT, history, peers })!
    expect(red.level).toBe('amber')
    expect(red.downgraded).toBe(true)
  })

  it('andra butiker med vanligt antal räknas inte som trend', () => {
    const c = checkQty({ qty: 9, orderedAt: NEXT, history: hist([4, 3, 4, 5, 4, 4, 3, 4]), peers: [{ qty: 2, usual: 2 }, { qty: 3, usual: null }] })!
    expect(c.peersUp).toBe(0)
    expect(c.level).toBe('amber')
  })

  it('lugnare känslighet kräver större avvikelse', () => {
    const history = hist([4, 6, 6, 4, 1, 3, 5, 6])
    expect(checkQty({ qty: 11, orderedAt: NEXT, history, sensitivity: 'normal' })!.level).toBe('amber')
    expect(checkQty({ qty: 11, orderedAt: NEXT, history, sensitivity: 'quiet' })!.level).toBeNull()
  })

  it('ovanligt lite → låg', () => {
    const c = checkQty({ qty: 2, orderedAt: NEXT, history: hist([14, 16, 15, 14, 13, 15, 16, 14]) })!
    expect(c.level).toBe('low')
    expect(c.suggested).toBe(15)
  })

  it('låg kräver att det vanliga är minst 4', () => {
    expect(checkQty({ qty: 1, orderedAt: NEXT, history: hist([3, 3, 3, 3, 3, 3, 3, 3]) })!.level).toBeNull()
  })
})

describe('orderFactor', () => {
  it('kräver minst 3 rader och 30 % större order', () => {
    expect(orderFactor([{ qty: 8, usual: 4 }, { qty: 6, usual: 3 }])).toBe(1)
    expect(orderFactor([{ qty: 5, usual: 4 }, { qty: 3, usual: 3 }, { qty: 2, usual: 2 }])).toBe(1)
    expect(orderFactor([{ qty: 6, usual: 4 }, { qty: 6, usual: 4 }, { qty: 6, usual: 4 }])).toBe(1.5)
  })

  it('taket är 2', () => {
    expect(orderFactor([{ qty: 30, usual: 4 }, { qty: 30, usual: 4 }, { qty: 30, usual: 4 }])).toBe(2)
  })
})

describe('suggestFix', () => {
  const base = baseline(hist([4, 3, 4, 5, 4, 4, 3, 4]))!
  it('dubbeltryck 44 → 4', () => expect(suggestFix(44, 'red', base, 4)).toBe(4))
  it('felslag som inte landar nära det vanliga → väntat antal', () => expect(suggestFix(11, 'amber', base, 4.2)).toBe(4))
})

describe('explainQty', () => {
  it('förklarar vanligt antal, max och uppehåll', () => {
    const c = checkQty({ qty: 11, orderedAt: '2026-11-02T09:00:00Z', history: hist([4, 6, 6, 4, 1, 3, 5, 6]) })!
    const lines = explainQty(c, 'Flak')
    expect(lines[0]).toMatch(/^Brukar 4,5 flak, svänger ±/)
    expect(lines[1]).toBe('Högst 6 och lägst 1 de senaste 8 ordrarna')
    expect(lines.some(l => l.startsWith('7 dagar sedan senast'))).toBe(true)
  })
})

describe('flagOrders', () => {
  const cola = product({ name: 'Cola Zero 33cl', unit: 'Flak', vendor: 'Tingstad' })
  const pepsi = product({ name: 'Pepsi Max', unit: 'Flak', vendor: 'Tingstad' })
  const row = (orderId: string, productId: string, qtys: number[]): QtyHistoryRow => {
    const h = hist(qtys)
    return { order_id: orderId, product_id: productId, hist_qty: h.map(x => x.qty), hist_at: h.map(x => x.at), peers: [] }
  }

  it('flaggar avvikande rader i väntande ordrar', () => {
    const o = order({ created_at: NEXT, locationName: 'Lets Grab', items: [item({ product: cola, quantity: 11 }), item({ product: pepsi, quantity: 5 })] })
    const flags = flagOrders([o], [row(o.id, cola.id, [4, 6, 6, 4, 1, 3, 5, 6]), row(o.id, pepsi.id, [5, 5, 4, 6, 5, 5, 4, 5])])
    expect(flags).toHaveLength(1)
    expect(flags[0]).toMatchObject({ productName: 'Cola Zero 33cl', vendor: 'Tingstad', unit: 'Flak', locationName: 'Lets Grab' })
    expect(flags[0].check.level).toBe('amber')
    expect(worstLevel(flags)).toBe('amber')
  })

  it('två felslag i en liten order förklarar inte bort varandra som "stor order"', () => {
    const sallad = product({ name: 'Sallad Nap', unit: 'Kartong', vendor: 'Tingstad' })
    const o = order({ created_at: NEXT, items: [item({ product: pepsi, quantity: 5 }), item({ product: cola, quantity: 11 }), item({ product: sallad, quantity: 31 })] })
    const flags = flagOrders([o], [
      row(o.id, pepsi.id, [5, 5, 4, 6, 5, 5, 4, 5]),
      row(o.id, cola.id, [4, 6, 6, 4, 1, 3, 5, 6]),
      row(o.id, sallad.id, [14, 16, 15, 14, 13, 15, 16, 14]),
    ])
    expect(flags.map(f => f.productName).sort()).toEqual(['Cola Zero 33cl', 'Sallad Nap'])
  })

  it('en hel order som är dubbelt så stor (event) larmar inte på varje rad', () => {
    const ps = ['a', 'b', 'c', 'd', 'e'].map(n => product({ name: n }))
    const o = order({ created_at: NEXT, items: ps.map(pr => item({ product: pr, quantity: 10 })) })
    const flags = flagOrders([o], ps.map(pr => row(o.id, pr.id, [5, 5, 4, 6, 5, 5, 4, 5])))
    expect(flags).toHaveLength(0)
  })

  it('"Stämmer" tystar varningen tills antalet ändras', () => {
    const confirmed = order({ created_at: NEXT, items: [item({ product: cola, quantity: 11, qty_confirmed: 11 })] })
    const changed = order({ created_at: NEXT, items: [item({ product: cola, quantity: 12, qty_confirmed: 11 })] })
    const rows = [row(confirmed.id, cola.id, [4, 6, 6, 4, 1, 3, 5, 6]), row(changed.id, cola.id, [4, 6, 6, 4, 1, 3, 5, 6])]
    const flags = flagOrders([confirmed, changed], rows)
    expect(flags.map(f => f.orderId)).toEqual([changed.id])
  })

  it('samma produkt på två rader räknas ihop', () => {
    const o = order({ created_at: NEXT, items: [item({ product: cola, quantity: 5 }), item({ product: cola, quantity: 6 })] })
    const flags = flagOrders([o], [row(o.id, cola.id, [4, 6, 6, 4, 1, 3, 5, 6])])
    expect(flags).toHaveLength(1)
    expect(flags[0].check.qty).toBe(11)
    expect(flags[0].itemIds).toHaveLength(2)
  })

  it('hoppar över klara ordrar och "ingen beställning"', () => {
    const done = order({ created_at: NEXT, status: 'done', items: [item({ product: cola, quantity: 40 })] })
    const flags = flagOrders([done], [row(done.id, cola.id, [4, 4, 4, 4, 4, 4, 4, 4])])
    expect(flags).toHaveLength(0)
  })
})
