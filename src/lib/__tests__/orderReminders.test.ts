import { describe, it, expect } from 'vitest'
import {
  DEFAULT_FLOW_SETTINGS, type FlowSettings, type StepKey,
  dueReminderStep, reminderRecipients, planReminderNotices, remindedOnly, unremindedPairs, unremindedSummary, type ReminderPeople,
  joinSwedish, missedReminders, reminderDeadline, reminderSms, reminderText, reminderTextFromSms, reminderTemplateProblem, reminderTitle, DEFAULT_REMINDER_TEXTS, reminderPath, parseReminderParams,
  toE164, findByName, smsFallbackDue, type SentReminderRow, planAheadNotices, dueAheadStep, orderedAhead,
} from '../orderFlow'
import { groupReminders, reminderStatusText } from '../reminderLog'

// Måndag 14 december 2026 (vintertid, Stockholm = UTC+1). Lördag = 19 december.
const MONDAY = '2026-12-14'
const SATURDAY = '2026-12-19'
const at = (day: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), h - 1, m))
}

const ON: FlowSettings = { ...DEFAULT_FLOW_SETTINGS, remindersEnabled: true }
const none = new Set<StepKey>()

describe('dueReminderStep', () => {
  it('kör inget när påminnelserna är avstängda', () => {
    expect(dueReminderStep(DEFAULT_FLOW_SETTINGS, at(MONDAY, '10:05'), none)).toEqual({ run: null, skip: [] })
  })

  it('kör påminnelsen från sin tid och 30 minuter framåt', () => {
    expect(dueReminderStep(ON, at(MONDAY, '09:59'), none).run).toBeNull()
    expect(dueReminderStep(ON, at(MONDAY, '10:00'), none).run).toBe('remind')
    expect(dueReminderStep(ON, at(MONDAY, '10:29'), none).run).toBe('remind')
    expect(dueReminderStep(ON, at(MONDAY, '10:30'), none).run).toBeNull()
  })

  it('kör ett steg bara en gång per dag', () => {
    expect(dueReminderStep(ON, at(MONDAY, '10:10'), new Set<StepKey>(['remind'])).run).toBeNull()
    expect(dueReminderStep(ON, at(MONDAY, '13:05'), new Set<StepKey>(['remind'])).run).toBe('check')
    expect(dueReminderStep(ON, at(MONDAY, '13:10'), new Set<StepKey>(['remind', 'check'])).run).toBeNull()
  })

  it('kör bara kontrollen när båda stegen hunnit bli aktuella', () => {
    const tight: FlowSettings = { ...ON, weekday: { remind: '10:00', check: '10:20', send: '20:30' } }
    expect(dueReminderStep(tight, at(MONDAY, '10:25'), none)).toEqual({ run: 'check', skip: ['remind'] })
  })

  it('använder helgtiderna på lördag', () => {
    expect(dueReminderStep(ON, at(SATURDAY, '11:35'), new Set<StepKey>(['remind'])).run).toBe('check')
    expect(dueReminderStep(ON, at(SATURDAY, '13:05'), new Set<StepKey>(['remind'])).run).toBeNull()
  })

  it('väntar till i morgon om tiden ändrades efter att den passerat', () => {
    expect(dueReminderStep(ON, at(MONDAY, '10:15'), none, at(MONDAY, '10:10')).run).toBeNull()
    expect(dueReminderStep(ON, at(MONDAY, '10:15'), none, at(MONDAY, '09:00')).run).toBe('remind')
    expect(dueReminderStep(ON, at(MONDAY, '10:15'), none, at('2026-12-13', '23:00')).run).toBe('remind')
  })

  it('en tid som flyttas fram gäller samma dag', () => {
    const later: FlowSettings = { ...ON, weekday: { remind: '11:00', check: '13:00', send: '20:30' } }
    expect(dueReminderStep(later, at(MONDAY, '11:05'), none, at(MONDAY, '10:50')).run).toBe('remind')
  })
})

