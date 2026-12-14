import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FLOW_SETTINGS, autoSendRoute, autoSendSummary, autoSendWindowStart, dueSendStep, findDuplicates,
  orderEmail, planAutoSend, stockholmInstant, type AutoVendorInfo, type FlowSettings, type LastSend, type StepKey,
} from '../orderFlow'
import { item, order, product } from './fixtures'
import { cardAutoSendMap, replacesDone } from '../autoSendCard'

const MONDAY = '2026-12-14'
const ON: FlowSettings = { ...DEFAULT_FLOW_SETTINGS, autoSend: true }
const none = new Set<StepKey>()
const at = (day: string, hhmm: string) => stockholmInstant(day, hhmm)

const gardenEmail = { type: 'email', value: 'order@garden.test' }
const VENDORS: AutoVendorInfo[] = [
  { name: 'Gården Malmö', contacts: [gardenEmail, { type: 'phone', value: '0701' }] },
  { name: 'Kho', contacts: [{ type: 'email', value: 'kho@test' }, { type: 'phone', value: '0702' }] },
  { name: 'Nassim', contacts: [{ type: 'email', value: 'a@nassim.test', label: 'Svenskcater' }, { type: 'email', value: 'order@nassim.test' }] },
  { name: 'Tingstad', contacts: [{ type: 'email', value: 'order@tingstad.test' }] },
  { name: 'FDC', contacts: [{ type: 'email', value: 'info@fdc.test' }] },
]
const LAST: LastSend[] = [
  { vendor_name: 'Gården Malmö', channel: 'email', contact_value: 'ORDER@garden.test ' },
  { vendor_name: 'Kho', channel: 'sms', contact_value: '0702' },
  { vendor_name: 'Nassim', channel: 'email', contact_value: 'order@nassim.test' },
]

describe('stockholmInstant och fönstret', () => {
  it('räknar Stockholmstid till rätt ögonblick, vinter och sommar', () => {
    expect(stockholmInstant('2026-12-14', '20:30').toISOString()).toBe('2026-12-14T19:30:00.000Z')
    expect(stockholmInstant('2026-07-01', '20:30').toISOString()).toBe('2026-07-01T18:30:00.000Z')
  })

  it('dagens utskick tar ordrar sedan gårdagens utskickstid (helg 13:00)', () => {
    // Måndag: söndagens utskick var 13:00
    expect(autoSendWindowStart(ON, MONDAY).toISOString()).toBe('2026-12-13T12:00:00.000Z')
    // Tisdag: måndagens utskick var 20:30
    expect(autoSendWindowStart(ON, '2026-12-15').toISOString()).toBe('2026-12-14T19:30:00.000Z')
  })
})

describe('dueSendStep', () => {
  it('bara när automatiskt utskick är på, från tiden och 30 minuter framåt', () => {
    expect(dueSendStep(DEFAULT_FLOW_SETTINGS, at(MONDAY, '20:35'), none)).toBe(false)
    expect(dueSendStep(ON, at(MONDAY, '20:29'), none)).toBe(false)
    expect(dueSendStep(ON, at(MONDAY, '20:30'), none)).toBe(true)
    expect(dueSendStep(ON, at(MONDAY, '20:59'), none)).toBe(true)
    expect(dueSendStep(ON, at(MONDAY, '21:00'), none)).toBe(false)
  })

  it('aldrig två gånger samma dag', () => {
    expect(dueSendStep(ON, at(MONDAY, '20:35'), new Set<StepKey>(['send']))).toBe(false)
  })

  it('tiden flyttad i dag efter att den passerat: väntar till i morgon', () => {
    expect(dueSendStep(ON, at(MONDAY, '20:40'), none, at(MONDAY, '20:35'))).toBe(false)
    expect(dueSendStep(ON, at(MONDAY, '20:40'), none, at(MONDAY, '18:00'))).toBe(true)
  })

  it('helg: 13:00', () => {
    expect(dueSendStep(ON, at('2026-12-13', '13:05'), none)).toBe(true)
    expect(dueSendStep(ON, at('2026-12-13', '20:35'), none)).toBe(false)
  })
})

