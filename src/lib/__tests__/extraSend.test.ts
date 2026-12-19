import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FLOW_SETTINGS, extraSendSummary, findDuplicates, lateAutoSends, lateRuleText, planExtraSends, stockholmClock, stockholmInstant,
  type AutoVendorInfo, type ExtraSendInput, type FlowSettings, type LastSend,
} from '../orderFlow'
import { cardAutoSendMap, sendsLater, vendorSendStatus } from '../autoSendCard'
import { findRepeats } from '../repeatOrder'
import { item, order, product } from './fixtures'

// Ordrar som kommer efter leverantörens utskick i dag. Kho har egen tid (13:30), resten 19:30.
const TODAY = '2026-12-15' // tisdag
const at = (hhmm: string, day = TODAY) => stockholmInstant(day, hhmm)
const ON: FlowSettings = {
  ...DEFAULT_FLOW_SETTINGS, autoSend: true, dryRun: false, macSms: true, weekday: { remind: '10:00', check: '13:00', send: '19:30' },
}
const VENDORS: AutoVendorInfo[] = [
  { id: 'kho', name: 'Kho', contacts: [{ type: 'phone', value: '0702' }], send_weekday: '13:30', send_weekend: '13:00', extra_minutes: 10 },
  { name: 'FDC', contacts: [{ type: 'email', value: 'info@fdc.test' }], extra_minutes: 10 },
  { name: 'Tingstad', contacts: [{ type: 'email', value: 'order@tingstad.test' }], extra_minutes: 10 },
]
const LAST: LastSend[] = [{ vendor_name: 'Kho', channel: 'sms', contact_value: '0702' }]
const lax = product({ name: 'Lax Bowl', vendor: 'Kho' })
const ris = product({ name: 'Ris', vendor: 'Kho' })
const mjol = product({ name: 'Mjöl', vendor: 'FDC' })
const kho = (id: string, time: string, over: Parameters<typeof order>[0] = {}) =>
  order({ id, created_at: at(time).toISOString(), items: [item({ product: lax, quantity: 2 })], ...over })

const RAN_KHO = new Map([['send:kho', at('13:30')]])
const run = (orders: ReturnType<typeof order>[], clock: string, over: Partial<ExtraSendInput> = {}, opts: { runs?: Map<string, Date | null>; settings?: FlowSettings } = {}) =>
  planExtraSends({
    orders, duplicates: findDuplicates(orders), qtyFlagged: new Set(), vendors: VENDORS, lastSends: LAST, macSms: true,
    repeats: new Set(findRepeats(orders).keys()), sent: new Set(), ...over,
  }, { settings: opts.settings ?? ON, now: at(clock), runs: opts.runs ?? RAN_KHO })
const short = (plan: ReturnType<typeof run>) => plan.map(d => [d.orderId, d.action === 'send' ? d.channel : d.reason, stockholmClock(d.at)])

