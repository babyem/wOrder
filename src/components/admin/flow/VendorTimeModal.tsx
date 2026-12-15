import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import Modal from '../../ui/Modal'
import Collapse from '../../ui/Collapse'
import { useUpdateVendor } from '../../../hooks/useMetadata'
import { isWeekend, stockholmClock, stockholmDay, type FlowSettings, type VendorSendTimes } from '../../../lib/orderFlow'

const DAYS = [
  { key: 'weekday', column: 'send_weekday', label: 'Vardag (mån–fre)' },
  { key: 'weekend', column: 'send_weekend', label: 'Helg (lör–sön)' },
] as const

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

// Egen utskickstid för en leverantör, vardag och helg var för sig. Utan egen tid gäller den
// vanliga under Tider. Öppnas från Settings (Leverantörer och Beställningsflöde).
export default function VendorTimeModal({ vendor, onClose, settings }: {
  vendor: (VendorSendTimes & { id: string }) | null
  onClose: () => void
  settings: FlowSettings
}) {
  const update = useUpdateVendor()
  // null = vanlig tid
  const [draft, setDraft] = useState<{ weekday: string | null; weekend: string | null }>({ weekday: null, weekend: null })

  // Börja om från de sparade tiderna varje gång rutan öppnas
  useEffect(() => {
    if (vendor) setDraft({ weekday: vendor.send_weekday ?? null, weekend: vendor.send_weekend ?? null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendor?.id])

  const invalid = DAYS.some(d => draft[d.key] !== null && !TIME_RE.test(draft[d.key] ?? ''))
  const changed = !!vendor && DAYS.some(d => (vendor[d.column] ?? null) !== draft[d.key])

  // Ändras dagens tid till ett klockslag som redan passerat gäller den från nästa dag
  const now = new Date()
  const todayKey = isWeekend(stockholmDay(now)) ? 'weekend' : 'weekday'
  const todayColumn = DAYS.find(d => d.key === todayKey)!.column
  const todayTime = draft[todayKey] ?? settings[todayKey].send
  const passedToday = !!vendor && (vendor[todayColumn] ?? null) !== draft[todayKey] && !invalid && todayTime <= stockholmClock(now)
  const beforeCheck = settings.remindersEnabled && DAYS.some(d => draft[d.key] !== null && draft[d.key]! <= settings[d.key].check)

  const save = () => {
    if (!vendor || invalid) return
    update.mutate({ id: vendor.id, send_weekday: draft.weekday, send_weekend: draft.weekend }, {
      onSuccess: () => { toast.success(`Utskickstiden för ${vendor.name} är sparad`); onClose() },
      onError: err => toast.error(err instanceof Error ? err.message : 'Kunde inte spara'),
    })
  }

  const seg = (on: boolean) => `flex-1 min-h-[40px] px-2 rounded-lg text-xs font-semibold transition-colors ${on
    ? 'bg-white dark:bg-zinc-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
    : 'text-slate-600 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200'}`

  return (
    <Modal open={vendor !== null} onClose={onClose} title={`Utskickstid · ${vendor?.name ?? ''}`} maxWidth="max-w-md">
      <div className="space-y-4">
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
                  className="w-28 h-12 px-2 rounded-xl border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-base tabular-nums text-slate-900 dark:text-zinc-100 disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          )
        })}

        <Collapse open={passedToday} className="!mt-0">
          <p role="status" className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-950/50 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            {todayTime} har redan passerat i dag, så den nya tiden gäller från nästa dag. Ordrar som ligger öppna nu skickas inte automatiskt i dag.
          </p>
        </Collapse>
        <Collapse open={beforeCheck} className="!mt-0">
          <p role="status" className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-950/50 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            Tiden ligger före kontrollen ({settings.weekday.check}, helg {settings.weekend.check}). Den andra påminnelsen kommer då efter utskicket.
          </p>
        </Collapse>
        <p className="text-xs text-slate-500 dark:text-zinc-400">
          Ordrar som kommer in efter utskicket följer med nästa dag, om du inte skickar dem för hand.
        </p>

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