describe('autoSendRoute', () => {
  const route = (name: string) => autoSendRoute(VENDORS.find(v => v.name === name), LAST.find(l => l.vendor_name === name))

  it('senast via e-post: samma adress igen', () => {
    expect(route('Gården Malmö')).toEqual({ kind: 'email', email: 'order@garden.test', label: null })
    expect(route('Nassim')).toEqual({ kind: 'email', email: 'order@nassim.test', label: null })
  })

  it('senast via SMS: för hand', () => {
    expect(route('Kho')).toEqual({ kind: 'hold', reason: 'sms' })
  })

  it('Tingstad och Chefs Culinar: alltid för hand', () => {
    expect(route('Tingstad')).toEqual({ kind: 'hold', reason: 'special' })
    expect(autoSendRoute({ name: 'Chefs Culinar', contacts: [{ type: 'email', value: 'x@y' }] }, null).kind).toBe('hold')
  })

  it('utan historik: bara en ensam e-postadress utan telefon', () => {
    expect(route('FDC')).toEqual({ kind: 'email', email: 'info@fdc.test', label: null })
    expect(autoSendRoute({ name: 'Ny', contacts: [{ type: 'email', value: 'a@b' }, { type: 'phone', value: '1' }] }, null))
      .toEqual({ kind: 'hold', reason: 'choose' })
    expect(autoSendRoute({ name: 'Ny', contacts: [{ type: 'email', value: 'a@b' }, { type: 'email', value: 'c@d' }] }, null))
      .toEqual({ kind: 'hold', reason: 'choose' })
    expect(autoSendRoute({ name: 'Ny', contacts: [{ type: 'phone', value: '1' }] }, null)).toEqual({ kind: 'hold', reason: 'no_email' })
  })

  it('adressen från senaste mailet är borttagen: ensam kvarvarande adress gäller', () => {
    expect(autoSendRoute({ name: 'G', contacts: [{ type: 'email', value: 'ny@g' }, { type: 'phone', value: '1' }] },
      { vendor_name: 'G', channel: 'email', contact_value: 'gammal@g' })).toEqual({ kind: 'email', email: 'ny@g', label: null })
  })
})

describe('planAutoSend', () => {
  const garden = product({ name: 'Gurka', vendor: 'Gården Malmö' })
  const tomat = product({ name: 'Tomat', vendor: 'Gården Malmö' })
  const kho = product({ name: 'Ris', vendor: 'Kho' })
  const since = autoSendWindowStart(ON, MONDAY)
  const base = { since, qtyFlagged: new Set<string>(), vendors: VENDORS, lastSends: LAST }

  it('skickar e-postleverantörer, håller SMS-leverantörer', () => {
    const o = order({ created_at: at(MONDAY, '11:00').toISOString(), items: [item({ product: garden, quantity: 2 }), item({ product: kho, quantity: 1 })] })
    const plan = planAutoSend({ ...base, orders: [o], duplicates: [] })
    expect(plan.map(d => [d.vendor, d.action, d.reason, d.email])).toEqual([
      ['Gården Malmö', 'send', null, 'order@garden.test'],
      ['Kho', 'hold', 'sms', null],
    ])
  })

  it('dubbletter hålls kvar; ordrar till olika leverantörer flaggas inte', () => {
    const a = order({ created_at: at(MONDAY, '10:00').toISOString(), items: [item({ product: garden, quantity: 2 })] })
    const b = order({ created_at: at(MONDAY, '11:00').toISOString(), items: [item({ product: garden, quantity: 3 }), item({ product: kho, quantity: 1 })] })
    const plan = planAutoSend({ ...base, orders: [a, b], duplicates: findDuplicates([a, b]) })
    expect(plan.filter(d => d.reason === 'duplicate').map(d => [d.orderId, d.vendor])).toEqual([[a.id, 'Gården Malmö'], [b.id, 'Gården Malmö']])
    expect(plan.find(d => d.orderId === b.id && d.vendor === 'Kho')?.reason).toBe('sms')
  })

  it('"Behåll båda": inte längre dubblett, båda skickas', () => {
    const a = order({ created_at: at(MONDAY, '10:00').toISOString(), items: [item({ product: garden, quantity: 2 })] })
    const b = order({ created_at: at(MONDAY, '11:00').toISOString(), items: [item({ product: garden, quantity: 3 })] })
    const kept = new Set(findDuplicates([a, b]).map(g => g.key))
    const plan = planAutoSend({ ...base, orders: [a, b], duplicates: findDuplicates([a, b], kept) })
    expect(plan.map(d => d.action)).toEqual(['send', 'send'])
  })

  it('"Ovanligt antal" hålls kvar', () => {
    const o = order({ created_at: at(MONDAY, '11:00').toISOString(), items: [item({ product: garden, quantity: 40 })] })
    const plan = planAutoSend({ ...base, orders: [o], duplicates: [], qtyFlagged: new Set([`${o.id}|Gården Malmö`]) })
    expect(plan[0]).toMatchObject({ action: 'hold', reason: 'qty' })
  })

  it('hoppar över klara leverantörer, strukna rader, gamla, stoppade och borttagna ordrar', () => {
    const t = at(MONDAY, '11:00').toISOString()
    const orders = [
      order({ created_at: t, done_vendors: ['Gården Malmö'], items: [item({ product: garden, quantity: 1 })] }),
      order({ created_at: t, items: [item({ product: tomat, quantity: 1, notify_excluded: true })] }),
      order({ created_at: at('2026-12-13', '12:00').toISOString(), items: [item({ product: garden, quantity: 1 })] }),
      order({ created_at: t, status: 'stopped', items: [item({ product: garden, quantity: 1 })] }),
      order({ created_at: t, deleted_at: t, items: [item({ product: garden, quantity: 1 })] }),
      order({ created_at: t, no_order_vendor: 'Gården Malmö' }),
    ]
    expect(planAutoSend({ ...base, orders, duplicates: [] })).toEqual([])
  })

  it('vara flyttad till annan leverantör följer med', () => {
    const o = order({ created_at: at(MONDAY, '11:00').toISOString(), items: [item({ product: kho, quantity: 1, vendor_override: 'Gården Malmö' })] })
    expect(planAutoSend({ ...base, orders: [o], duplicates: [] }).map(d => [d.vendor, d.action])).toEqual([['Gården Malmö', 'send']])
  })
})