describe('planExtraSends', () => {
  it('en order efter utskicket går 10 minuter senare, när klockan slår', () => {
    expect(short(run([kho('a', '13:52')], '13:53'))).toEqual([['a', 'sms', '14:05']])
    expect(short(run([kho('a', '13:50')], '13:53'))).toEqual([['a', 'sms', '14:00']])
  })

  it('flera butiker: tiden räknas från den senaste, så att det blir ett meddelande', () => {
    const b = kho('b', '13:58', { locationName: 'Lets Grab' })
    expect(short(run([kho('a', '13:52'), b], '14:00'))).toEqual([['a', 'sms', '14:10'], ['b', 'sms', '14:10']])
  })

  it('bara leverantörer vars utskick är gjort i dag', () => {
    const mixed = kho('a', '13:52', { items: [item({ product: lax, quantity: 1 }), item({ product: mjol, quantity: 1 })] })
    expect(run([mixed], '13:53').map(d => d.vendor)).toEqual(['Kho'])
    expect(run([mixed], '13:53', {}, { runs: new Map() })).toEqual([])
    expect(run([mixed], '13:53', {}, { settings: { ...ON, autoSend: false } })).toEqual([])
  })

  it('en order från före utskicket rörs inte, utom den som lades i sista minuten', () => {
    expect(run([kho('a', '13:20')], '13:35')).toEqual([])
    const tight = kho('b', '13:30', { created_at: new Date(at('13:30').getTime() - 20_000).toISOString() })
    expect(short(run([tight], '13:35'))).toEqual([['b', 'sms', '13:40']])
  })

  it('utskicket gick på en annan tid än den som gäller nu: räknas från när det gick', () => {
    const moved = VENDORS.map(v => (v.id === 'kho' ? { ...v, send_weekday: '15:00' } : v))
    expect(short(run([kho('a', '13:52')], '13:55', { vendors: moved }))).toEqual([['a', 'sms', '14:05']])
  })

  it('samma vara är redan skickad till butiken i dag: hålls kvar', () => {
    const first = kho('first', '10:54', { done_vendors: ['Kho'] })
    expect(short(run([first, kho('a', '13:52')], '13:53'))).toEqual([['a', 'repeat', '14:05']])
    const other = kho('a', '13:52', { items: [item({ product: ris, quantity: 1 })] })
    expect(short(run([first, other], '13:53'))).toEqual([['a', 'sms', '14:05']])
    // En annan butik får beställa samma vara
    expect(short(run([first, kho('a', '13:52', { locationName: 'Lets Grab' })], '13:53'))).toEqual([['a', 'sms', '14:05']])
  })

  it('dubblett och ovanligt antal hålls kvar som i det vanliga utskicket', () => {
    expect(short(run([kho('a', '13:52'), kho('b', '13:54')], '13:55'))).toEqual([['a', 'duplicate', '14:05'], ['b', 'duplicate', '14:05']])
    expect(short(run([kho('a', '13:52')], '13:53', { qtyFlagged: new Set(['a|Kho']) }))).toEqual([['a', 'qty', '14:05']])
  })

  it('aldrig det som redan varit med, är skickat enligt loggen, är klart eller är ihopslaget', () => {
    expect(run([kho('a', '13:52')], '13:53', { handled: new Set(['a|Kho']) })).toEqual([])
    expect(run([kho('a', '13:52')], '13:53', { sent: new Set(['a|Kho']) })).toEqual([])
    expect(run([kho('a', '13:52', { done_vendors: ['Kho'] })], '13:53')).toEqual([])
    expect(run([kho('a', '13:52', { is_merged: true })], '13:53')).toEqual([])
    expect(run([kho('a', '13:52', { deleted_at: at('13:53').toISOString() })], '13:54')).toEqual([])
  })

  it('hinner inte före midnatt, eller har klockan stått still i en halvtimme: med i morgon', () => {
    const runs = new Map([['send', at('19:30')]])
    const night = order({ id: 'n', created_at: at('23:52').toISOString(), items: [item({ product: mjol, quantity: 1 })] })
    expect(run([night], '23:53', {}, { runs })).toEqual([])
    const a = kho('a', '13:52')
    expect(run([a], '14:34')).toHaveLength(1)
    expect(run([a], '14:36')).toEqual([])
    const input = { orders: [a], duplicates: [], qtyFlagged: new Set<string>(), vendors: VENDORS, lastSends: LAST, macSms: true }
    const late = (extra: ReturnType<typeof run>) => lateAutoSends(input, { settings: ON, now: at('14:36'), ran: new Set(['send:kho']), extra })
    expect(late([])).toEqual([{ orderId: 'a', vendor: 'Kho', next: '13:30' }])
    expect(late(run([a], '14:34'))).toEqual([])
  })
})

describe('kortet', () => {
  const card = (orders: ReturnType<typeof order>[], extra: ReturnType<typeof run>, rows: Parameters<typeof cardAutoSendMap>[0]['rows'] = []) =>
    cardAutoSendMap({ timeOf: () => '13:30', dryRun: false, plan: [], extra, rows }).get(orders[0].id)!

  it('visar när den extra ordern går, och ingen Done så länge den väntar', () => {
    const orders = [kho('a', '13:52')]
    const c = card(orders, run(orders, '13:53'))
    expect(vendorSendStatus(c, 'Kho')).toMatchObject({ tone: 'plan', text: 'SMS 14:05', needsYou: false })
    expect(sendsLater(c)).toBe(true)
  })

  it('samma vara igen: för hand, skälet står på raden "Redan skickat samma dag"', () => {
    const orders = [kho('a', '13:52'), kho('first', '10:54', { done_vendors: ['Kho'] })]
    expect(vendorSendStatus(card(orders, run(orders, '13:53')), 'Kho')).toMatchObject({ text: 'för hand', note: null, needsYou: true })
  })

  it('efteråt: klockslaget då den gick, inte leverantörens vanliga tid', () => {
    const row = { order_id: 'a', vendor: 'Kho', status: 'sent' as const, channel: 'sms' as const, reason: null, contact_value: '0702', error: null, created_at: at('14:05').toISOString() }
    expect(vendorSendStatus(card([kho('a', '13:52')], [], [row]), 'Kho')!.text).toBe('skickad 14:05')
  })
})