describe('reminderRecipients', () => {
  const people = (p: Partial<ReminderPeople>): ReminderPeople => ({ orderer: null, responsible: null, reserve: null, regulars: [], ...p })

  it('påminnelsen går till den som beställer i dag', () => {
    expect(reminderRecipients('remind', people({ orderer: 'Hai', responsible: 'Bao' }))).toEqual([{ name: 'Hai', role: 'orderer' }])
  })

  it('utan schema går påminnelsen till ansvarig, annars den som oftast beställer', () => {
    expect(reminderRecipients('remind', people({ responsible: 'Bao', regulars: ['Lan'] }))).toEqual([{ name: 'Bao', role: 'orderer' }])
    expect(reminderRecipients('manual', people({ regulars: ['Lan', 'Minh'] }))).toEqual([{ name: 'Lan', role: 'orderer' }])
    expect(reminderRecipients('remind', people({}))).toEqual([])
  })

  it('kontrollen går inte till reserven när ansvarig jobbar i dag', () => {
    expect(reminderRecipients('check', people({ orderer: 'Michelle', responsible: 'Michelle', reserve: 'Hai' }))).toEqual([
      { name: 'Michelle', role: 'responsible' },
    ])
    expect(reminderRecipients('check', people({ orderer: 'Bao', regulars: ['Bao', 'Lan'] }))).toEqual([
      { name: 'Bao', role: 'responsible' },
    ])
  })

  it('ansvarig är ledig: bara reserven påminns, i alla steg', () => {
    const p = people({ orderer: 'Hai', regularOff: true, responsible: 'Bao', reserve: 'Lan' })
    for (const kind of ['remind', 'check', 'manual'] as const) {
      expect(reminderRecipients(kind, p)).toEqual([{ name: 'Lan', role: 'reserve' }])
    }
  })

  it('ansvarig jobbar: kontrollen går till ansvarig och dagens beställare, en gång per person', () => {
    expect(reminderRecipients('check', people({ orderer: 'Hai', responsible: 'Bao', reserve: 'Lan' }))).toEqual([
      { name: 'Bao', role: 'responsible' },
      { name: 'Hai', role: 'orderer' },
    ])
    expect(reminderRecipients('check', people({ orderer: 'Bao Nguyen', responsible: 'Bao', reserve: 'Lan' }))).toEqual([
      { name: 'Bao', role: 'responsible' },
    ])
  })

  it('utan inställning är de två som oftast beställer ansvarig och reserv', () => {
    expect(reminderRecipients('check', people({ regulars: ['Bao', 'Lan', 'Minh'] }))).toEqual([{ name: 'Bao', role: 'responsible' }])
    expect(reminderRecipients('check', people({ orderer: 'Hai', regularOff: true, regulars: ['Bao', 'Lan', 'Minh'] }))).toEqual([
      { name: 'Lan', role: 'reserve' },
    ])
    expect(reminderRecipients('remind', people({ orderer: 'Hai', regularOff: true, regulars: ['Bao', 'Lan', 'Minh'] }))).toEqual([
      { name: 'Lan', role: 'reserve' },
    ])
  })

  it('ansvarig är ledig och ingen reserv är vald: ingen påminns automatiskt', () => {
    const p = people({ orderer: 'Hai', regularOff: true, responsible: 'Bao', regulars: ['Lan'] })
    expect(reminderRecipients('remind', p)).toEqual([])
    expect(reminderRecipients('check', p)).toEqual([])
    // "Påminn nu" har du själv tryckt på: dagens beställare, annars ansvarig
    expect(reminderRecipients('manual', p)).toEqual([{ name: 'Hai', role: 'orderer' }])
    expect(reminderRecipients('manual', { ...p, orderer: null })).toEqual([{ name: 'Bao', role: 'orderer' }])
  })
})

