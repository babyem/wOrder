import { useMemo, useState } from 'react'
import Modal from '../../ui/Modal'
import { useDayOverrides, useExpectationConfigs, useOrderActivity } from '../../../hooks/useOrderFlow'
import { addDays, locationOverrideText, openDayBefore, weekdayStats, type LocationDeviation } from '../../../lib/orderFlow'
import { shortDay } from '../../../lib/flowExample'
import { overlapping, periodText, storesText, upcomingHolidays, usualInPeriod } from '../../../lib/deviations'
import type { Location } from '../../../types'

// Ny eller ändrad avvikande dag för en eller flera verksamheter. Visar vad som brukar beställas
// under tiden, så att en stängd dag inte gör att veckans beställning missas.

const labelCls = 'block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1.5'
const inputCls = 'w-full min-w-0 h-11 px-3 rounded-xl border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-base sm:text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500'
const chipOff = 'border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800'
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

interface Props {
  editing: LocationDeviation | 'new' | null
  onClose: () => void
  locations: Location[]
  all: LocationDeviation[]
  today: string
  busy: boolean
  onSave: (d: LocationDeviation) => void
  onRemove: (d: LocationDeviation) => void
}

export default function DeviationModal({ editing, onClose, ...rest }: Props) {
  return (
    <Modal open={editing !== null} onClose={onClose} title={editing === 'new' ? 'Ny avvikande dag' : 'Ändra avvikande dag'}>
      {editing && <DeviationForm key={editing === 'new' ? 'new' : editing.id} saved={editing === 'new' ? null : editing} {...rest} />}
    </Modal>
  )
}