describe('extraSendSummary', () => {
  it('skickad, med butikerna', () => {
    expect(extraSendSummary([{ vendor: 'Kho', status: 'sent', locations: ['Woso Emporia', 'Lets Grab'] }]))
      .toEqual({ title: 'Extra beställning skickad', body: 'Kho (Woso Emporia, Lets Grab): skickad' })
  })

  it('det som väntar på dig eller gick fel syns i rubriken', () => {
    const held = { vendor: 'Kho', status: 'held', reason: 'repeat', location: 'Woso Emporia' }
    expect(extraSendSummary([held])).toEqual({
      title: 'Extra beställning väntar på dig', body: 'Kho (Woso Emporia): väntar på dig, samma varor redan skickade i dag',
    })
    expect(extraSendSummary([held, { vendor: 'FDC', status: 'failed', locations: ['Gustav'] }])!.title).toBe('Extra beställning: något gick fel')
    expect(extraSendSummary([{ vendor: 'Kho', status: 'held', reason: 'mac_off', location: 'A' }])!.body).toContain('Macen var av')
    expect(extraSendSummary([{ vendor: 'Kho', status: 'queued', locations: ['A'] }])!.title).toBe('Extra beställning på väg')
  })

  it('säger inget om leverantörer som alltid sköts för hand, eller som redan är skickade', () => {
    expect(extraSendSummary([
      { vendor: 'Tingstad', status: 'held', reason: 'special', location: 'A' },
      { vendor: 'Kho', status: 'held', reason: 'done', location: 'A' },
      { vendor: 'Kho', status: 'already' },
    ])).toBeNull()
  })
})

describe('sena ordrar per leverantör', () => {
  const withKho = (over: Partial<AutoVendorInfo>) => VENDORS.map(v => (v.name === 'Kho' ? { ...v, extra_minutes: null, ...over } : v))

  it('sista tid: allt efter utskicket går samlat då', () => {
    const vendors = withKho({ last_weekday: '17:30' })
    const b = kho('b', '16:40', { locationName: 'Lets Grab' })
    expect(short(run([kho('a', '14:10'), b], '16:45', { vendors }))).toEqual([['a', 'sms', '17:30'], ['b', 'sms', '17:30']])
  })

  it('en order efter sista tiden går inte i dag', () => {
    const vendors = withKho({ last_weekday: '17:30' })
    expect(short(run([kho('a', '14:10'), kho('b', '17:45', { locationName: 'Lets Grab' })], '17:50', { vendors }))).toEqual([['a', 'sms', '17:30']])
    expect(run([kho('b', '17:45')], '17:50', { vendors })).toEqual([])
  })

  it('minuter och sista tid: för sig efter minuterna, senast vid sista tiden', () => {
    const vendors = withKho({ extra_minutes: 30, last_weekday: '17:30' })
    expect(short(run([kho('a', '14:02')], '14:05', { vendors }))).toEqual([['a', 'sms', '14:35']])
    expect(short(run([kho('a', '17:20')], '17:22', { vendors }))).toEqual([['a', 'sms', '17:30']])
    expect(run([kho('a', '17:40')], '17:42', { vendors })).toEqual([])
  })

  it('varken minuter eller sista tid: följer med nästa dag', () => {
    expect(run([kho('a', '14:10')], '14:15', { vendors: withKho({}) })).toEqual([])
    // Sista tid bara på helgen gäller inte en tisdag
    expect(run([kho('a', '14:10')], '14:15', { vendors: withKho({ last_weekend: '17:30' }) })).toEqual([])
  })

  it('beskrivningen i Settings', () => {
    expect(lateRuleText({ name: 'Kho' })).toBe('nästa dag')
    expect(lateRuleText({ name: 'Kho', extra_minutes: 10 })).toBe('efter 10 min')
    expect(lateRuleText({ name: 'Kho', last_weekday: '17:30', last_weekend: '15:00' })).toBe('samlat 17:30 · helg 15:00')
    expect(lateRuleText({ name: 'Kho', extra_minutes: 15, last_weekday: '17:30', last_weekend: '17:30' })).toBe('efter 15 min, till 17:30')
  })
})