describe('det ingen påminns om', () => {
  const people = (p: Partial<ReminderPeople>): ReminderPeople => ({ orderer: null, responsible: null, reserve: null, regulars: [], ...p })
  const waiting = [{ locationId: 'a', vendor: 'Kho' }, { locationId: 'a', vendor: 'Easy Asia' }, { locationId: 'b', vendor: 'Kho' }]
  const byLoc: Record<string, ReminderPeople> = {
    a: people({ orderer: 'Hai', regularOff: true, responsible: 'Michelle Tran' }),
    b: people({ orderer: 'Bao', responsible: 'Bao' }),
  }
  const name = (id: string) => ({ a: 'Izakai Emporia', b: 'Woso Centralen' }[id] ?? id)

  it('ledig ansvarig utan reserv ger en notis till backoffice, en rad per butik', () => {
    const pairs = unremindedPairs('check', waiting, l => byLoc[l])
    expect(pairs.map(p => `${p.locationId} ${p.vendor}`)).toEqual(['a Kho', 'a Easy Asia'])
    expect(unremindedSummary(pairs, name)).toEqual({
      title: '2 beställningar saknas och ingen påminns',
      body: 'Izakai Emporia (Michelle är ledig och ingen reserv finns): Easy Asia och Kho',
    })
  })

  it('med reserv, eller när ansvarig jobbar: ingen notis', () => {
    const withReserve: Record<string, ReminderPeople> = { ...byLoc, a: { ...byLoc.a, reserve: 'Hai' } }
    expect(unremindedPairs('remind', waiting, l => withReserve[l])).toEqual([])
    expect(unremindedSummary([], name)).toBeNull()
  })

  it('ingen ansvarig alls sägs för sig', () => {
    const pairs = unremindedPairs('remind', [waiting[2]], () => people({}))
    expect(unremindedSummary(pairs, name)).toEqual({
      title: 'En beställning saknas och ingen påminns',
      body: 'Woso Centralen (ingen ansvarig är vald): Kho',
    })
  })
})

describe('remindedOnly', () => {
  const waiting = [{ locationId: 'L1', vendor: 'Kho' }, { locationId: 'L1', vendor: 'Gården Malmö' }, { locationId: 'L2', vendor: 'Okänd' }]

  it('behåller bara leverantörer med påminnelse på', () => {
    expect(remindedOnly(waiting, [{ name: 'Kho', remind_staff: true }, { name: 'Gården Malmö', remind_staff: false }]))
      .toEqual([{ locationId: 'L1', vendor: 'Kho' }])
  })

  it('utan val påminner ingen', () => {
    expect(remindedOnly(waiting, [{ name: 'Kho' }, { name: 'Gården Malmö', remind_staff: null }])).toEqual([])
    expect(remindedOnly(waiting, [])).toEqual([])
  })
})

describe('planReminderNotices', () => {
  it('samlar butikens väntande leverantörer i en notis per person', () => {
    const notices = planReminderNotices('remind',
      [{ locationId: 'L1', vendor: 'Tingstad' }, { locationId: 'L1', vendor: 'Kho' }, { locationId: 'L2', vendor: 'Kho' }],
      loc => ({ orderer: loc === 'L1' ? 'Bao' : 'Hai', responsible: null, reserve: null, regulars: [] }))
    expect(notices).toEqual([
      { locationId: 'L1', recipient: 'Bao', items: [{ vendor: 'Kho', role: 'orderer' }, { vendor: 'Tingstad', role: 'orderer' }] },
      { locationId: 'L2', recipient: 'Hai', items: [{ vendor: 'Kho', role: 'orderer' }] },
    ])
  })

  it('en leverantör med egen ansvarig ger en egen notis vid kontrollen', () => {
    const notices = planReminderNotices('check',
      [{ locationId: 'L1', vendor: 'Kho' }, { locationId: 'L1', vendor: 'FDC' }],
      (_loc, vendor) => ({ orderer: 'Hai', responsible: vendor === 'FDC' ? 'Minh' : 'Bao', reserve: null, regulars: [] }))
    expect(notices.map(n => [n.recipient, n.items.map(i => `${i.vendor}:${i.role}`).join(',')])).toEqual([
      ['Bao', 'Kho:responsible'],
      ['Hai', 'FDC:orderer,Kho:orderer'],
      ['Minh', 'FDC:responsible'],
    ])
  })
})

