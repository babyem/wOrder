import { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import toast from 'react-hot-toast'
import Spinner from '../../ui/Spinner'
import DeviationModal from './DeviationModal'
import { useLocations } from '../../../hooks/useLocations'
import { useDeleteLocationDeviation, useLocationDeviations, useSaveLocationDeviation } from '../../../hooks/useOrderFlow'
import { openDayBefore, stockholmDay, type LocationDeviation } from '../../../lib/orderFlow'
import { shortDay } from '../../../lib/flowExample'
import { dayMonth, deviationTag, holidayText, periodText, storesText } from '../../../lib/deviations'

// Settings → Beställningsflöde → Avvikande dagar. Dagar då valda verksamheter har stängt eller
// beställer senast en annan tid (location_deviations, migration 060). Avvikelser för en enda
// leverantör läggs in på butiken (OrderFlowLocations).

const errMsg = (err: unknown) => (err instanceof Error ? err.message : 'Kunde inte spara')

export const deviationTagCls = (kind: LocationDeviation['kind']) =>
  `shrink-0 px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${kind === 'closed'
    ? 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300'
    : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'}`

export default function OrderFlowDeviations() {
  const { data: locations } = useLocations()
  const { data, isError } = useLocationDeviations()
  const save = useSaveLocationDeviation()
  const remove = useDeleteLocationDeviation()
  /** null = stängd modal, 'new' = ny */
  const [editing, setEditing] = useState<LocationDeviation | 'new' | null>(null)
  const today = stockholmDay(new Date())
  const list = useMemo(() => (data ?? []).filter(d => d.to_day >= today), [data, today])

  if (isError) return <p className="px-4 py-6 text-center text-sm text-slate-600 dark:text-zinc-300">Kunde inte läsa avvikande dagar. Ladda om sidan.</p>
  if (!data || !locations) return <div className="flex justify-center py-6"><Spinner size={20} /></div>

  const onSave = (d: LocationDeviation) => save.mutate(d, {
    onSuccess: () => { setEditing(null); toast.success('Sparat') },
    onError: err => toast.error(errMsg(err)),
  })
  const onRemove = (d: LocationDeviation) => remove.mutate(d.id as string, {
    onSuccess: () => {
      setEditing(null)
      toast(t => (
        <span className="flex items-center gap-3">
          Borttagen
          <button className="min-h-10 px-2 font-semibold text-indigo-600 dark:text-indigo-400"
            onClick={() => { toast.dismiss(t.id); save.mutate(d, { onError: err => toast.error(errMsg(err)) }) }}>
            Ångra
          </button>
        </span>
      ), { duration: 6000 })
    },
    onError: err => toast.error(errMsg(err)),
  })

  /** "beställs ons 23/12" när alla butiker har samma dag */
  const movedText = (d: LocationDeviation) => {
    if (!d.order_before) return null
    const targets = new Set(d.location_ids.map(id => openDayBefore(data, id, d.from_day)))
    return targets.size === 1 ? `beställs ${shortDay([...targets][0])}` : 'beställs dagen före'
  }

  return (
    <>
      <div className="divide-y divide-slate-200 dark:divide-zinc-800">
        {list.map(d => (
          <button key={d.id} onClick={() => setEditing(d)}
            className="w-full flex items-center gap-3 px-4 sm:px-5 py-3 min-h-[68px] text-left hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors">
            <span className="shrink-0 w-[62px] py-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 text-center tabular-nums">
              <span className="block text-[15px] leading-tight font-semibold text-slate-900 dark:text-zinc-100">{dayMonth(d.from_day)}</span>
              <span className="block text-[11px] text-slate-600 dark:text-zinc-300">
                {d.from_day === d.to_day ? shortDay(d.from_day).split(' ')[0] : `till ${dayMonth(d.to_day)}`}
              </span>
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-semibold text-slate-900 dark:text-zinc-100">{storesText(d.location_ids, locations)}</span>
              <span className="block text-sm text-slate-600 dark:text-zinc-300">
                {[holidayText(d) ?? periodText(d), movedText(d)].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className={deviationTagCls(d.kind)}>{deviationTag(d)}</span>
          </button>
        ))}
        {list.length === 0 && <p className="px-4 sm:px-5 py-4 text-sm text-slate-600 dark:text-zinc-300">Inga avvikande dagar inlagda.</p>}
        <div className="px-4 sm:px-5 py-3">
          <button onClick={() => setEditing('new')}
            className="w-full h-11 inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition-colors">
            <Plus size={16} /> Lägg till avvikande dag
          </button>
        </div>
      </div>
      <DeviationModal
        editing={editing}
        onClose={() => setEditing(null)}
        locations={locations}
        all={data}
        today={today}
        busy={save.isPending || remove.isPending}
        onSave={onSave}
        onRemove={onRemove}
      />
    </>
  )
}
