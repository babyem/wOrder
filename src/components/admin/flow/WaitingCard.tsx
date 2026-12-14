import { useState } from 'react'
import { EyeOff, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useQueryClient } from '@tanstack/react-query'
import { confirmDialog } from '../../../store/confirmStore'
import { useSubmitNoOrder } from '../../../hooks/useOrders'
import { useDismissGap, VENDOR_GAPS_KEY } from '../../../hooks/useVendorGaps'
import { stockholmClock, type VendorStatus } from '../../../lib/orderFlow'
import RemindModal from './RemindModal'

const WEEKDAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', weekday: 'long' })

interface Props {
  status: VendorStatus
  locationId: string
  locationName: string
  /** Den som beställer i dag enligt schemat */
  orderer: string | null
}

// Streckat kort: en leverantör som borde beställas i dag men saknas.
export default function WaitingCard({ status, locationId, locationName, orderer }: Props) {
  const qc = useQueryClient()
  const noOrder = useSubmitNoOrder()
  const dismiss = useDismissGap()
  const [reminding, setReminding] = useState(false)
  const e = status.expectation
  const late = !!e?.usualTime && stockholmClock(new Date()) > e.usualTime

  const markNoOrder = async () => {
    const ok = await confirmDialog({
      title: `Ingen beställning från ${status.vendor}?`,
      message: `${locationName} beställer inget från ${status.vendor} i dag. Syns som "ingen beställning" på tavlan.`,
      confirmLabel: 'Ingen beställning',
    })
    if (!ok) return
    try {
      await noOrder.mutateAsync({ locationId, employeeId: null, vendor: status.vendor })
      qc.invalidateQueries({ queryKey: VENDOR_GAPS_KEY })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kunde inte spara')
    }
  }

  const hide = () => dismiss.mutate({ locationId, vendor: status.vendor }, {
    onSuccess: () => toast.success(`${status.vendor} dold i dag`),
    onError: err => toast.error(err instanceof Error ? err.message : 'Kunde inte dölja'),
  })

  const busy = noOrder.isPending || dismiss.isPending
  const btn = 'flex-1 h-8 [@media(hover:none)]:h-10 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors'

  return (
    <div className="rounded-2xl border-[1.5px] border-dashed border-orange-300 dark:border-orange-800 bg-orange-50/70 dark:bg-orange-950/20 p-2.5 flex flex-col gap-1.5">
      <div className="flex items-start gap-2">
        <p className="flex-1 min-w-0 text-sm font-semibold text-orange-800 dark:text-orange-300 break-words">Väntar: {status.vendor}</p>
        <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${late ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' : 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300'}`}>
          SAKNAS
        </span>
        <button onClick={hide} disabled={busy} title="Dölj i dag" aria-label={`Dölj ${status.vendor} i dag`}
          className="shrink-0 -m-1 p-1 [@media(hover:none)]:p-2 rounded-lg text-orange-400 hover:text-orange-700 dark:hover:text-orange-200 hover:bg-orange-100 dark:hover:bg-orange-950 disabled:opacity-50 transition-colors">
          <EyeOff size={13} />
        </button>
      </div>
      {e && (
        <p className="text-xs text-slate-600 dark:text-zinc-400">
          {e.source === 'fixed'
            ? `Fast beställningsdag: ${WEEKDAY.format(new Date())}`
            : `Brukar beställas ${WEEKDAY.format(new Date())}ar (${e.hits} av ${e.observed})`}
          {e.usualTime ? `, oftast runt ${e.usualTime}` : ''}
        </p>
      )}
      <div className="flex gap-1.5 pt-0.5">
        <button onClick={() => setReminding(true)} disabled={busy} className={btn}>Påminn nu</button>
        <button onClick={markNoOrder} disabled={busy} className={btn}>
          {noOrder.isPending ? <Loader2 size={12} className="inline animate-spin" /> : 'Ingen beställning'}
        </button>
      </div>
      <RemindModal open={reminding} onClose={() => setReminding(false)} locationId={locationId} locationName={locationName} vendor={status.vendor} recipient={orderer} />
    </div>
  )
}
