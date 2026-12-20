import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import Modal from '../../ui/Modal'
import Collapse from '../../ui/Collapse'
import { useUpdateVendor } from '../../../hooks/useMetadata'
import VendorDayOverrides from './VendorDayOverrides'
import {
  EXTRA_MINUTES_MAX, EXTRA_MINUTES_MIN, EXTRA_WAIT_MINUTES, isWeekend, stockholmClock, stockholmDay,
  type FlowSettings, type VendorSendTimes,
} from '../../../lib/orderFlow'

const DAYS = [
  { key: 'weekday', column: 'send_weekday', lastColumn: 'last_weekday', label: 'Vardag (mån–fre)' },
  { key: 'weekend', column: 'send_weekend', lastColumn: 'last_weekend', label: 'Helg (lör–sön)' },
] as const

type DayKey = typeof DAYS[number]['key']
type Times = Record<DayKey, string | null>

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const inputCls = 'w-28 h-12 px-2 rounded-xl border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-base tabular-nums text-slate-900 dark:text-zinc-100 disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-indigo-500'
const noteCls = 'mt-4 rounded-lg bg-amber-50 dark:bg-amber-950/50 px-3 py-2 text-sm text-amber-800 dark:text-amber-300'

// Leverantörens tider, vardag och helg var för sig: egen utskickstid (annars den vanliga under
// Tider), sista tid för dagen, och vad som händer med ordrar som kommer efter utskicket.
// Sist i rutan: avvikande dagar (VendorDayOverrides), som sparas var för sig.
// Öppnas från Settings (Leverantörer och Beställningsflöde).
export default function VendorTimeModal({ vendor, onClose, settings }: {
  vendor: (VendorSendTimes & { id: string }) | null
  onClose: () => void
  settings: FlowSettings
}) {
  const update = useUpdateVendor()
  // null = vanlig tid
  const [draft, setDraft] = useState<Times>({ weekday: null, weekend: null })
  // null = ingen sista tid
  const [last, setLast] = useState<Times>({ weekday: null, weekend: null })
  // null = av; text så att fältet går att tömma medan man skriver
  const [minutes, setMinutes] = useState<string | null>(null)

  // Börja om från de sparade tiderna varje gång rutan öppnas
  useEffect(() => {
    if (!vendor) return
    setDraft({ weekday: vendor.send_weekday ?? null, weekend: vendor.send_weekend ?? null })
    setLast({ weekday: vendor.last_weekday ?? null, weekend: vendor.last_weekend ?? null })
    setMinutes(vendor.extra_minutes != null ? String(vendor.extra_minutes) : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendor?.id])

  const sendTime = (k: DayKey) => draft[k] ?? settings[k].send
  const minutesValue = minutes === null ? null : Number(minutes)
  const minutesBad = minutesValue !== null
    && !(Number.isInteger(minutesValue) && minutesValue >= EXTRA_MINUTES_MIN && minutesValue <= EXTRA_MINUTES_MAX)
  const badTime = DAYS.some(d => [draft[d.key], last[d.key]].some(t => t !== null && !TIME_RE.test(t)))
  // Sista tiden måste ligga efter utskicket, annars finns inget att samla
  const lastTooEarly = (k: DayKey) => last[k] !== null && TIME_RE.test(last[k]!) && last[k]! <= sendTime(k)
  const invalid = badTime || minutesBad || DAYS.some(d => lastTooEarly(d.key))
  const changed = !!vendor && (
    DAYS.some(d => (vendor[d.column] ?? null) !== draft[d.key] || (vendor[d.lastColumn] ?? null) !== last[d.key])
    || (vendor.extra_minutes ?? null) !== minutesValue)

  // Ändras dagens tid till ett klockslag som redan passerat gäller den från nästa dag
  const now = new Date()
  const todayKey = isWeekend(stockholmDay(now)) ? 'weekend' : 'weekday'
  const todayColumn = DAYS.find(d => d.key === todayKey)!.column
  const todayTime = sendTime(todayKey)
  const passedToday = !!vendor && (vendor[todayColumn] ?? null) !== draft[todayKey] && !badTime && todayTime <= stockholmClock(now)
  const beforeCheck = settings.remindersEnabled && DAYS.some(d => draft[d.key] !== null && draft[d.key]! <= settings[d.key].check)

  const save = () => {
    if (!vendor || invalid) return
    update.mutate({
      id: vendor.id,
      send_weekday: draft.weekday, send_weekend: draft.weekend,
      last_weekday: last.weekday, last_weekend: last.weekend,
      extra_minutes: minutesValue,
    }, {
      onSuccess: () => { toast.success(`Tiderna för ${vendor.name} är sparade`); onClose() },
      onError: err => toast.error(err instanceof Error ? err.message : 'Kunde inte spara'),
    })
  }

  const seg = (on: boolean) => `flex-1 min-h-[40px] px-2 rounded-lg text-xs font-semibold transition-colors ${on
    ? 'bg-white dark:bg-zinc-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
    : 'text-slate-600 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200'}`

  // Vad som händer med en order som kommer efter utskicket, med rutans val
  const anyLast = DAYS.some(d => last[d.key] !== null)
  const lateText = minutesValue !== null
    ? `En order som kommer efter utskicket skickas för sig ${minutesBad ? 'några' : minutesValue} minuter efter att den lagts${anyLast ? ', dock senast vid sista tiden. Efter sista tiden följer den med nästa dag' : ''}.`
    : anyLast
      ? 'Allt som kommer efter utskicket samlas och skickas i ett meddelande vid sista tiden. Det som kommer efter sista tiden, eller en dag utan sista tid, följer med nästa dag.'
      : 'Ordrar som kommer efter utskicket följer med nästa dag, om du inte skickar dem för hand.'

  return (
    <Modal open={vendor !== null} onClose={onClose} title={`Utskick · ${vendor?.name ?? ''}`} maxWidth="max-w-md">
      <div className="space-y-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">Utskickstid</p>
        {DAYS.map(d => {
          const own = draft[d.key]
          const usual = settings[d.key].send
          return (
            <div key={d.key} role="group" aria-label={d.label} className="space-y-1.5">
              <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100">{d.label}</p>
              <div className="flex items-center gap-2">
                <div className="flex-1 flex gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-zinc-800">
                  <button aria-pressed={own === null} onClick={() => setDraft(x => ({ ...x, [d.key]: null }))} className={seg(own === null)}>
                    Vanlig tid {usual}
                  </button>
                  <button aria-pressed={own !== null} onClick={() => setDraft(x => ({ ...x, [d.key]: x[d.key] ?? vendor?.[d.column] ?? usual }))} className={seg(own !== null)}>
                    Egen tid
                  </button>
                </div>
                <input
                  type="time"
                  aria-label={`Egen utskickstid, ${d.label}`}
                  value={own ?? usual}
                  disabled={own === null}
                  onChange={e => setDraft(x => ({ ...x, [d.key]: e.target.value }))}
                  className={inputCls}
                />
              </div>
            </div>
          )
        })}

        <Collapse open={passedToday} className="!mt-0">
          <p role="status" className={noteCls}>
            {todayTime} har redan passerat i dag, så den nya tiden gäller från nästa dag. Ordrar som ligger öppna nu skickas inte automatiskt i dag.
          </p>
        </Collapse>
        <Collapse open={beforeCheck} className="!mt-0">
          <p role="status" className={noteCls}>
            Tiden ligger före kontrollen ({settings.weekday.check}, helg {settings.weekend.check}). Den andra påminnelsen kommer då efter utskicket.
          </p>
        </Collapse>

        <div className="pt-4 border-t border-slate-200 dark:border-zinc-700 space-y-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">Sista tid för dagen</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">Leverantörens deadline. Det som kommit in efter utskicket skickas samlat då.</p>
          </div>
          {DAYS.map(d => {
            const own = last[d.key]
            const early = lastTooEarly(d.key)
            return (
              <div key={d.key} role="group" aria-label={`Sista tid, ${d.label}`} className="space-y-1.5">
                <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100">{d.label}</p>
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-zinc-800">
                    <button aria-pressed={own === null} onClick={() => setLast(x => ({ ...x, [d.key]: null }))} className={seg(own === null)}>
                      Ingen
                    </button>
                    <button aria-pressed={own !== null} onClick={() => setLast(x => ({ ...x, [d.key]: x[d.key] ?? vendor?.[d.lastColumn] ?? '17:00' }))} className={seg(own !== null)}>
                      Sista tid
                    </button>
                  </div>
                  <input
                    type="time"
                    aria-label={`Sista tid, ${d.label}`}
                    aria-invalid={early}
                    value={own ?? '17:00'}
                    disabled={own === null}
                    onChange={e => setLast(x => ({ ...x, [d.key]: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                {early && <p role="alert" className="text-xs text-red-600 dark:text-red-400">Sista tiden måste vara efter utskicket {sendTime(d.key)}.</p>}
              </div>
            )
          })}

          <div className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100">Skicka sena ordrar för sig</p>
              <p className="text-xs text-slate-500 dark:text-zinc-400">Varje sen order går efter några minuter i stället för samlat.</p>
            </div>
            {minutes !== null && (
              <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-zinc-300">
                <input
                  type="number"
                  inputMode="numeric"
                  min={EXTRA_MINUTES_MIN}
                  max={EXTRA_MINUTES_MAX}
                  step={5}
                  aria-label="Minuter efter att ordern lagts"
                  aria-invalid={minutesBad}
                  value={minutes}
                  onChange={e => setMinutes(e.target.value)}
                  className="w-16 h-12 px-2 rounded-xl border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-base tabular-nums text-center text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                min
              </label>
            )}
            <button
              role="switch"
              aria-checked={minutes !== null}
              aria-label="Skicka sena ordrar för sig"
              onClick={() => setMinutes(m => (m === null ? String(vendor?.extra_minutes ?? EXTRA_WAIT_MINUTES) : null))}
              className={`relative shrink-0 w-12 h-7 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${minutes !== null ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-zinc-600'}`}
            >
              <span className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow transition-transform ${minutes !== null ? 'translate-x-5' : ''}`} />
            </button>
          </div>
          {minutesBad && <p role="alert" className="text-xs text-red-600 dark:text-red-400">Ange {EXTRA_MINUTES_MIN}–{EXTRA_MINUTES_MAX} minuter.</p>}

          <p role="status" className="rounded-lg bg-slate-100 dark:bg-zinc-800 px-3 py-2 text-xs text-slate-600 dark:text-zinc-300">{lateText}</p>
        </div>

        {vendor && <VendorDayOverrides vendor={vendor} settings={settings} />}

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="h-10 px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">
            Avbryt
          </button>
          <button onClick={save} disabled={invalid || !changed || update.isPending}
            className="h-10 px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors">
            Spara
          </button>
        </div>
      </div>
    </Modal>
  )
}