function Segments<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-zinc-800">
      {options.map(o => (
        <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`flex-1 min-h-11 px-2 rounded-lg text-sm font-semibold transition-colors ${value === o.value
            ? 'bg-white dark:bg-zinc-950 text-indigo-700 dark:text-indigo-300 shadow-sm ring-1 ring-indigo-200 dark:ring-indigo-800'
            : 'text-slate-700 dark:text-zinc-300'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function DeviationForm({ saved, locations, all, today, busy, onSave, onRemove }: Omit<Props, 'editing' | 'onClose'> & { saved: LocationDeviation | null }) {
  const { data: activity } = useOrderActivity()
  const { data: configs } = useExpectationConfigs()
  const { data: pairOverrides } = useDayOverrides()
  const stats = useMemo(() => weekdayStats(activity ?? [], today), [activity, today])

  const [from, setFrom] = useState(saved?.from_day ?? '')
  const [to, setTo] = useState(saved?.to_day ?? '')
  const [stores, setStores] = useState<string[]>(saved?.location_ids ?? [])
  const [kind, setKind] = useState<LocationDeviation['kind']>(saved?.kind ?? 'closed')
  const [time, setTime] = useState(saved?.order_by ?? '11:00')
  const [before, setBefore] = useState(saved && saved.kind === 'closed' ? saved.order_before : true)

  const holidays = useMemo(() => upcomingHolidays(today), [today])
  // En pågående period får behålla sin start
  const earliest = saved && saved.from_day < today ? saved.from_day : today
  const validDays = !!from && !!to && from >= earliest && to >= from && to >= today
  const draft: LocationDeviation = {
    ...(saved?.id ? { id: saved.id } : {}),
    location_ids: locations.filter(l => stores.includes(l.id)).map(l => l.id),
    from_day: from, to_day: to, kind, order_by: kind === 'time' ? time : null, order_before: false,
  }
  const ready = validDays && draft.location_ids.length > 0

  const usual = useMemo(
    () => (ready ? usualInPeriod(stats, configs ?? [], stores, { from_day: from, to_day: to }) : []),
    [ready, stats, configs, stores, from, to])
  // Sista öppna dagen före, per butik. En dag som redan varit går inte att flytta till.
  const others = all.filter(d => d.id !== saved?.id)
  const targets = ready
    ? [...new Set(usual.flatMap(u => u.locationIds).map(id => openDayBefore([...others, draft], id, from)))]
    : []
  const canMove = kind === 'closed' && targets.length > 0 && targets.every(d => d >= today)
  const targetText = targets.length === 1 ? shortDay(targets[0]) : 'dagen före'
  draft.order_before = canMove && before

  const clash = ready ? overlapping(draft, all) : null
  // Inlagda på butiken för en enskild leverantör: de vinner över den här
  const own = ready
    ? (pairOverrides ?? []).filter(o => o.day >= from && o.day <= to && stores.includes(o.location_id) && (kind === 'time' || o.kind === 'order'))
    : []
  const nameOf = (id: string) => locations.find(l => l.id === id)?.name ?? ''

  const error = from && to && !validDays
    ? 'Välj i dag eller en kommande dag, och ett slut som inte är före starten.'
    : kind === 'time' && !TIME.test(time) ? 'Fyll i ett klockslag.'
      : clash ? `${nameOf(clash.location_ids.find(id => stores.includes(id)) ?? '')} har redan en avvikande dag ${periodText(clash)}.`
        : null
  const who = storesText(draft.location_ids, locations)
  const summary = !ready
    ? 'Välj dag och minst en verksamhet.'
    : kind === 'closed'
      ? `${who}: stängt ${periodText(draft)}. Inget väntas och ingen påminns.${draft.order_before ? ` Beställningarna väntas ${targetText} i stället.` : ''}`
      : `${who}: beställ senast ${time} ${periodText(draft)}.`

  const pickHoliday = (day: string) => {
    // Dagen intill det valda förlänger perioden, annars börjar den om
    if (from && to && day === addDays(to, 1)) setTo(day)
    else if (from && to && day === addDays(from, -1)) setFrom(day)
    else { setFrom(day); setTo(day) }
  }

  return (
    <div className="space-y-5">
      <div>
        <p className={labelCls}>Vilken dag?</p>
        <div className="flex flex-wrap gap-2">
          {holidays.map(h => {
            const on = validDays && from <= h.day && to >= h.day
            return (
              <button key={h.day} aria-pressed={on} title={h.day} onClick={() => pickHoliday(h.day)}
                className={`min-h-11 px-3 rounded-xl border text-[13px] font-semibold transition-colors ${on
                  ? 'border-indigo-300 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300'
                  : chipOff}`}>
                {h.name}
              </button>
            )
          })}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <div className="min-w-0">
            <label className={labelCls} htmlFor="deviation-from">Från</label>
            <input id="deviation-from" type="date" min={earliest} value={from} className={inputCls}
              onChange={e => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value) }} />
          </div>
          <div className="min-w-0">
            <label className={labelCls} htmlFor="deviation-to">Till och med</label>
            <input id="deviation-to" type="date" min={from || today} value={to} className={inputCls}
              onChange={e => { setTo(e.target.value); if (!from) setFrom(e.target.value) }} />
          </div>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold text-slate-600 dark:text-zinc-300">Vilka verksamheter?</p>
          <button onClick={() => setStores(stores.length === locations.length ? [] : locations.map(l => l.id))}
            className="min-h-11 pl-3 text-sm font-semibold text-indigo-700 dark:text-indigo-300 hover:underline">
            {stores.length === locations.length ? 'Avmarkera alla' : 'Välj alla'}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {locations.map(l => {
            const on = stores.includes(l.id)
            return (
              <button key={l.id} aria-pressed={on} onClick={() => setStores(on ? stores.filter(id => id !== l.id) : [...stores, l.id])}
                className={`min-h-11 px-3.5 rounded-xl border text-sm font-semibold transition-colors ${on ? 'border-indigo-600 bg-indigo-600 text-white' : chipOff}`}>
                {l.name}
              </button>
            )
          })}
        </div>
      </div>

      <div>
        <p className={labelCls}>Vad gäller?</p>
        <Segments label="Vad gäller" value={kind} onChange={setKind}
          options={[{ value: 'closed', label: 'Stängt' }, { value: 'time', label: 'Beställ senast' }]} />
        {kind === 'time' && (
          <div className="mt-3 w-36">
            <label className={labelCls} htmlFor="deviation-time">Klockan</label>
            <input id="deviation-time" type="time" value={time} onChange={e => setTime(e.target.value)} className={inputCls} />
          </div>
        )}
      </div>

      {ready && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3 space-y-3">
          {usual.length === 0 ? (
            <p className="text-sm text-slate-700 dark:text-zinc-200">
              {activity && configs ? 'Inget brukar beställas då.' : 'Räknar vad som brukar beställas…'}
            </p>
          ) : (
            <>
              <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{kind === 'closed' ? 'Brukar beställas då' : 'Får den nya tiden'}</p>
              <ul className="space-y-1 text-sm">
                {usual.map(u => (
                  <li key={u.vendor} className="flex justify-between gap-3">
                    <span className="font-semibold text-slate-800 dark:text-zinc-100">{u.vendor}</span>
                    <span className="text-right text-slate-600 dark:text-zinc-300">
                      {u.locationIds.length > 3 ? `${u.locationIds.length} verksamheter` : u.locationIds.map(nameOf).join(', ')}
                    </span>
                  </li>
                ))}
              </ul>
              {kind === 'time' && (
                <p className="text-xs text-slate-600 dark:text-zinc-300">
                  Leverantörens hela utskick går {time || '–'} den dagen, även för övriga verksamheter.
                </p>
              )}
              {canMove && (
                <div>
                  <p className={labelCls}>Vad händer med de beställningarna?</p>
                  <Segments label="Beställningarna" value={before ? 'before' : 'skip'} onChange={v => setBefore(v === 'before')}
                    options={[{ value: 'before', label: `Beställ ${targetText}` }, { value: 'skip', label: 'Hoppa över' }]} />
                </div>
              )}
            </>
          )}
          {own.length > 0 && (
            <p className="text-xs text-slate-600 dark:text-zinc-300">
              Inlagt på butiken gäller ändå: {own.map(o => `${nameOf(o.location_id)}, ${o.vendor} ${shortDay(o.day)} (${locationOverrideText(o)})`).join(' · ')}.
            </p>
          )}
        </div>
      )}

      {/* Ligger kvar nederst medan formuläret scrollar */}
      <div className="sticky -bottom-6 -mx-6 !-mb-6 px-6 pt-3 pb-4 space-y-2.5 bg-white dark:bg-zinc-900 border-t border-slate-200 dark:border-zinc-800">
        <p role={error ? 'alert' : 'status'} className={error ? 'text-sm font-semibold text-red-600 dark:text-red-400' : 'text-sm text-slate-600 dark:text-zinc-300'}>
          {error ?? summary}
        </p>
        <div className="flex gap-2">
          {saved && (
            <button onClick={() => onRemove(saved)} disabled={busy}
              className="h-11 px-4 rounded-xl border border-red-300 dark:border-red-900 text-sm font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 disabled:opacity-50 transition-colors">
              Ta bort
            </button>
          )}
          <button onClick={() => onSave(draft)} disabled={!ready || !!error || busy}
            className="flex-1 h-11 px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-40 transition-colors">
            Spara
          </button>
        </div>
      </div>
    </div>
  )
}
