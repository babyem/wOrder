import { useState } from 'react'
import toast from 'react-hot-toast'
import { Plus, X } from 'lucide-react'
import Collapse from '../../ui/Collapse'
import { useDeleteVendorDay, useSaveVendorDay } from '../../../hooks/useMetadata'
import {
  addDays, dayOverride, dayOverrideText, lastTimeFor, sendTimeFor, stockholmDay, upcomingOverrides, weekdayOf, WEEKDAY_SHORT,
  type DayExpect, type FlowSettings, type VendorSendTimes,
} from '../../../lib/orderFlow'

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const inputCls = 'h-12 px-2 rounded-xl border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-base tabular-nums text-slate-900 dark:text-zinc-100 disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-indigo-500'

const EXPECT: { key: DayExpect; label: string; hint: string }[] = [
  { key: 'normal', label: 'Som vanligt', hint: 'Samma butiker som brukar beställa den veckodagen väntas och påminns.' },
  { key: 'none', label: 'Ingen beställning', hint: 'Inget väntas och ingen påminns den dagen. En order som ändå läggs skickas som vanligt.' },
  { key: 'extra', label: 'Extra dag', hint: 'Butikerna som brukar beställa härifrån väntas och påminns den dagen, fast det inte är deras vanliga dag.' },
]

/** "ons 2026-12-23" */
const dayLabel = (day: string) => `${WEEKDAY_SHORT[weekdayOf(day)]} ${day}`