describe('texter och länkar', () => {
  it('räknar upp leverantörer på svenska', () => {
    expect(joinSwedish(['Kho'])).toBe('Kho')
    expect(joinSwedish(['Kho', 'Tingstad'])).toBe('Kho och Tingstad')
    expect(joinSwedish(['FDC', 'Kho', 'Tingstad'])).toBe('FDC, Kho och Tingstad')
  })

  it('skriver push och SMS', () => {
    const base = { kind: 'remind' as const, vendors: ['Kho'], recipient: 'Bao Nguyen', locationName: 'Chao', language: 'sv' as const, deadline: '13:30', texts: { sv: null, vi: null } }
    expect(reminderTitle('remind', 'Woso Triangeln')).toBe('Dags att beställa · Woso Triangeln')
    expect(reminderText(base)).toBe('Hej Bao! Kho saknas i dag. Beställ före 13:30 eller tryck "Ingen beställning".')
    expect(reminderText({ ...base, language: 'vi' }))
      .toBe('Hej Bao! Hôm nay chưa có đơn cho Kho. Đặt trước 13:30 hoặc bấm "Ingen beställning".')
    // Bara Kho har knappen "Ingen beställning"
    expect(reminderText({ ...base, kind: 'check', vendors: ['FDC', 'Kho'], recipient: null, deadline: null }))
      .toBe('Hej! FDC och Kho saknas fortfarande i dag. Beställ nu.')
    expect(reminderText({ ...base, kind: 'check', vendors: ['FDC', 'Kho'], language: 'vi', deadline: null }))
      .toBe('Hej Bao! Hôm nay vẫn chưa có đơn cho FDC và Kho. Đặt ngay.')
  })

  it('egen text från Settings: fälten fylls i, och det som inte gäller försvinner', () => {
    const own = (sv: string, over = {}) => reminderText({
      kind: 'remind', vendors: ['Kho'], recipient: 'Bao Nguyen', locationName: 'Chao', language: 'sv', deadline: '13:30', texts: { sv, vi: null }, ...over,
    })
    expect(own('{Namn}, lägg {leverantör} för {butik} {när} :)')).toBe('Bao, lägg Kho för Chao före 13:30 :)')
    expect(own('Hej {namn}!\nBeställ {när} {ingen}', { recipient: null, vendors: ['FDC'], deadline: null })).toBe('Hej!\nBeställ nu')
    // Gäller även kontrollen, men bara sitt eget språk
    expect(own('Egen text', { kind: 'check' })).toBe('Egen text')
    expect(own('Egen text', { language: 'vi' })).toContain('Hôm nay chưa có đơn cho Kho')
    // Ett namn med $ i är bara text
    expect(own('{leverantör}!', { vendors: ['A$&B'] })).toBe('A$&B!')
  })

  it('säger till om en text som inte går att spara', () => {
    expect(reminderTemplateProblem(DEFAULT_REMINDER_TEXTS.sv)).toBeNull()
    expect(reminderTemplateProblem(DEFAULT_REMINDER_TEXTS.vi)).toBeNull()
    expect(reminderTemplateProblem('  ')).toBe('Skriv en text.')
    expect(reminderTemplateProblem('x'.repeat(301))).toContain('högst 300')
    expect(reminderTemplateProblem('Hej {nam}!')).toContain('{nam} finns inte')
  })

  it('SMS:et är texten och länken, och texten går att få tillbaka', () => {
    const sms = reminderSms(' Glöm inte Kho! ', 'https://x/order/chao?leverantor=Kho')
    expect(sms).toBe('Glöm inte Kho!\nhttps://x/order/chao?leverantor=Kho')
    expect(reminderTextFromSms(sms)).toBe('Glöm inte Kho!')
  })

  it('tiden är den tidigaste utskickstiden, och nämns inte när den har gått', () => {
    const on = { ...DEFAULT_FLOW_SETTINGS, autoSend: true, dryRun: false }
    const kho = { name: 'Kho', send_weekday: '13:30', send_weekend: '13:00' }
    const at = (clock: string) => new Date(`2026-12-16T${clock}:00+01:00`)
    expect(reminderDeadline(on, [{ name: 'FDC' }, kho], at('11:00'))).toBe('13:30')
    expect(reminderDeadline(on, [{ name: 'FDC' }], at('11:00'))).toBe('20:30')
    expect(reminderDeadline(on, [kho], new Date('2026-12-19T11:00:00+01:00'))).toBe('13:00')
    expect(reminderDeadline(on, [kho], at('13:30'))).toBeNull()
    expect(reminderDeadline({ ...on, autoSend: false }, [kho], at('11:00'))).toBeNull()
    expect(reminderDeadline({ ...on, dryRun: true }, [kho], at('11:00'))).toBeNull()
  })

  it('bygger och läser länken till beställningssidan', () => {
    const emp = '11111111-2222-3333-4444-555555555555'
    const token = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    const path = reminderPath('Woso Triangeln', { vendors: ['Kho', 'Easy Asia'], employeeId: emp, token })
    expect(path.startsWith('/order/woso-triangeln?')).toBe(true)
    expect(parseReminderParams(path.slice(path.indexOf('?')))).toEqual({ vendors: ['Kho', 'Easy Asia'], employeeId: emp, token })
    expect(reminderPath('Chao', { vendors: [], employeeId: null, token: null })).toBe('/order/chao')
  })

  it('ignorerar trasiga id i länken', () => {
    expect(parseReminderParams('?leverantor=Kho&anstalld=x&paminn=1')).toEqual({ vendors: ['Kho'], employeeId: null, token: null })
  })
})

