// Exemplet i Settings → Beställningsflöde → Butiker ("Visa exempel"): vad som händer en dag för
// en butik och en leverantör, i några vanliga fall. Allt räknas ur samma inställningar och med
// samma funktioner som flödet kör (orderFlow.ts), så exemplet visar det som faktiskt kommer att
// hända. Ren logik utan React; testas i __tests__/flowExample.test.ts.

import {
  addDays, lastTimeFor, reminderText, sendTimeFor, timesFor, weekdayOf, withDayOverrides, WEEKDAY_SHORT,
  type FlowSettings, type LocationDayOverride, type VendorSendTimes,
} from './orderFlow'

export interface FlowBranch {
  label: string
  text: string
  /** Utfallet som gäller i det här fallet */
  hit: boolean
}

export interface FlowExampleStep {
  key: 'ahead' | 'remind' | 'check' | 'send' | 'late'
  /** Klockslag, eller "Efter 16:00" */
  time: string
  /** Liten etikett vid klockslaget, t.ex. "ons 23/12" */
  tag?: string
  title: string
  text: string
  /** Steget händer inte i det här fallet */
  skipped: boolean
  branches: FlowBranch[]
}

export interface FlowCase {
  key: 'usual' | 'off' | 'override' | 'early'
  name: string
  summary: string
  steps: FlowExampleStep[]
}

export interface FlowExampleInput {
  settings: FlowSettings
  vendor: VendorSendTimes & { remind_staff?: boolean | null }
  locationName: string
  /** Inställd ansvarig och reserv (leverantörens egna vinner), eller null */
  responsible: string | null
  reserve: string | null
  /** Den som oftast beställer i butiken, när ingen ansvarig är vald */
  regular: string | null
  /** Veckodagarna leverantören väntas (0 = söndag) */
  days: number[]
  /** Dagarna är valda för hand (annars räknade ur historiken) */
  fixed: boolean
  /** Butikens brytare "Påminn dagen före" */
  remindDayBefore: boolean
  /** Parets avvikande dagar */
  overrides: LocationDayOverride[]
  /** YYYY-MM-DD */
  today: string
}

const WEEKDAY_LONG = ['söndag', 'måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag']
const firstName = (name: string) => name.split(' ')[0]
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** "ons 23/12" */
export const shortDay = (day: string): string => `${WEEKDAY_SHORT[weekdayOf(day)]} ${Number(day.slice(8))}/${Number(day.slice(5, 7))}`

/** Vad som händer med en order som kommer efter leverantörens utskick den dagen. */
function lateText(vendor: VendorSendTimes, day: string): string {
  const last = lastTimeFor(vendor, day)
  if (vendor.extra_minutes != null) return `Skickas för sig efter ${vendor.extra_minutes} min${last ? `, senast ${last}` : ''}.`
  return last ? `Samlas och skickas ${last}.` : 'Följer med nästa dags utskick.'
}

