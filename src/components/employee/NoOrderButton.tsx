import { useState } from 'react'
import { Ban, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useQueryClient } from '@tanstack/react-query'
import Modal from '../ui/Modal'
import BoldText from './BoldText'
import { useSubmitNoOrder } from '../../hooks/useOrders'
import { useStaffText } from '../../store/languageStore'
import { NO_ORDER_BUTTON_VENDOR } from '../../lib/orderFlow'

// Bara Kho har den här knappen — de får en samlad order per dag och vill veta
// när en butik inte beställer alls. Visas bara så länge inget besked finns för i dag.
const VENDOR = NO_ORDER_BUTTON_VENDOR

interface Props {
  locationId: string
  employeeId: string
  locationName: string
}

export default function NoOrderButton({ locationId, employeeId, locationName }: Props) {
  const t = useStaffText()
  const qc = useQueryClient()
  const submit = useSubmitNoOrder()
  const [confirmOpen, setConfirmOpen] = useState(false)

  const handleConfirm = async () => {
    try {
      await submit.mutateAsync({ locationId, employeeId, vendor: VENDOR })
      setConfirmOpen(false)
      toast.success(t.noOrderSent(VENDOR))
    } catch (err) {
      // En kollega hann före: beskedet finns, det syns på sidan när listan hämtats om
      const alreadyTold = (err as { code?: string }).code === '23505'
      if (alreadyTold) {
        setConfirmOpen(false)
        toast.success(t.noOrderTold(VENDOR))
      } else {
        toast.error(t.sendFailed)
      }
      qc.invalidateQueries({ queryKey: ['location-orders', locationId] })
    }
  }

  return (
    <>
      <button
        onClick={() => setConfirmOpen(true)}
        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-sm font-semibold text-slate-700 dark:text-zinc-200 flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
      >
        <Ban size={15} className="shrink-0 text-slate-500 dark:text-zinc-400" /> {t.noOrderButton(VENDOR)}
      </button>

      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title={t.noOrderTitle(VENDOR)} maxWidth="max-w-sm">
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-zinc-300"><BoldText text={t.noOrderAsk(VENDOR, locationName)} /></p>
          <div className="flex gap-2">
            <button
              onClick={() => setConfirmOpen(false)}
              disabled={submit.isPending}
              className="flex-1 py-3 rounded-xl border border-slate-200 dark:border-zinc-800 text-sm font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors"
            >
              {t.cancel}
            </button>
            <button
              onClick={handleConfirm}
              disabled={submit.isPending}
              className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-slate-900 dark:bg-zinc-800 text-white text-sm font-semibold hover:bg-slate-800 dark:hover:bg-zinc-700 disabled:opacity-50 transition-colors"
            >
              {submit.isPending ? <Loader2 size={16} className="animate-spin" /> : <Ban size={16} />}
              {t.noOrderConfirm}
            </button>
          </div>
        </div>
      </Modal>
    </>
  )
}
