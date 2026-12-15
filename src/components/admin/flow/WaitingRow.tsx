import { useState } from 'react'
import { ChevronDown, CircleDashed, AlertCircle, EyeOff, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { AnimatePresence } from 'framer-motion'
import { useQueryClient } from '@tanstack/react-query'
import { confirmDialog } from '../../../store/confirmStore'
import { useSubmitNoOrder } from '../../../hooks/useOrders'
import { useDismissGap, VENDOR_GAPS_KEY } from '../../../hooks/useVendorGaps'
import { waitingText, type VendorStatus } from '../../../lib/orderFlow'
import RemindModal from './RemindModal'
import Collapse, { CollapseItem } from '../../ui/Collapse'

const WEEKDAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', weekday: 'long' })

interface ItemProps {
  status: VendorStatus
  locationId: string
  locationName: string
  /** Den som beställer i dag enligt schemat */
  orderer: string | null
  /** Leverantörens utskickstid, null när automatiken är av */
  sendTime: string | null
}

// En leverantör som borde beställas i dag: varför vi väntar, Påminn och Ingen beställning.
function WaitingItem({ status, locationId, locationName, orderer, sendTime }: ItemProps) {
  const qc = useQueryClient()
  const noOrder = useSubmitNoOrder()
  const dismiss = useDismissGap()
  const [reminding, setReminding] = useState(false)
  const e = status.expectation

  const markNoOrder = async () => {
    const ok = await confirmDialog({
      title: `Ingen beställning från ${status.vendor}?`,
      message: `${locationName} beställer inget från ${status.vendor} i dag.`,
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
  const btn = 'flex-1 h-8 [@media(hover:none)]:h-11 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors'

  return (
    <div className="px-3 py-2.5 flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <p className={`flex-1 min-w-0 text-sm font-semibold break-words ${status.late ? 'text-orange-800 dark:text-orange-300' : 'text-slate-800 dark:text-zinc-100'}`}>{status.vendor}</p>
        <button onClick={hide} disabled={busy} title="Dölj i dag" aria-label={`Dölj ${status.vendor} i dag`}
          className="shrink-0 -m-1 p-1.5 [@media(hover:none)]:p-3 [@media(hover:none)]:-m-2 rounded-lg text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors">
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
      {sendTime && e?.usualTime && sendTime < e.usualTime && (
        <p className="text-xs text-orange-700 dark:text-orange-300">Utskicket går {sendTime}, före den vanliga tiden. Kommer ordern senare skickas den för sig, 10 minuter efter att den lagts.</p>
      )}
      <div className="flex gap-1.5 pt-0.5">
        <button onClick={() => setReminding(true)} disabled={busy} className={btn}>Påminn</button>
        <button onClick={markNoOrder} disabled={busy} className={btn}>
          {noOrder.isPending ? <Loader2 size={12} className="inline animate-spin" /> : 'Ingen beställning'}
        </button>
      </div>
      <RemindModal open={reminding} onClose={() => setReminding(false)} locationId={locationId} locationName={locationName} vendor={status.vendor} recipient={orderer} />
    </div>
  )
}

interface Props {
  waiting: VendorStatus[]
  locationId: string
  locationName: string
  ordererFor: (vendor: string) => string | null
  sendTimeFor: (vendor: string) => string | null
}

// En rad per butik för allt som väntas i dag. Grå tills en leverantör är sen, då helt orange. Tryck
// för att se varför och för att påminna.
export default function WaitingRow({ waiting, locationId, locationName, ordererFor, sendTimeFor }: Props) {
  const [open, setOpen] = useState(false)
  if (waiting.length === 0) return null
  const { late, coming } = waitingText(waiting)
  // De sena först: det är dem man öppnar raden för
  const items = [...waiting].sort((a, b) => Number(b.late) - Number(a.late))
  return (
    <div className={`rounded-xl border overflow-hidden ${late
      ? 'border-orange-300 dark:border-orange-800 bg-orange-300 dark:bg-orange-800'
      : 'border-dashed border-slate-300 dark:border-zinc-700'}`}>
      <button
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className={`w-full min-h-9 [@media(hover:none)]:min-h-11 px-3 py-2 flex items-start gap-1.5 text-left text-xs leading-snug transition-colors ${late
          ? 'hover:bg-orange-400/50 dark:hover:bg-orange-700/60'
          : 'hover:bg-white/60 dark:hover:bg-zinc-900'}`}
      >
        <span className="flex-1 min-w-0 space-y-1">
          {late && (
            <span className="flex items-start gap-1.5 font-semibold text-orange-950 dark:text-orange-50">
              <AlertCircle size={13} className="shrink-0 mt-px" aria-hidden /><span className="min-w-0">{late}</span>
            </span>
          )}
          {coming && (
            <span className={`flex items-start gap-1.5 ${late ? 'text-orange-950 dark:text-orange-100' : 'text-slate-600 dark:text-zinc-400'}`}>
              <CircleDashed size={13} className="shrink-0 mt-px" aria-hidden /><span className="min-w-0">{coming}</span>
            </span>
          )}
        </span>
        <ChevronDown size={14} className={`shrink-0 mt-px ${late ? 'text-orange-950 dark:text-orange-100' : 'text-slate-400 dark:text-zinc-500'} transition-transform duration-300 ease-smooth ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      <Collapse open={open}>
        <div className="border-t border-slate-200 dark:border-zinc-800 divide-y divide-slate-200 dark:divide-zinc-800 bg-white dark:bg-zinc-900">
          {/* En leverantör som kvitteras eller döljs fälls ihop, så resten inte hoppar */}
          <AnimatePresence initial={false}>
            {items.map(w => (
              <CollapseItem key={w.vendor}>
                <WaitingItem status={w} locationId={locationId} locationName={locationName} orderer={ordererFor(w.vendor)} sendTime={sendTimeFor(w.vendor)} />
              </CollapseItem>
            ))}
          </AnimatePresence>
        </div>
      </Collapse>
    </div>
  )
}
