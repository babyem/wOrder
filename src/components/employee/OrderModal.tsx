import { useState, useRef, useMemo, useEffect } from 'react'
import { motion } from 'framer-motion'
import { Minus, Plus, Trash2, Send, CheckCircle, AlertTriangle } from 'lucide-react'
import toast from 'react-hot-toast'
import Modal from '../ui/Modal'
import Spinner from '../ui/Spinner'
import Collapse from '../ui/Collapse'
import { useCartStore } from '../../store/cartStore'
import { useSubmitOrder } from '../../hooks/useOrders'
import { useProducts } from '../../hooks/useProducts'
import { useOrderHistoryStats } from '../../hooks/useOrderHistory'
import { checkCart } from '../../lib/suggest'
import { useStaffText } from '../../store/languageStore'
import BoldText from './BoldText'

interface Props {
  open: boolean
  onClose: () => void
  locationId: string
  employeeId: string
}

export default function OrderModal({ open, onClose, locationId, employeeId }: Props) {
  const t = useStaffText()
  const [note, setNote] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const { items, updateQuantity, setItem, clearCart, setSuggestion } = useCartStore()
  const submit = useSubmitOrder()

  // Rimlighetskoll mot butikens historik: konstiga antal och glömda produkter.
  // Visas första gången man trycker Skicka; andra trycket skickar ändå.
  const { stats } = useOrderHistoryStats(locationId)
  const { data: products } = useProducts(true, locationId)
  const [showWarnings, setShowWarnings] = useState(false)
  const warnings = useMemo(
    () => checkCart(items.map(i => ({ product_id: i.product_id, quantity: i.quantity, vendor: i.product.vendor })), stats),
    [items, stats],
  )
  const productById = useMemo(() => new Map((products ?? []).map(p => [p.id, p])), [products])
  const productName = (id: string) => productById.get(id)?.name ?? items.find(i => i.product_id === id)?.product.name ?? '?'
  useEffect(() => { if (!open) setShowWarnings(false) }, [open])
  const [scrubber, setScrubber] = useState<{ x: number; y: number; qty: number } | null>(null)
  const dragState = useRef<{ startY: number; startQty: number; last: number; productId: string } | null>(null)

  const onQtyPointerDown = (e: React.PointerEvent<HTMLSpanElement>, productId: string, qty: number) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const rect = e.currentTarget.getBoundingClientRect()
    dragState.current = { startY: e.clientY, startQty: qty, last: qty, productId }
    const cx = Math.max(36, Math.min(rect.left + rect.width / 2, window.innerWidth - 36))
    setScrubber({ x: cx, y: rect.top + rect.height / 2, qty })
  }
  const onQtyPointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (!dragState.current) return
    const delta = dragState.current.startY - e.clientY
    const next = Math.max(0, dragState.current.startQty + Math.round(delta / 18))
    if (next !== dragState.current.last) {
      dragState.current.last = next
      if (next > 0) updateQuantity(dragState.current.productId, next)
    }
    setScrubber(s => s ? { ...s, qty: next } : null)
  }
  const onQtyPointerUp = () => {
    const last = dragState.current?.last ?? 1
    const pid = dragState.current?.productId
    dragState.current = null
    if (last === 0 && pid) {
      setTimeout(() => { updateQuantity(pid, 0); setScrubber(null) }, 350)
    } else {
      setTimeout(() => setScrubber(null), 300)
    }
  }

  const handleSubmit = async () => {
    if (!items.length) return
    if (warnings.length && !showWarnings) {
      setShowWarnings(true)
      return
    }
    try {
      await submit.mutateAsync({ locationId, employeeId, note, items })
      setSuggestion(null) // skickat: förslaget ska inte längre hålla koll på varorna
      setSubmitted(true)
      setTimeout(() => {
        clearCart()
        setSubmitted(false)
        setNote('')
        setShowWarnings(false)
        onClose()
        toast.success(t.submittedTitle)
      }, 1800)
    } catch (err) {
      const msg = err instanceof Error
        ? err.message
        : (err as Record<string, unknown>)?.message as string ?? JSON.stringify(err)
      toast.error(t.submitFailed(msg))
    }
  }

  const scrubberOffsets = [2, 1, 0, -1, -2]
  const scrubberOverlay = scrubber && (
    <div
      className="fixed z-[300] pointer-events-none"
      style={{ left: scrubber.x, top: scrubber.y, transform: 'translate(-50%, -50%)' }}
    >
      <div className="flex flex-col items-center">
        {scrubberOffsets.map(offset => {
          const n = scrubber.qty + offset
          const isCenter = offset === 0
          return (
            <div
              key={offset}
              className={`text-center leading-tight ${
                isCenter
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold text-xl py-0.5'
                  : Math.abs(offset) === 1
                    ? 'text-slate-400 dark:text-zinc-500 text-sm py-0.5'
                    : 'text-slate-200 dark:text-zinc-700 text-xs py-0.5'
              }`}
            >
              {n >= 0 ? n : ''}
            </div>
          )
        })}
      </div>
    </div>
  )

  if (submitted) {
    return (
      <Modal open={open} onClose={() => {}} title={t.submittedTitle}>
        <div className="flex flex-col items-center py-8 gap-3">
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', damping: 15, stiffness: 300 }}
          >
            <CheckCircle size={56} className="text-emerald-500" />
          </motion.div>
          <p className="text-lg font-semibold text-slate-900 dark:text-zinc-100">{t.submitted}</p>
          <p className="text-slate-400 dark:text-zinc-500 text-sm">{t.submittedNote}</p>
        </div>
      </Modal>
    )
  }

  const byVendor = items.reduce<Record<string, typeof items>>((acc, item) => {
    const v = item.product.vendor || t.noVendor
    acc[v] = [...(acc[v] ?? []), item]
    return acc
  }, {})

  return (
    <>
    {scrubberOverlay}
    <Modal open={open} onClose={onClose} title={t.yourOrder}>
      <div className="space-y-4">
        <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
          {Object.entries(byVendor).map(([vendor, vendorItems]) => (
            <div key={vendor}>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500 mb-1 px-0.5">{vendor}</p>
              <div className="space-y-0.5">
                {vendorItems.map(item => (
                  <div key={item.product_id} className="flex items-center gap-2 py-1 px-2 rounded-lg hover:bg-slate-50 dark:hover:bg-zinc-800">
                    <div className="flex-1 min-w-0">
                      <span className="text-sm text-slate-900 dark:text-zinc-100 truncate block">{item.product.name}</span>
                    </div>
                    <span className="text-xs text-slate-400 dark:text-zinc-500 shrink-0">{item.product.unit}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => updateQuantity(item.product_id, item.quantity - 1)}
                        className="w-6 h-6 rounded-md bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                      >
                        {item.quantity === 1 ? <Trash2 size={11} className="text-red-400" /> : <Minus size={11} className="text-slate-600 dark:text-zinc-300" />}
                      </button>
                      <span
                        className="text-sm font-semibold w-5 text-center text-slate-900 dark:text-zinc-100 cursor-ns-resize select-none touch-none"
                        onPointerDown={e => onQtyPointerDown(e, item.product_id, item.quantity)}
                        onPointerMove={onQtyPointerMove}
                        onPointerUp={onQtyPointerUp}
                        onPointerCancel={onQtyPointerUp}
                        title={t.dragQuantity}
                      >{item.quantity}</span>
                      <button
                        onClick={() => updateQuantity(item.product_id, item.quantity + 1)}
                        className="w-6 h-6 rounded-md bg-indigo-600 flex items-center justify-center hover:bg-indigo-700 transition-colors"
                      >
                        <Plus size={11} className="text-white" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-500 dark:text-zinc-400 mb-1.5">{t.note}</label>
          <textarea
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder={t.notePlaceholder}
            rows={2}
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 text-sm text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
          />
        </div>

        <Collapse open={showWarnings && warnings.length > 0} className="!mt-0">
          <div className="mt-4 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300 text-xs font-semibold">
              <AlertTriangle size={13} /> {t.checkAgain}
            </div>
            <div className="space-y-1.5">
              {warnings.map(w => {
                const p = productById.get(w.product_id)
                const unit = w.unit ?? p?.unit ?? ''
                if (w.kind === 'forgotten') {
                  return (
                    <div key={`f-${w.product_id}`} className="flex items-center gap-2 text-xs">
                      <span className="flex-1 min-w-0 text-amber-900 dark:text-amber-200">
                        <BoldText text={t.forgotten(productName(w.product_id))} /> <span className="text-amber-600 dark:text-amber-400">{t.partOf(w.orders, w.vendorOrders, w.vendor === 'Övrigt' ? t.noVendor : w.vendor)}</span>
                      </span>
                      {p && (
                        <button onClick={() => setItem(p, w.quantity)} className="shrink-0 px-2 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200 font-medium hover:bg-amber-100 dark:hover:bg-amber-900 transition-colors">
                          + {w.quantity} {unit}
                        </button>
                      )}
                    </div>
                  )
                }
                return (
                  <div key={`q-${w.product_id}`} className="flex items-center gap-2 text-xs">
                    <span className="flex-1 min-w-0 text-amber-900 dark:text-amber-200">
                      <BoldText text={t.oddQuantity(productName(w.product_id), `${w.quantity} ${unit}`.trim(), w.usual)} />
                    </span>
                    <button onClick={() => updateQuantity(w.product_id, w.usual)} className="shrink-0 px-2 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200 font-medium hover:bg-amber-100 dark:hover:bg-amber-900 transition-colors">
                      {t.changeTo(w.usual)}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        </Collapse>

        <button
          onClick={handleSubmit}
          disabled={submit.isPending || !items.length}
          className="w-full flex items-center justify-center gap-2 bg-indigo-600 text-white py-3.5 rounded-xl font-semibold hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {submit.isPending ? <Spinner size={18} className="border-white border-t-white/30" /> : <Send size={18} />}
          {submit.isPending ? t.submitting : showWarnings && warnings.length ? t.submitAnyway : t.submit}
        </button>
      </div>
    </Modal>
    </>
  )
}