describe('toE164', () => {
  it('ger svenska nummer landskod', () => {
    expect(toE164('070-123 45 67')).toBe('+46701234567')
    expect(toE164('+46 70 123 45 67')).toBe('+46701234567')
    expect(toE164('0046701234567')).toBe('+46701234567')
    expect(toE164('46701234567')).toBe('+46701234567')
    expect(toE164('(08) 123 456 78')).toBe('+46812345678')
  })

  it('säger nej till sådant som inte är nummer', () => {
    expect(toE164(null)).toBeNull()
    expect(toE164('')).toBeNull()
    expect(toE164('12345')).toBeNull()
    expect(toE164('070-12')).toBeNull()
    expect(toE164('ring Bao')).toBeNull()
    expect(toE164('+460701234567')).toBeNull()
  })
})

describe('findByName', () => {
  const people = [{ name: 'Bao Nguyen' }, { name: 'Lan Tran' }, { name: 'Lan Pham' }, { name: 'Hai' }]
  it('hittar på hela namnet eller ett unikt förnamn', () => {
    expect(findByName('bao nguyen', people)?.name).toBe('Bao Nguyen')
    expect(findByName('Bao', people)?.name).toBe('Bao Nguyen')
    expect(findByName('Hai Le', people)?.name).toBe('Hai')
  })
  it('gissar inte när förnamnet är vanligt', () => {
    expect(findByName('Lan', people)).toBeNull()
    expect(findByName('Lan Tran', people)?.name).toBe('Lan Tran')
    expect(findByName(null, people)).toBeNull()
  })
})

describe('smsFallbackDue', () => {
  const now = at(MONDAY, '10:40')
  const row = (p: Partial<SentReminderRow>): SentReminderRow => ({
    token: 't1', location_id: 'L1', vendor: 'Kho', channel: 'push', status: 'sent',
    sent_at: at(MONDAY, '10:00').toISOString(), opened_at: null, sms_at: null, ...p,
  })
  const waiting = () => true

  it('skickar SMS när pushen inte öppnats inom 30 minuter', () => {
    expect([...smsFallbackDue([row({})], now, waiting)]).toEqual([['t1', ['Kho']]])
  })

  it('inget SMS om pushen öppnats, redan fått SMS eller är för ny', () => {
    expect(smsFallbackDue([row({ opened_at: at(MONDAY, '10:05').toISOString() })], now, waiting).size).toBe(0)
    expect(smsFallbackDue([row({ sms_at: at(MONDAY, '10:31').toISOString() })], now, waiting).size).toBe(0)
    expect(smsFallbackDue([row({ sent_at: at(MONDAY, '10:20').toISOString() })], now, waiting).size).toBe(0)
  })

  it('inget SMS när pushen inte gick fram (då skickades SMS direkt)', () => {
    expect(smsFallbackDue([row({ channel: 'sms' })], now, waiting).size).toBe(0)
    expect(smsFallbackDue([row({ status: 'failed' })], now, waiting).size).toBe(0)
  })

  it('bara leverantörer som fortfarande väntar', () => {
    const rows = [row({}), row({ vendor: 'Tingstad' })]
    expect([...smsFallbackDue(rows, now, (_l, v) => v === 'Tingstad')]).toEqual([['t1', ['Tingstad']]])
    expect(smsFallbackDue(rows, now, () => false).size).toBe(0)
  })
})