// Avvikande dagar för en leverantör: en enstaka dag med annan utskickstid, annan sista tid, ingen
// beställning eller en extra beställningsdag (vendor_day_overrides, migration 057). Varje rad
// sparas direkt, oberoende av rutans Spara. Visas i VendorTimeModal.
export default function VendorDayOverrides({ vendor, settings }: {
  vendor: VendorSendTimes & { id: string }
  settings: FlowSettings
}) {
  const save = useSaveVendorDay()
  const remove = useDeleteVendorDay()
  const today = stockholmDay(new Date())
  const rows = upcomingOverrides(vendor, today)

  const [open, setOpen] = useState(false)
  const [day, setDay] = useState(addDays(today, 1))
  const [expect, setExpect] = useState<DayExpect>('normal')
  // null = som vanligt
  const [send, setSend] = useState<string | null>(null)
  const [last, setLast] = useState<string | null>(null)
  const [note, setNote] = useState('')

  // Dagens vanliga tider, utan avvikelsen som kanske redan finns den dagen
  const plain = { ...vendor, day_overrides: null }
  const dayOk = DAY_RE.test(day)
  const usualSend = dayOk ? sendTimeFor(settings, plain, day) : settings.weekday.send
  const usualLast = dayOk ? lastTimeFor(plain, day) : null
  const times = expect !== 'none'
  const sendValue = times ? send : null
  const lastValue = times ? last : null

  const past = dayOk && day < today
  const badTime = [sendValue, lastValue].some(t => t !== null && !TIME_RE.test(t))
  const lastTooEarly = lastValue !== null && TIME_RE.test(lastValue) && lastValue <= (sendValue ?? usualSend)
  const nothing = expect === 'normal' && sendValue === null && lastValue === null
  const invalid = !dayOk || past || badTime || lastTooEarly || nothing
  const replaces = dayOk && !!dayOverride(vendor, day)

  const reset = () => {
    setOpen(false)
    setExpect('normal')
    setSend(null)
    setLast(null)
    setNote('')
  }

  const add = () => {
    if (invalid) return
    save.mutate({
      vendor_id: vendor.id, day, expect, send_time: sendValue, last_time: lastValue, note: note.trim() || null,
    }, {
      onSuccess: () => { toast.success(`Avvikelsen ${day} är sparad`); reset() },
      onError: err => toast.error(err instanceof Error ? err.message : 'Kunde inte spara'),
    })
  }

  const seg = (on: boolean) => `flex-1 min-h-[40px] px-2 rounded-lg text-xs font-semibold transition-colors ${on
    ? 'bg-white dark:bg-zinc-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
    : 'text-slate-600 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200'}`

  const timeRow = (label: string, value: string | null, set: (v: string | null) => void, usual: string | null, fallback: string) => (
    <div role="group" aria-label={`${label}, avvikande dag`} className="space-y-1.5">
      <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100">{label}</p>
      <div className="flex items-center gap-2">
        <div className="flex-1 flex gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-zinc-800">
          <button aria-pressed={value === null} onClick={() => set(null)} className={seg(value === null)}>
            Som vanligt{usual ? ` ${usual}` : ''}
          </button>
          <button aria-pressed={value !== null} onClick={() => set(value ?? usual ?? fallback)} className={seg(value !== null)}>
            Annan tid
          </button>
        </div>
        <input
          type="time"
          aria-label={`${label} den dagen`}
          value={value ?? usual ?? fallback}
          disabled={value === null}
          onChange={e => set(e.target.value)}
          className={`${inputCls} w-28`}
        />
      </div>
    </div>
  )

  return (
    <div className="pt-4 border-t border-slate-200 dark:border-zinc-700 space-y-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">Avvikande dagar</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
          En enstaka dag med andra tider eller annan beställningsdag än vanligt, t.ex. inför en helg. Gäller bara den dagen.
        </p>
      </div>

      {rows.length > 0 && (
        <ul className="rounded-xl border border-slate-200 dark:border-zinc-700 divide-y divide-slate-200 dark:divide-zinc-700">
          {rows.map(o => (
            <li key={o.day} className="flex items-center gap-2 pl-3 pr-1 py-1.5">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold tabular-nums text-slate-800 dark:text-zinc-100">{dayLabel(o.day)}</p>
                <p className="text-xs text-slate-600 dark:text-zinc-300">
                  {dayOverrideText(o)}{o.note ? ` · ${o.note}` : ''}
                </p>
              </div>
              <button
                onClick={() => o.id && remove.mutate(o.id, {
                  onSuccess: () => toast.success(`Avvikelsen ${o.day} är borttagen`),
                  onError: err => toast.error(err instanceof Error ? err.message : 'Kunde inte ta bort'),
                })}
                disabled={remove.isPending}
                aria-label={`Ta bort avvikelsen ${o.day}`}
                title="Ta bort"
                className="w-11 h-11 shrink-0 rounded-full inline-flex items-center justify-center text-slate-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 transition-colors disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {!open && (
        <button onClick={() => setOpen(true)}
          className="h-11 px-3 rounded-xl border border-dashed border-slate-300 dark:border-zinc-600 text-sm font-medium text-slate-700 dark:text-zinc-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors">
          <Plus size={16} /> Lägg till avvikande dag
        </button>
      )}

      <Collapse open={open} className="!mt-0">
        <div className="mt-1 rounded-xl bg-slate-50 dark:bg-zinc-800/60 p-3 space-y-3">
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold text-slate-800 dark:text-zinc-100">Dag</span>
            <input
              type="date"
              min={today}
              value={day}
              aria-invalid={!dayOk || past}
              onChange={e => setDay(e.target.value)}
              className={`${inputCls} w-full`}
            />
          </label>
          {past && <p role="alert" className="text-xs text-red-600 dark:text-red-400">Dagen har redan varit.</p>}
          {replaces && !past && (
            <p role="status" className="text-xs text-amber-700 dark:text-amber-300">Den dagen har redan en avvikelse. Den ersätts.</p>
          )}

          <div role="group" aria-label="Beställning den dagen" className="space-y-1.5">
            <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100">Beställning den dagen</p>
            <div className="flex gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-zinc-800">
              {EXPECT.map(x => (
                <button key={x.key} aria-pressed={expect === x.key} onClick={() => setExpect(x.key)} className={seg(expect === x.key)}>
                  {x.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 dark:text-zinc-400">{EXPECT.find(x => x.key === expect)!.hint}</p>
          </div>

          {times && timeRow('Utskick', send, setSend, usualSend, '12:00')}
          {times && timeRow('Sista tid', last, setLast, usualLast, '17:00')}
          {lastTooEarly && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">Sista tiden måste vara efter utskicket {sendValue ?? usualSend}.</p>
          )}

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold text-slate-800 dark:text-zinc-100">Anteckning (valfri)</span>
            <input
              type="text"
              value={note}
              maxLength={80}
              placeholder="T.ex. julveckan"
              onChange={e => setNote(e.target.value)}
              className={`${inputCls} w-full`}
            />
          </label>

          <div className="flex justify-end gap-2">
            <button onClick={reset} className="h-11 px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">
              Avbryt
            </button>
            <button onClick={add} disabled={invalid || save.isPending}
              className="h-11 px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors">
              Lägg till
            </button>
          </div>
        </div>
      </Collapse>
    </div>
  )
}