export function flowExample(input: FlowExampleInput): FlowCase[] {
  const { settings, locationName, days, fixed, today } = input
  const vendor = { ...input.vendor, day_overrides: null }
  const name = vendor.name
  const who = input.responsible ?? input.regular
  const lead = who ? firstName(who) : 'Den som beställer'
  const backup = input.reserve ? firstName(input.reserve) : null
  const reminds = settings.remindersEnabled && !!input.vendor.remind_staff
  const noRemind = !settings.remindersEnabled
    ? 'Påminnelser till personalen är avstängt.'
    : `${name} påminner inte personalen.`
  const sends = settings.autoSend

  // Nästa vanliga dag för paret (i dag räknas); utan valda dagar visas dagens tider
  const usualDay = Array.from({ length: 7 }, (_, k) => addDays(today, k)).find(d => days.includes(weekdayOf(d))) ?? today
  const dayName = WEEKDAY_LONG[weekdayOf(usualDay)]

  const steps = (day: string, v: VendorSendTimes, o: {
    to: string; toHit: 'works' | 'off'; ordered: boolean; checkText?: string; sendText: string; late?: string
    tag?: string; sendTag?: string; none?: string
    /** Ingen att påminna (ansvarig ledig, ingen reserv): påminnelse och kontroll hoppas över */
    nobody?: string
  }): FlowExampleStep[] => {
    const t = timesFor(settings, day)
    const send = sendTimeFor(settings, v, day)
    const deadline = sends && !settings.dryRun ? send : null
    const sms = reminderText({
      kind: 'remind', vendors: [name], recipient: o.to, locationName, language: 'sv', deadline, texts: settings.reminderTexts,
    })
    const off = o.none ?? (reminds ? o.nobody ?? null : noRemind)
    // I klockordning: en avvikande dag kan lägga utskicket före kontrollen
    const at = (x: FlowExampleStep) => (x.key === 'ahead' ? '' : x.key === 'remind' ? t.remind : x.key === 'check' ? t.check : x.key === 'send' ? send : `${send}~`)
    const list: FlowExampleStep[] = [
      {
        key: 'remind', time: t.remind, tag: o.tag, title: 'Påminnelse', skipped: !!off,
        text: off ?? `SMS till ${o.to}: "${sms}"`,
        branches: [
          { label: `${lead} jobbar`, text: 'Får påminnelsen.', hit: !off && o.toHit === 'works' },
          { label: `${lead} är ledig`, text: backup ? `Bara ${backup} får den.` : 'Ingen reserv: ingen påminns, du får en notis.', hit: o.toHit === 'off' && !o.none && reminds },
        ],
      },
      {
        key: 'check', time: t.check, title: 'Kontroll', skipped: !!off || o.ordered,
        text: off ?? (o.ordered ? 'Ordern är redan lagd. Inget skickas.' : o.checkText ?? `Ordern saknas. SMS till ${lead}.`),
        branches: [
          { label: 'Ordern är lagd', text: 'Ingen kontroll behövs.', hit: !off && o.ordered },
          { label: 'Ordern saknas', text: `SMS till ${lead}. Är hen ledig går det bara till reserven.`, hit: !off && !o.ordered },
        ],
      },
      {
        key: 'send', time: send, tag: o.sendTag, title: 'Utskick', skipped: !sends || !!o.none,
        text: o.none ? `Inget väntas. En order som ändå läggs skickas ${send}.`
          : !sends ? 'Automatiskt utskick är av. Ordern skickas för hand från tavlan.'
          : `${o.sendText}${settings.dryRun ? ' Torrkörning är på, så inget skickas på riktigt.' : ''}`,
        branches: [
          { label: 'Vanlig dag', text: `Leverantörens tid, ${sendTimeFor(settings, vendor, day)}.`, hit: sends && !o.none && !o.sendTag },
          { label: 'Avvikande dag', text: 'Hela leverantören går vid dagens tid.', hit: sends && !!o.sendTag },
        ],
      },
      {
        key: 'late', time: `Efter ${send}`, title: 'Sena ordrar', skipped: !sends || !o.late,
        text: !sends ? 'Skickas för hand.' : o.late ?? 'Inget kom efter utskicket.',
        branches: [{ label: 'Order efter utskicket', text: lateText(v, day), hit: sends && !!o.late }],
      },
    ]
    return list.map((x, i) => ({ x, i })).sort((a, b) => at(a.x).localeCompare(at(b.x)) || a.i - b.i).map(e => e.x)
  }

  const usual: FlowCase = {
    key: 'usual',
    name: days.length ? `Vanlig ${dayName}` : 'Vanlig dag',
    summary: days.length
      ? `${cap(dayName)} är en av ${name}s dagar här. ${lead} jobbar och lägger ordern i tid.`
      : `Ingen dag är vald för ${name} här, så inget väntas och ingen påminns. Så här går en dag om en dag väljs.`,
    steps: steps(usualDay, vendor, {
      to: lead, toHit: 'works', ordered: true, sendText: `Ordern skickas till ${name}, i samma meddelande som andra butikers.`,
    }),
  }

  // Dagen före: ansvarig som jobbar då men är ledig på beställningsdagen får veta det i förväg
  const dayBefore = addDays(usualDay, -1)
  const aheadOff = !reminds ? noRemind : input.remindDayBefore ? null : `Påminn dagen före är av för ${locationName}.`
  const ahead: FlowExampleStep = {
    key: 'ahead', time: timesFor(settings, dayBefore).remind, tag: 'dagen före', title: 'Påminn dagen före', skipped: !!aheadOff,
    text: aheadOff ?? `SMS till ${lead}: "${reminderText({
      kind: 'ahead', vendors: [name], recipient: lead, locationName, language: 'sv', deadline: null, texts: settings.reminderTexts,
    })}"`,
    branches: [
      { label: `${lead} jobbar dagen före`, text: 'Får meddelandet och kan lägga ordern direkt.', hit: !aheadOff },
      { label: 'Ordern läggs dagen före', text: 'Räknas som dagens. Ingen påminns på beställningsdagen.', hit: false },
      { label: `${lead} är ledig båda dagarna`, text: 'Inget meddelande dagen före.', hit: false },
    ],
  }

  const off: FlowCase = {
    key: 'off',
    name: `${lead === 'Den som beställer' ? 'Ansvarig' : lead} är ledig`,
    summary: `${cap(dayName)}, men ${lead === 'Den som beställer' ? 'ansvarig' : lead} står inte på schemat. ${input.reserve
      ? `${backup} är reserv och får alla påminnelser den dagen. ${lead} får inga.`
      : 'Ingen reserv är vald, så ingen påminns. Du får en notis i backoffice om att beställningen saknas.'}`,
    steps: [ahead, ...steps(usualDay, vendor, {
      to: backup ?? lead, toHit: 'off', ordered: false,
      nobody: backup ? undefined : 'Ingen reserv är vald. Ingen påminns, du får en notis.',
      checkText: `Ordern saknas. SMS till ${backup}, inte till ${lead} som är ledig.`,
      sendText: `Ordern som lades efter kontrollen skickas till ${name}.`,
    })],
  }

  // Närmaste inlagda avvikelse; finns ingen visas ett påhittat exempel
  const real = input.overrides.filter(x => x.day >= today).sort((a, b) => a.day.localeCompare(b.day))[0]
  const sampleDay = Array.from({ length: 7 }, (_, k) => addDays(today, k + 1)).find(d => !days.includes(weekdayOf(d))) ?? addDays(today, 1)
  const o: LocationDayOverride = real ?? { location_id: '', vendor: name, day: sampleDay, kind: 'order', order_by: '11:00' }
  const [changed] = withDayOverrides([vendor], [{ ...o, vendor: name }])
  const usualSend = sendTimeFor(settings, vendor, o.day)
  const newSend = sendTimeFor(settings, changed, o.day)
  const beforeRemind = o.kind === 'order' && newSend <= timesFor(settings, o.day).remind
  const override: FlowCase = {
    key: 'override',
    name: 'Avvikande dag',
    summary: `${real ? '' : 'Exempel: '}${cap(shortDay(o.day))} ${real ? 'är inlagd' : 'läggs in'} som avvikande dag: ${o.kind === 'none'
      ? 'ingen beställning'
      : `beställ senast ${o.order_by}`}.${beforeRemind ? ` Tiden ligger före påminnelsen ${timesFor(settings, o.day).remind}, så påminnelsen hinner inte fram.` : ''}`,
    steps: steps(o.day, changed, o.kind === 'none'
      ? { to: lead, toHit: 'works', ordered: false, sendText: '', tag: shortDay(o.day), none: 'Skickas inte. Ingen beställning den dagen.' }
      : {
        to: lead, toHit: 'works', ordered: false, tag: shortDay(o.day),
        sendTag: newSend !== usualSend ? `i stället för ${usualSend}` : 'avvikande dag',
        sendText: `Hela ${name} går ${newSend} den dagen, alla butiker i samma meddelande.`,
        late: `En butik som beställer senare: ${lateText(changed, o.day).toLowerCase()}`,
      }),
  }

  const early: FlowCase = fixed
    ? {
      key: 'early',
      name: 'Redan beställt',
      summary: `${name} har valda dagar här. De gäller alltid: ${lead} påminns ${dayName} även om ordern lades dagen före.`,
      steps: steps(usualDay, vendor, {
        to: lead, toHit: 'works', ordered: false, sendText: `Läggs en ny order skickas den till ${name}.`,
      }),
    }
    : {
      key: 'early',
      name: 'Redan beställt',
      summary: `${lead} lade veckans order dagen före. Då räknas den som veckans och ingen påminns.`,
      steps: steps(usualDay, vendor, {
        to: lead, toHit: 'works', ordered: true, sendText: `Läggs en ny order skickas den till ${name}.`,
        none: 'Skickas inte. Veckans order är redan lagd.',
      }).map(s => (s.key === 'send' ? { ...s, text: `Inget nytt att skicka. Gårdagens order gick i går.` } : s)),
    }

  return [usual, off, override, early]
}
