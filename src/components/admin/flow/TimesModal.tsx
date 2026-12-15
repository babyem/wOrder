import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import Modal from '../../ui/Modal'
import { useUpdateFlowSettings } from '../../../hooks/useOrderFlow'
import { validateTimes, type FlowSettings, type FlowTimes } from '../../../lib/orderFlow'

const FIELDS: { key: keyof FlowTimes; label: string }[] = [
  { key: 'remind', label: 'Påminnelse till butik' },
  { key: 'check', label: 'Kontroll och påminnelse 2' },
  { key: 'send', label: 'Skickas till leverantör' },
]

// Tiderna för påminnelse, kontroll och utskick, vardag och helg var för sig.
// Används från "Dagens flöde" på tavlan och från Settings.
export default function TimesModal({ open, onClose, settings }: { open: boolean; onClose: () => void; settings: FlowSettings }) {
  const update = useUpdateFlowSettings()
  const [tab, setTab] = useState<'weekday' | 'weekend'>('weekday')
  const [draft, setDraft] = useState({ weekday: settings.weekday, weekend: settings.weekend })

  // Börja om från de sparade tiderna varje gång rutan öppnas (inte när de hämtas om under tiden)
  useEffect(() => {
    if (open) setDraft({ weekday: settings.weekday, weekend: settings.weekend })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const errors = { weekday: validateTimes(draft.weekday), weekend: validateTimes(draft.weekend) }
  const error = errors[tab] ?? (errors.weekday ? `Vardag: ${errors.weekday}` : errors.weekend ? `Helg: ${errors.weekend}` : null)

  const save = () => {
    if (errors.weekday || errors.weekend) return
    update.mutate(draft, {
      onSuccess: () => { toast.success('Tiderna sparade'); onClose() },
      onError: err => toast.error(err instanceof Error ? err.message : 'Kunde inte spara'),
    })
  }

  return (
    <Modal open={open} onClose={onClose} title="Tider" maxWidth="max-w-md">
      <div className="space-y-4">
        <div role="group" aria-label="Visa tider för" className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-zinc-800">
          {([['weekday', 'Vardag (mån–fre)'], ['weekend', 'Helg (lör–sön)']] as const).map(([value, label]) => (
            <button key={value} aria-pressed={tab === value} onClick={() => setTab(value)}
              className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-colors ${tab === value
                ? 'bg-white dark:bg-zinc-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200'}`}>
              {label}
            </button>
          ))}
        </div>

        <div className="space-y-3">
          {FIELDS.map(f => (
            <label key={f.key} className="flex items-center justify-between gap-3">
              <span className="text-sm text-slate-700 dark:text-zinc-200">{f.label}</span>
              <input
                type="time"
                value={draft[tab][f.key]}
                onChange={e => setDraft(d => ({ ...d, [tab]: { ...d[tab], [f.key]: e.target.value } }))}
                className="w-28 h-10 px-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-base tabular-nums text-slate-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </label>
          ))}
        </div>

        {error && (
          <p role="alert" className="rounded-lg bg-red-50 dark:bg-red-950/50 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>
        )}
        <p className="text-xs text-slate-500 dark:text-zinc-400">
          En tid som inte har passerat gäller redan i dag. Steg som redan körts i dag körs inte om.
          En leverantör kan ha en egen utskickstid: Settings → Beställningsflöde. Tidszon Europe/Stockholm.
        </p>

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="h-10 px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">
            Avbryt
          </button>
          <button onClick={save} disabled={!!errors.weekday || !!errors.weekend || update.isPending}
            className="h-10 px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors">
            Spara
          </button>
        </div>
      </div>
    </Modal>
  )
}
