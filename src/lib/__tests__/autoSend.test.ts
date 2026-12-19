import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FLOW_SETTINGS, autoSendMessage, autoSendRoute, autoSendSummary, autoSendWindowStart, chefsOrder, dueSendStep, dueSends,
  findDuplicates, groupAutoSends, inSendRun, lateAutoSends, normPhone, orderEmail, ownTimesText, planAutoSend, readChefsResponse, sendTimeFor,
  stockholmInstant, vendorSendPhase,
  type AutoSendDecision, type AutoVendorInfo, type FlowSettings, type LastSend, type StepKey,
} from '../orderFlow'
import { item, order, product } from './fixtures'
import { cardAutoSendMap, doneText, joinTimes, sendsLater, vendorSendStatus } from '../autoSendCard'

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

describe('egen utskickstid per leverantör', () => {
  const TUESDAY = '2026-12-15'
  const own: AutoVendorInfo = { ...VENDORS[0], id: 'g1', send_weekday: '14:00' }
  const late: AutoVendorInfo = { ...VENDORS[4], id: 'f1', send_weekday: '22:00', send_weekend: '11:00' }
  const all = [own, late, ...VENDORS.slice(1, 4)]
  const garden = product({ name: 'Gurka', vendor: 'Gården Malmö' })
  const fdc = product({ name: 'Mjölk', vendor: 'FDC' })
  const nassim = product({ name: 'Linser', vendor: 'Nassim' })
  const run = (hhmm: string, handled: string[] = [], vendors = all, day = TUESDAY) =>
    dueSends(ON, at(day, hhmm), new Set(handled), null, vendors)

  it('klockslaget: egen tid om den finns den dagen, annars den vanliga', () => {
    expect(sendTimeFor(ON, own, TUESDAY)).toBe('14:00')
    expect(sendTimeFor(ON, own, '2026-12-13')).toBe('13:00')
    expect(sendTimeFor(ON, late, '2026-12-13')).toBe('11:00')
    expect(sendTimeFor(ON, VENDORS[1], TUESDAY)).toBe('20:30')
    expect(ownTimesText(own)).toBe('14:00 vardag')
    expect(ownTimesText(late)).toBe('22:00 · helg 11:00')
    expect(ownTimesText(VENDORS[1])).toBeNull()
  })

  it('varje leverantör har sitt steg, och det vanliga utskicket körs för sig', () => {
    expect(run('13:59')).toEqual({ steps: [], vendors: [], main: false })
    expect(run('14:05')).toEqual({ steps: ['send:g1'], vendors: ['Gården Malmö'], main: false })
    expect(run('14:10', ['send:g1']).steps).toEqual([])
    expect(run('20:30', ['send:g1'])).toEqual({ steps: ['send'], vendors: [], main: true })
    expect(run('22:00', ['send:g1', 'send']).steps).toEqual(['send:f1'])
    expect(dueSends({ ...ON, autoSend: false }, at(TUESDAY, '14:05'), none, null, all).steps).toEqual([])
  })

  it('samma klockslag som det vanliga: båda stegen körs ihop', () => {
    expect(run('20:30', [], [{ ...own, send_weekday: '20:30' }]).steps).toEqual(['send', 'send:g1'])
  })

  it('en leverantör med egen tid går aldrig med i det vanliga utskicket', () => {
    expect(inSendRun(['send'], own, TUESDAY)).toBe(false)
    expect(inSendRun(['send:g1'], own, TUESDAY)).toBe(true)
    expect(inSendRun(['send:g1'], VENDORS[1], TUESDAY)).toBe(false)
    expect(inSendRun(['send'], undefined, TUESDAY)).toBe(true)
    // Bara vardagstid satt: på helgen gäller det vanliga utskicket
    expect(inSendRun(['send'], own, '2026-12-13')).toBe(true)
  })

  it('tiden flyttad i dag till ett klockslag som passerat: väntar till i morgon', () => {
    const moved = { ...own, send_changed_at: at(TUESDAY, '14:10').toISOString() }
    expect(run('14:15', [], [moved]).steps).toEqual([])
    expect(vendorSendPhase(ON, moved, at(TUESDAY, '14:15'), none)).toBe('passed')
    const before = { ...own, send_changed_at: at(TUESDAY, '13:50').toISOString() }
    expect(run('14:15', [], [before]).steps).toEqual(['send:g1'])
  })

  it('fönstret: den tidigaste av egen och vanlig tid i går, så att inget faller bort', () => {
    expect(autoSendWindowStart(ON, TUESDAY, own)).toEqual(at(MONDAY, '14:00'))
    expect(autoSendWindowStart(ON, TUESDAY, late)).toEqual(at(MONDAY, '20:30'))
  })

  it('planen tar bara leverantörerna som är inne, och aldrig det som redan varit med', () => {
    const o = order({ created_at: at(TUESDAY, '10:00').toISOString(), items: [item({ product: garden, quantity: 2 }), item({ product: fdc, quantity: 1 })] })
    const old = order({ created_at: at(MONDAY, '15:00').toISOString(), items: [item({ product: garden, quantity: 9 })] })
    const input = {
      orders: [o, old], duplicates: [], qtyFlagged: new Set<string>(), vendors: all, lastSends: LAST,
      since: (v: string) => autoSendWindowStart(ON, TUESDAY, all.find(x => x.name === v)),
      include: (v: string) => inSendRun(['send:g1'], all.find(x => x.name === v), TUESDAY),
    }
    expect(planAutoSend(input).map(d => [d.orderId, d.vendor])).toEqual([[old.id, 'Gården Malmö'], [o.id, 'Gården Malmö']])
    // Gårdagens order var med i gårdagens utskick, innan tiden flyttades
    expect(planAutoSend({ ...input, handled: new Set([`${old.id}|Gården Malmö`]) }).map(d => d.orderId)).toEqual([o.id])
  })

  it('order efter utskicket: följer med i morgon; före en passerad tid: för hand', () => {
    const after = order({ created_at: at(TUESDAY, '15:00').toISOString(), items: [item({ product: garden, quantity: 2 }), item({ product: nassim, quantity: 1 })] })
    const before = order({ created_at: at(TUESDAY, '09:00').toISOString(), items: [item({ product: garden, quantity: 2 })] })
    const input = { orders: [after, before], duplicates: [], qtyFlagged: new Set<string>(), vendors: all, lastSends: LAST }
    const opts = { settings: ON, now: at(TUESDAY, '15:30'), ran: new Set<string>() }
    expect(lateAutoSends(input, opts)).toEqual([
      { orderId: before.id, vendor: 'Gården Malmö', next: null },
      { orderId: after.id, vendor: 'Gården Malmö', next: '14:00' },
    ])
  })
})