describe('orderEmail', () => {
  it('samma text som Order-knappen: leverantörens namn på varan, enhet, struket utelämnas', () => {
    const p1 = product({ name: 'Gurka', vendor_name: 'Gurka slang', vendor: 'Gården Malmö', unit: 'låda' })
    const p2 = product({ name: 'Tomat', vendor: 'Gården Malmö', unit: 'kg' })
    const items = [item({ product: p1, quantity: 2 }), item({ product: p2, quantity: 1, notify_excluded: true })]
    const mail = orderEmail('Woso Emporia', 'Gården Malmö', items, { hide_unit: false })
    expect(mail.subject).toBe('Order – Woso Emporia')
    expect(mail.body).toContain('Gurka slang: 2 låda')
    expect(mail.body).not.toContain('Tomat')
    expect(mail.lines).toBe(1)
  })

  it('Kho: Lets Grab heter Woso Triangeln, kopian visar den riktiga butiken', () => {
    const p = product({ name: 'Ris', vendor: 'Kho' })
    const mail = orderEmail('Lets Grab', 'Kho', [item({ product: p, quantity: 1 })], null)
    expect(mail.subject).toBe('Order – Woso Triangeln')
    expect(mail.bccSubject).toBe('Order Kho – Woso Triangeln (Lets Grab)')
  })
})

describe('autoSendSummary', () => {
  it('"N skickade · N dubbletter väntar · N saknas"', () => {
    expect(autoSendSummary({ sent: 3, failed: 0, dry: 0, manual: 0, duplicates: 1, missing: 2 }, false))
      .toEqual({ title: 'Beställningarna är skickade', body: '3 skickade · 1 dubblett väntar · 2 saknas' })
  })

  it('torrkörning och för hand', () => {
    expect(autoSendSummary({ sent: 0, failed: 0, dry: 4, manual: 2, duplicates: 0, missing: 0 }, true))
      .toEqual({ title: 'Torrkörning: inget skickades', body: '4 skulle ha skickats · 0 dubbletter väntar · 0 saknas · 2 för hand' })
  })
})

describe('kortet: Skickas 20:30 eller Done', () => {
  const plan = [
    { orderId: 'a', locationId: 'L', vendor: 'FDC', action: 'send' as const, reason: null, email: 'x@y', contactLabel: null },
    { orderId: 'b', locationId: 'L', vendor: 'FDC', action: 'send' as const, reason: null, email: 'x@y', contactLabel: null },
    { orderId: 'b', locationId: 'L', vendor: 'Kho', action: 'hold' as const, reason: 'sms' as const, email: null, contactLabel: null },
  ]

  it('"Skickas 20:30" bara när allt på ordern mailas på riktigt', () => {
    const live = cardAutoSendMap({ time: '20:30', dryRun: false, ran: false, plan, rows: [] })
    expect(replacesDone(live.get('a')!)).toBe(true)
    expect(replacesDone(live.get('b')!)).toBe(false)
    expect(live.get('b')!.held).toEqual([{ vendor: 'Kho', reason: 'skickas via SMS' }])
    const dry = cardAutoSendMap({ time: '20:30', dryRun: true, ran: false, plan, rows: [] })
    expect(replacesDone(dry.get('a')!)).toBe(false)
  })

  it('efter utskicket: resultatet, inte planen; för hand skickade syns inte', () => {
    const rows = [
      { order_id: 'a', vendor: 'FDC', status: 'sent' as const, reason: null, contact_value: 'x@y', error: null },
      { order_id: 'b', vendor: 'FDC', status: 'held' as const, reason: 'done', contact_value: null, error: null },
    ]
    const after = cardAutoSendMap({ time: '20:30', dryRun: false, ran: true, plan, rows })
    expect(after.get('a')!.results).toEqual([{ vendor: 'FDC', status: 'sent', error: null, to: 'x@y' }])
    expect(after.has('b')).toBe(false)
  })
})
