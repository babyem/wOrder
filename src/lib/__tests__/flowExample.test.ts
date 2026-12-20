import { describe, it, expect } from 'vitest'
import { flowExample, shortDay, type FlowExampleInput } from '../flowExample'
import { DEFAULT_FLOW_SETTINGS } from '../orderFlow'

// 2026-12-21 är en måndag
const TODAY = '2026-12-21'
const settings = { ...DEFAULT_FLOW_SETTINGS, remindersEnabled: true, autoSend: true, dryRun: false }
const input = (o: Partial<FlowExampleInput> = {}): FlowExampleInput => ({
  settings,
  vendor: { id: 'v1', name: 'Easy Asia', send_weekday: '16:00', send_weekend: '16:00', last_weekday: '17:30', remind_staff: true },
  locationName: 'Izakai Emporia',
  responsible: 'Michelle Tran',
  reserve: 'Hai Le',
  regular: null,
  days: [6],
  fixed: true,
  remindDayBefore: true,
  overrides: [],
  today: TODAY,
  ...o,
})
const step = (cases: ReturnType<typeof flowExample>, c: string, key: string) =>
  cases.find(x => x.key === c)!.steps.find(s => s.key === key)!

describe('flowExample', () => {
  it('vanlig dag: nästa valda veckodag med leverantörens tider', () => {
    const cases = flowExample(input())
    expect(cases.map(c => c.key)).toEqual(['usual', 'off', 'override', 'early'])
    expect(cases[0].name).toBe('Vanlig lördag')
    // Lördag är helg: påminnelse 10:00, kontroll 11:30, utskick på leverantörens tid
    expect(cases[0].steps.map(s => s.time)).toEqual(['10:00', '11:30', '16:00', 'Efter 16:00'])
    expect(step(cases, 'usual', 'remind').text).toContain('SMS till Michelle')
    expect(step(cases, 'usual', 'remind').text).toContain('16:00')
    expect(step(cases, 'usual', 'check').skipped).toBe(true)
    expect(step(cases, 'usual', 'send').skipped).toBe(false)
  })

  it('ansvarig ledig: reserven får påminnelsen och kontrollen', () => {
    const cases = flowExample(input())
    const remind = step(cases, 'off', 'remind')
    expect(remind.text).toContain('SMS till Hai')
    expect(remind.branches.find(b => b.hit)?.label).toBe('Michelle är ledig')
    expect(step(cases, 'off', 'check').text).toBe('Ordern saknas. SMS till Hai, inte till Michelle som är ledig.')
  })

  it('ansvarig ledig: dagen före står först, med meddelandet eller varför det inte går', () => {
    const first = (o: Partial<FlowExampleInput> = {}) => flowExample(input(o))[1].steps[0]
    expect(first()).toMatchObject({ key: 'ahead', time: '10:00', tag: 'dagen före', skipped: false })
    expect(first().text).toBe('SMS till Michelle: "Hej Michelle! Du jobbar inte i morgon, men Easy Asia ska beställas i morgon. Lägg beställningen redan i dag."')
    expect(first({ remindDayBefore: false })).toMatchObject({ skipped: true, text: 'Påminn dagen före är av för Izakai Emporia.' })
    expect(first({ settings: { ...settings, remindersEnabled: false } }).text).toBe('Påminnelser till personalen är avstängt.')
    // Bara i fallet där ansvarig är ledig
    expect(flowExample(input())[0].steps.some(s => s.key === 'ahead')).toBe(false)
  })

  it('utan reserv: ingen påminns och backoffice får en notis', () => {
    const cases = flowExample(input({ reserve: null }))
    expect(cases[1].summary).toContain('Ingen reserv är vald')
    expect(step(cases, 'off', 'remind')).toMatchObject({ skipped: true, text: 'Ingen reserv är vald. Ingen påminns, du får en notis.' })
    expect(step(cases, 'off', 'check').skipped).toBe(true)
    // Utskicket går som vanligt
    expect(step(cases, 'off', 'send').skipped).toBe(false)
  })

  it('avvikande dag: butikens tid flyttar hela leverantörens utskick', () => {
    const cases = flowExample(input({
      overrides: [{ id: 'o1', location_id: 'loc', vendor: 'Easy Asia', day: '2026-12-23', kind: 'order', order_by: '11:00' }],
    }))
    const send = step(cases, 'override', 'send')
    expect(send.time).toBe('11:00')
    expect(send.tag).toBe('i stället för 16:00')
    expect(send.text).toContain('Hela Easy Asia går 11:00')
    expect(step(cases, 'override', 'remind').tag).toBe('ons 23/12')
    expect(step(cases, 'override', 'remind').text).toContain('11:00')
    expect(step(cases, 'override', 'late').text).toContain('samlas och skickas 17:30')
    expect(cases[2].summary).toBe('Ons 23/12 är inlagd som avvikande dag: beställ senast 11:00.')
    // Utskicket 11:00 ligger före kontrollen 13:00 den dagen: stegen står i klockordning
    expect(cases[2].steps.map(x => x.key)).toEqual(['remind', 'send', 'late', 'check'])
  })

  it('avvikande dag utan beställning: inget väntas och ingen påminns', () => {
    const cases = flowExample(input({
      overrides: [{ id: 'o1', location_id: 'loc', vendor: 'Easy Asia', day: '2026-12-26', kind: 'none', order_by: null }],
    }))
    expect(cases[2].steps.slice(0, 3).every(s => s.skipped)).toBe(true)
    expect(step(cases, 'override', 'remind').text).toBe('Skickas inte. Ingen beställning den dagen.')
  })

  it('ingen avvikelse inlagd: ett påhittat exempel, märkt som exempel', () => {
    const cases = flowExample(input())
    expect(cases[2].summary.startsWith('Exempel: ')).toBe(true)
    // Första dagen efter i dag som inte är en vanlig dag
    expect(step(cases, 'override', 'remind').tag).toBe('tis 22/12')
  })

  it('redan beställt: historikens dagar påminns inte, valda dagar påminns ändå', () => {
    expect(step(flowExample(input({ fixed: false })), 'early', 'remind').skipped).toBe(true)
    const fixed = flowExample(input())
    expect(step(fixed, 'early', 'remind').skipped).toBe(false)
    expect(fixed[3].summary).toContain('gäller alltid')
  })

  it('påminnelser av, eller leverantören påminner inte: stegen hoppas över med skälet', () => {
    const off = flowExample(input({ settings: { ...settings, remindersEnabled: false } }))
    expect(step(off, 'usual', 'remind')).toMatchObject({ skipped: true, text: 'Påminnelser till personalen är avstängt.' })
    const quiet = flowExample(input({ vendor: { id: 'v1', name: 'Easy Asia', remind_staff: false } }))
    expect(step(quiet, 'usual', 'remind').text).toBe('Easy Asia påminner inte personalen.')
  })

  it('automatiskt utskick av: skickas för hand', () => {
    const cases = flowExample(input({ settings: { ...settings, autoSend: false } }))
    expect(step(cases, 'usual', 'send')).toMatchObject({ skipped: true })
    expect(step(cases, 'usual', 'send').text).toContain('för hand')
  })

  it('sena ordrar följer leverantörens regel', () => {
    const late = (vendor: FlowExampleInput['vendor']) => step(flowExample(input({ vendor })), 'usual', 'late').branches[0].text
    expect(late({ id: 'v', name: 'Kho', last_weekend: '17:30' })).toBe('Samlas och skickas 17:30.')
    expect(late({ id: 'v', name: 'Kho', extra_minutes: 10 })).toBe('Skickas för sig efter 10 min.')
    expect(late({ id: 'v', name: 'Kho' })).toBe('Följer med nästa dags utskick.')
  })

  it('inga dagar valda: säger det och visar dagens tider', () => {
    const cases = flowExample(input({ days: [], fixed: false }))
    expect(cases[0].name).toBe('Vanlig dag')
    expect(cases[0].summary).toContain('Ingen dag är vald')
    expect(cases[0].steps[0].time).toBe('10:00')
  })

  it('shortDay', () => {
    expect(shortDay('2026-12-23')).toBe('ons 23/12')
    expect(shortDay('2027-01-02')).toBe('lör 2/1')
  })
})