describe('autoSendRoute', () => {
  const route = (name: string) => autoSendRoute(VENDORS.find(v => v.name === name), LAST.find(l => l.vendor_name === name))

  it('senast via e-post: samma adress igen', () => {
    expect(route('Gården Malmö')).toEqual({ kind: 'email', email: 'order@garden.test', label: null })
    expect(route('Nassim')).toEqual({ kind: 'email', email: 'order@nassim.test', label: null })
  })

  it('senast via SMS: SMS till samma nummer (skickas bara när SMS via Macen är på)', () => {
    expect(route('Kho')).toEqual({ kind: 'sms', phone: '0702', label: null })
    // Samma nummer skrivet på ett annat sätt
    expect(autoSendRoute({ name: 'G', contacts: [{ type: 'phone', value: '+46 70-123 45 67' }] },
      { vendor_name: 'G', channel: 'sms', contact_value: '070-1234567' })).toEqual({ kind: 'sms', phone: '+46 70-123 45 67', label: null })
    // Numret från senaste SMS:et finns inte kvar: för hand
    expect(autoSendRoute({ name: 'G', contacts: [{ type: 'phone', value: '0709' }] },
      { vendor_name: 'G', channel: 'sms', contact_value: '0701' })).toEqual({ kind: 'hold', reason: 'sms' })
  })

  it('normPhone: samma nummer i olika former', () => {
    expect(normPhone('070-123 45 67')).toBe('+46701234567')
    expect(normPhone('+46 70 123 45 67')).toBe('+46701234567')
    expect(normPhone('0046701234567')).toBe('+46701234567')
  })

  it('Tingstad: alltid för hand. Chefs Culinar: beställs hos dem', () => {
    expect(route('Tingstad')).toEqual({ kind: 'hold', reason: 'special' })
    expect(autoSendRoute({ name: 'Chefs Culinar', contacts: [{ type: 'email', value: 'x@y' }] }, null)).toEqual({ kind: 'chefs' })
    expect(autoSendRoute({ name: 'Svensk Cater', use_chefsculinar: true, email: 'a@b' }, null)).toEqual({ kind: 'hold', reason: 'special' })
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
    expect(plan.map(d => [d.vendor, d.action, d.reason, d.channel, d.contact])).toEqual([
      ['Gården Malmö', 'send', null, 'email', 'order@garden.test'],
      ['Kho', 'hold', 'sms', null, null],
    ])
  })

  it('SMS via Macen på: SMS-leverantörer skickas också', () => {
    const o = order({ created_at: at(MONDAY, '11:00').toISOString(), items: [item({ product: garden, quantity: 2 }), item({ product: kho, quantity: 1 })] })
    const plan = planAutoSend({ ...base, orders: [o], duplicates: [], macSms: true })
    expect(plan.map(d => [d.vendor, d.action, d.channel, d.contact])).toEqual([
      ['Gården Malmö', 'send', 'email', 'order@garden.test'],
      ['Kho', 'send', 'sms', '0702'],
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

  it('egen utskickstid: leverantörens namn först', () => {
    expect(autoSendSummary({ sent: 1, failed: 0, dry: 0, manual: 0, duplicates: 0, missing: 0 }, false, ['Gården Malmö']).body)
      .toBe('Gården Malmö: 1 skickad · 0 dubbletter väntar · 0 saknas')
  })

  it('Macen av: säger vilka som inte fick sitt SMS', () => {
    expect(autoSendSummary({ sent: 2, failed: 0, dry: 0, manual: 0, duplicates: 0, missing: 0, macOff: ['Kho', 'Gustav'] }, false))
      .toEqual({
        title: 'Utskick klart, men Macen var av',
        body: '2 skickade · Macen är av, SMS skickades inte till Kho, Gustav · 0 dubbletter väntar · 0 saknas',
      })
    expect(autoSendSummary({ sent: 1, failed: 0, dry: 0, manual: 0, duplicates: 0, missing: 0, smsWaiting: 1 }, false).body)
      .toBe('1 skickad · 1 SMS väntar på Macen · 0 dubbletter väntar · 0 saknas')
  })
})

describe('kortet: status per leverantör', () => {
  const timeOf = () => '20:30'
  const plan: AutoSendDecision[] = [
    { orderId: 'a', locationId: 'L', vendor: 'FDC', action: 'send', reason: null, channel: 'email', contact: 'x@y', contactLabel: null },
    { orderId: 'b', locationId: 'L', vendor: 'FDC', action: 'send', reason: null, channel: 'email', contact: 'x@y', contactLabel: null },
    { orderId: 'b', locationId: 'L', vendor: 'Kho', action: 'hold', reason: 'sms', channel: null, contact: null, contactLabel: null },
  ]

  it('tid på den som går av sig själv, "för hand" på den andra', () => {
    const live = cardAutoSendMap({ timeOf, dryRun: false, plan, rows: [] }).get('b')!
    expect(vendorSendStatus(live, 'FDC')).toMatchObject({ tone: 'plan', text: 'mail 20:30', needsYou: false })
    expect(vendorSendStatus(live, 'Kho')).toMatchObject({ tone: 'hand', text: 'för hand', note: null, needsYou: true })
    expect(vendorSendStatus(live, 'Nassim')).toBeNull()
  })

  it('Done försvinner så länge något skickas av sig självt', () => {
    expect(sendsLater(cardAutoSendMap({ timeOf, dryRun: false, plan, rows: [] }).get('b')!)).toBe(true)
    const dry = cardAutoSendMap({ timeOf, dryRun: true, plan, rows: [] }).get('b')!
    expect(sendsLater(dry)).toBe(false)
    expect(vendorSendStatus(dry, 'FDC')).toMatchObject({ tone: 'muted', text: 'torrkörning 20:30' })
  })

  it('skälet visas när det säger något mer än "för hand"', () => {
    const held = (reason: AutoSendDecision['reason']) => vendorSendStatus(cardAutoSendMap({
      timeOf, dryRun: false, plan: [{ ...plan[2], reason }], rows: [],
    }).get('b')!, 'Kho')!.note
    expect(held('special')).toBeNull()
    expect(held('no_article')).toBe('En vara saknar artikelnummer')
  })

  it('fel och oklart kräver dig, och säger vad som gäller', () => {
    const row = (status: 'failed' | 'sending' | 'queued', channel: 'sms' | 'chefs') => vendorSendStatus(cardAutoSendMap({
      timeOf, dryRun: false, plan: [], rows: [{ order_id: 'a', vendor: 'Kho', status, channel, reason: null, contact_value: null, error: status === 'failed' ? 'nere' : null }],
    }).get('a')!, 'Kho')!
    expect(row('failed', 'sms')).toMatchObject({ tone: 'bad', needsYou: true, note: 'SMS:et gick inte iväg 20:30 (nere). Skicka för hand.' })
    expect(row('sending', 'chefs').note).toBe('Oklart om beställningen gick iväg 20:30. Kolla med leverantören innan du skickar igen.')
    expect(row('sending', 'sms').note).toContain('Oklart om SMS:et gick')
    expect(row('queued', 'sms')).toMatchObject({ tone: 'plan', text: 'väntar på Macen', needsYou: false })
  })

  it('klar leverantör: klockslaget ur loggen, bara dagens lyckade', () => {
    const entry = { vendor_name: 'Nassim', order_ids: ['a'], status: 'sent', sent_at: at(MONDAY, '12:35').toISOString() }
    const card = (log: typeof entry[]) => cardAutoSendMap({ timeOf, dryRun: false, plan: [plan[0]], rows: [], log, today: MONDAY }).get('a')
    expect(doneText(card([entry]), 'Nassim')).toBe('skickad 12:35')
    expect(doneText(card([{ ...entry, status: 'failed' }]), 'Nassim')).toBe('klar')
    expect(doneText(card([{ ...entry, sent_at: at('2026-12-01', '12:35').toISOString() }]), 'Nassim')).toBe('klar')
    expect(doneText(undefined, 'Nassim')).toBe('klar')
  })

  it('efter utskicket: resultatet, inte planen; för hand skickade syns inte', () => {
    const rows = [
      { order_id: 'a', vendor: 'FDC', status: 'sent' as const, reason: null, contact_value: 'x@y', error: null },
      { order_id: 'b', vendor: 'FDC', status: 'held' as const, reason: 'done', contact_value: null, error: null },
    ]
    const after = cardAutoSendMap({ timeOf, dryRun: false, plan: plan.filter(d => d.vendor === 'FDC'), rows })
    expect(after.get('a')!.results).toEqual([{ vendor: 'FDC', channel: 'email', status: 'sent', error: null, to: 'x@y', time: '20:30' }])
    expect(after.get('a')!.planned).toEqual([])
    expect(after.has('b')).toBe(false)
  })
})

describe('Chefs Culinar', () => {
  const CC = 'Chefs Culinar'
  const bo = product({ name: 'Bo', vendor: CC, chefsculinar_id: '158', chefsculinar_unit: 'st', chefsculinar_unit_qty: 2.5 })
  const chevre = product({ name: 'Chevre', vendor: CC, chefsculinar_id: '168' })
  const rodbetor = product({ name: 'Rodbetor', vendor: CC })
  const store = (name: string, customer: string | null) => ({ id: `loc-${name}`, name, created_at: '', chefsculinar_customer_id: customer, sort_order: 0, ai_suggestions: true })
  const cc = (name: string, customer: string | null, items: ReturnType<typeof item>[]) =>
    order({ created_at: at(MONDAY, '11:00').toISOString(), location_id: `loc-${name}`, location: store(name, customer), items })
  const plan = (orders: ReturnType<typeof order>[], chefs = true) => planAutoSend({
    orders, since: autoSendWindowStart(ON, MONDAY), duplicates: [], qtyFlagged: new Set(), vendors: [{ name: CC }], lastSends: [], chefs,
  })

  it('av: för hand som förut. på: beställs på butikens kundnummer', () => {
    const o = cc('Lets Grab', '4659', [item({ product: bo, quantity: 2 })])
    expect(plan([o], false)[0]).toMatchObject({ action: 'hold', reason: 'special' })
    expect(plan([o])[0]).toMatchObject({ action: 'send', channel: 'chefs', contact: '4659' })
  })

  it('kundnummer eller artikelnummer saknas: hela ordern hålls kvar', () => {
    expect(plan([cc('Chao', null, [item({ product: bo, quantity: 1 })])])[0]).toMatchObject({ action: 'hold', reason: 'no_customer' })
    const mixed = cc('Lets Grab', '4659', [item({ product: bo, quantity: 1 }), item({ product: rodbetor, quantity: 1 })])
    expect(plan([mixed])[0]).toMatchObject({ action: 'hold', reason: 'no_article' })
    const struck = cc('Lets Grab', '4659', [item({ product: bo, quantity: 1 }), item({ product: rodbetor, quantity: 1, notify_excluded: true })])
    expect(plan([struck])[0]).toMatchObject({ action: 'send' })
  })

  it('samma kundnummer blir en beställning, artiklarna summeras; annat kundnummer en egen', () => {
    const a = cc('Woso Emporia', '6133', [item({ product: bo, quantity: 2 }), item({ product: chevre, quantity: 1 })])
    const b = cc('Izakai Emporia', '6133', [item({ product: bo, quantity: 1 })])
    const c = cc('Lets Grab', '4659', [item({ product: chevre, quantity: 4 })])
    expect(groupAutoSends(plan([a, b, c])).map(g => [g.contact, g.decisions.length])).toEqual([['6133', 2], ['4659', 1]])
    const o = chefsOrder(CC, [a, b])
    expect(o.payload).toEqual({
      location_id: 'loc-Woso Emporia', location_name: 'Woso Emporia', customer_id: '6133',
      products: [
        { chefsculinar_id: '158', quantity: 3, unit: 'st', unit_qty: 2.5 },
        { chefsculinar_id: '168', quantity: 1, unit: 'st', unit_qty: 1 },
      ],
    })
    expect(o.locations).toEqual(['Izakai Emporia', 'Woso Emporia'])
    expect(o.body).toContain('Bo: 3 st (×2.5) · art.nr 158')
  })

  it('läser webhookens svar i alla former', () => {
    expect(readChefsResponse([{ json: { OrderNumber: 12, Total: 99.5 } }])).toEqual({ orderNumber: '12', total: '99.5', error: null })
    expect(readChefsResponse({ OrderNumber: 'A1' }).orderNumber).toBe('A1')
    expect(readChefsResponse([{ error: 'Product X is not available' }]).error).toBe('Product X is not available')
    expect(readChefsResponse({ success: false }).error).not.toBeNull()
    expect(readChefsResponse(null)).toEqual({ orderNumber: null, total: null, error: null })
  })

  it('oklart svar: notisen säger att man ska kolla först', () => {
    const s = autoSendSummary({ sent: 0, failed: 0, dry: 0, manual: 0, duplicates: 0, missing: 0, unclear: [CC] }, false)
    expect(s.title).toBe('Utskick klart, men något misslyckades')
    expect(s.body).toContain('Oklart om ordern gick fram till Chefs Culinar')
  })
})

describe('kortet med olika utskickstider', () => {
  const timeOf = (v: string) => (v === 'Gården Malmö' ? '14:00' : '20:30')
  const send = (vendor: string): AutoSendDecision =>
    ({ orderId: 'a', locationId: 'L', vendor, action: 'send', reason: null, channel: 'email', contact: 'x@y', contactLabel: null })
  const sent = { order_id: 'a', vendor: 'Gården Malmö', status: 'sent' as const, reason: null, contact_value: 'x@y', error: null }

  it('en leverantör skickad, en väntar', () => {
    const card = cardAutoSendMap({ timeOf, dryRun: false, plan: [send('FDC')], rows: [sent] }).get('a')!
    expect(card.results[0].time).toBe('14:00')
    expect(vendorSendStatus(card, 'Gården Malmö')).toMatchObject({ tone: 'ok', text: 'skickad 14:00' })
    expect(doneText(card, 'Gården Malmö')).toBe('skickad 14:00')
    expect(vendorSendStatus(card, 'FDC')!.text).toBe('mail 20:30')
  })

  it('två klockslag, och en leverantör som missade dagens utskick', () => {
    const both = cardAutoSendMap({ timeOf, dryRun: false, plan: [send('FDC'), send('Gården Malmö')], rows: [] }).get('a')!
    expect(joinTimes(both.planned.map(p => p.time))).toBe('14:00 och 20:30')
    const late = cardAutoSendMap({ timeOf, dryRun: false, plan: [send('FDC')], late: [{ orderId: 'a', vendor: 'Gården Malmö', next: '14:00' }], rows: [] }).get('a')!
    expect(late.late).toEqual([{ vendor: 'Gården Malmö', time: '14:00', next: '14:00' }])
    expect(vendorSendStatus(late, 'Gården Malmö')).toMatchObject({ text: 'i morgon 14:00', needsYou: true })
    const missed = cardAutoSendMap({ timeOf, dryRun: false, plan: [], late: [{ orderId: 'a', vendor: 'Gården Malmö', next: null }], rows: [] }).get('a')!
    expect(vendorSendStatus(missed, 'Gården Malmö')).toMatchObject({ text: 'för hand', note: 'Utskickstiden 14:00 har passerat i dag.' })
  })
})

describe('ett meddelande per leverantör', () => {
  const garden = product({ name: 'Gurka', vendor: 'Gården Malmö', unit: 'låda' })
  const tomat = product({ name: 'Tomat', vendor: 'Gården Malmö', unit: 'kg' })
  const ris = product({ name: 'Ris', vendor: 'Kho', unit: 'säck' })

  it('groupAutoSends: samma leverantör och adress blir en grupp, kvarhållna är inte med', () => {
    const d = (orderId: string, vendor: string, channel: 'email' | 'sms' | null, contact: string | null): AutoSendDecision =>
      ({ orderId, locationId: 'L', vendor, action: channel ? 'send' : 'hold', reason: channel ? null : 'qty', channel, contact, contactLabel: null })
    const groups = groupAutoSends([
      d('a', 'Gården Malmö', 'email', 'order@garden.test'),
      d('b', 'Kho', 'sms', '0702'),
      d('c', 'Gården Malmö', 'email', 'order@garden.test'),
      d('d', 'Gården Malmö', null, null),
    ])
    expect(groups.map(g => [g.vendor, g.channel, g.decisions.map(x => x.orderId)])).toEqual([
      ['Gården Malmö', 'email', ['a', 'c']],
      ['Kho', 'sms', ['b']],
    ])
  })

  it('en order: samma text som Order-knappen', () => {
    const o = order({ locationName: 'Lets Grab', items: [item({ product: garden, quantity: 2 })] })
    const msg = autoSendMessage('Gården Malmö', [o], null)
    expect(msg).toMatchObject({ subject: 'Order – Lets Grab', body: 'Lets Grab\n\nGurka: 2 låda', lines: 1, locations: ['Lets Grab'] })
  })

  it('flera butiker: ett block per butik, samma vara summeras inom butiken', () => {
    const a = order({ locationName: 'Woso Triangeln', items: [item({ product: garden, quantity: 2 }), item({ product: tomat, quantity: 1 })] })
    const b = order({ locationName: 'Lets Grab', items: [item({ product: garden, quantity: 3 })] })
    const c = order({ locationName: 'Lets Grab', items: [item({ product: garden, quantity: 1 })] })
    const msg = autoSendMessage('Gården Malmö', [a, b, c], null)
    expect(msg.subject).toBe('Order – Lets Grab, Woso Triangeln')
    expect(msg.body).toBe('Lets Grab\nGurka: 4 låda\n\nWoso Triangeln\nGurka: 2 låda\nTomat: 1 kg')
    expect(msg.lines).toBe(3)
    expect(msg.locations).toEqual(['Lets Grab', 'Woso Triangeln'])
  })

  it('Kho: Lets Grab slås ihop med Woso Triangeln och bara antal visas', () => {
    const a = order({ locationName: 'Woso Triangeln', items: [item({ product: ris, quantity: 1 })] })
    const b = order({ locationName: 'Lets Grab', items: [item({ product: ris, quantity: 2 })] })
    const msg = autoSendMessage('Kho', [a, b], { hide_unit: true })
    expect(msg.subject).toBe('Order – Woso Triangeln')
    expect(msg.bccSubject).toBe('Order Kho – Woso Triangeln (Lets Grab, Woso Triangeln)')
    expect(msg.body).toBe('Woso Triangeln\nRis: 3')
  })
})