describe('groupReminders (Logg)', () => {
  const base = {
    day: MONDAY, step: 'remind' as const, location_id: 'L1', employee_id: 'e1', recipient_name: 'Bao', role: 'orderer' as const,
    channel: 'push' as const, status: 'sent' as const, error: null, opened_at: null, sms_at: null, sms_status: null, sms_error: null,
  }
  it('slår ihop raderna i en notis och sorterar nyast först', () => {
    const rows = [
      { ...base, id: '1', vendor: 'Tingstad', token: 't1', sent_at: at(MONDAY, '10:00').toISOString() },
      { ...base, id: '2', vendor: 'Kho', token: 't1', sent_at: at(MONDAY, '10:00').toISOString() },
      { ...base, id: '3', vendor: 'Kho', token: 't2', step: 'check' as const, sent_at: at(MONDAY, '13:00').toISOString() },
    ]
    const notices = groupReminders(rows)
    expect(notices.map(n => [n.token, n.vendors.join(',')])).toEqual([['t2', 'Kho'], ['t1', 'Kho,Tingstad']])
    expect(reminderStatusText(notices[1])).toBe('Push')
    expect(reminderStatusText({ ...notices[1], opened_at: 'x' })).toBe('Push · öppnad')
    expect(reminderStatusText({ ...notices[1], channel: 'none', status: 'no_contact' })).toBe('Ingen push')
  })

  it('säger hur det gick med SMS från Macen', () => {
    const [n] = groupReminders([{ ...base, id: '1', vendor: 'Kho', token: 't1', channel: 'sms', sent_at: at(MONDAY, '10:00').toISOString() }])
    expect(reminderStatusText({ ...n, status: 'queued', sms_status: 'queued' })).toBe('SMS · väntar på Macen')
    expect(reminderStatusText({ ...n, sms_status: 'sent', opened_at: 'x' })).toBe('SMS')
    expect(reminderStatusText({ ...n, channel: 'none', status: 'no_contact', sms_status: 'skipped', sms_error: 'Macen var av' })).toBe('Skickades inte, Macen var av')
    expect(reminderStatusText({ ...n, channel: 'none', status: 'no_contact', sms_status: 'no_phone' })).toBe('Nummer och notiser saknas')
  })
})

describe('missedReminders', () => {
  const n = { location: 'Woso Triangeln', recipient: 'Bao Nguyen', vendors: ['Kho'], status: 'no_contact', phone: false, macOff: false }
  it('null när alla är skickade eller väntar på Macen', () => {
    expect(missedReminders([{ ...n, status: 'sent' }, { ...n, status: 'queued' }, { ...n, status: 'already_sent' }])).toBeNull()
  })
  it('samma orsak sägs en gång, olika orsaker efter varje namn', () => {
    const off = { ...n, phone: true, macOff: true }
    expect(missedReminders([off, { ...off, recipient: 'Su', location: 'Chao', vendors: ['FDC', 'Kho'] }])).toEqual({
      title: '2 påminnelser gick inte iväg (Macen är av)', body: 'Bao · Woso Triangeln: Kho\nSu · Chao: FDC och Kho',
    })
    expect(missedReminders([off, { ...n, recipient: 'Su' }])).toEqual({
      title: '2 påminnelser gick inte iväg',
      body: 'Bao · Woso Triangeln: Kho (Macen är av)\nSu · Woso Triangeln: Kho (nummer och notiser saknas)',
    })
  })
})

describe('påminnelsen dagen före', () => {
  const shift = (name: string) => ({ name, start: '10:00', end: '20:00' })
  const base = {
    tomorrow: [{ locationId: 'L1', vendor: 'Easy Asia' }],
    today: new Set<string>(),
    regularFor: () => 'Michelle',
    shiftsToday: () => [shift('Michelle'), shift('Hai')],
    shiftsTomorrow: () => [shift('Hai')],
  }

  it('ordinarie som jobbar i dag men är ledig i morgon får en notis', () => {
    expect(planAheadNotices(base)).toEqual([
      { locationId: 'L1', recipient: 'Michelle', items: [{ vendor: 'Easy Asia', role: 'responsible' }] },
    ])
  })

  it('ingen notis när ordinarie jobbar i morgon, eller är ledig i dag', () => {
    expect(planAheadNotices({ ...base, shiftsTomorrow: () => [shift('Michelle Tran')] })).toEqual([])
    expect(planAheadNotices({ ...base, shiftsToday: () => [shift('Hai')] })).toEqual([])
  })

  it('ingen notis när schemat inte säger något säkert', () => {
    expect(planAheadNotices({ ...base, shiftsTomorrow: () => null })).toEqual([])
    expect(planAheadNotices({ ...base, shiftsTomorrow: () => [] })).toEqual([])
    expect(planAheadNotices({ ...base, shiftsToday: () => null })).toEqual([])
  })

  it('ingen notis när leverantören väntas eller redan är beställd i dag', () => {
    expect(planAheadNotices({ ...base, today: new Set(['L1|Easy Asia']) })).toEqual([])
  })

  it('körs vid påminnelsetiden, en gång, bara när brytaren är på', () => {
    const on = ON
    expect(dueAheadStep(on, at(MONDAY, '10:05'), new Set())).toBe(true)
    expect(dueAheadStep(on, at(MONDAY, '09:55'), new Set())).toBe(false)
    expect(dueAheadStep(on, at(MONDAY, '10:35'), new Set())).toBe(false)
    expect(dueAheadStep(on, at(MONDAY, '10:05'), new Set(['ahead']))).toBe(false)
    expect(dueAheadStep(DEFAULT_FLOW_SETTINGS, at(MONDAY, '10:05'), new Set())).toBe(false)
  })

  it('texten säger att beställningen ska läggas i dag', () => {
    expect(reminderText({
      kind: 'ahead', vendors: ['Easy Asia'], recipient: 'Michelle Tran', locationName: 'Izakai Emporia',
      language: 'sv', deadline: null, texts: { sv: 'Egen text {namn}', vi: null },
    })).toBe('Hej Michelle! Du jobbar inte i morgon, men Easy Asia ska beställas i morgon. Lägg beställningen redan i dag.')
  })

  it('en order i går efter notisen räknas som dagens', () => {
    const order = (created_at: string, vendor: string, status = 'pending') =>
      ({ location_id: 'L1', created_at, status, deleted_at: null, items: [{ vendor_override: null, product: { vendor } }] })
    const rows = [{ location_id: 'L1', vendor: 'Easy Asia' }]
    expect([...orderedAhead(rows, [order('2026-12-18T14:00:00Z', 'Easy Asia')], '2026-12-19')]).toEqual(['L1|Easy Asia'])
    expect(orderedAhead(rows, [order('2026-12-18T14:00:00Z', 'Kho')], '2026-12-19').size).toBe(0)
    expect(orderedAhead(rows, [order('2026-12-17T14:00:00Z', 'Easy Asia')], '2026-12-19').size).toBe(0)
    expect(orderedAhead(rows, [order('2026-12-18T14:00:00Z', 'Easy Asia', 'stopped')], '2026-12-19').size).toBe(0)
  })
})
