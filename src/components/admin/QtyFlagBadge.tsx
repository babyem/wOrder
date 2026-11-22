import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Loader2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { explainQty, fmtQty, worstLevel, type QtyFlag } from '../../lib/qtyAnomaly'
import { useConfirmQty } from '../../hooks/useQtyFlags'
import { useUpdateOrderItem } from '../../hooks/useOrders'
import { QTY_LEVEL } from './qtyFlagUi'
import type { OrderWithDetails } from '../../types'

const DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' })
const BAR_H = 72
const POP_W = 296

type PopPos = { top?: number; bottom?: number; left: number; width: number; maxHeight: number }

// Pekarkoordinater är riktiga viewport-pixlar även inne i den CSS-zoomade tavlan
function popPos(e: React.MouseEvent): PopPos {
  const rect = e.currentTarget.getBoundingClientRect()
  const x = e.clientX || rect.left
  const y = e.clientY || rect.bottom
  const width = Math.min(POP_W, window.innerWidth - 16)
  const left = Math.max(8, Math.min(x - width / 2, window.innerWidth - width - 8))
  const below = window.innerHeight - y - 16
  const above = y - 16
  return below >= 360 || below >= above
    ? { top: y + 8, left, width, maxHeight: below }
    : { bottom: window.innerHeight - y + 8, left, width, maxHeight: above }
}

/** Räknare med värsta nivåns färg — kolumnrubrik och kortrubrik */
export function QtyFlagPill({ flags, className = '' }: { flags: QtyFlag[]; className?: string }) {
  const level = worstLevel(flags)
  if (!level) return null
  const { pill, Icon, title } = QTY_LEVEL[level]
  const label = flags.length === 1 ? `1 rad att kolla: ${title.toLowerCase()}` : `${flags.length} rader att kolla`
  return (
    <span title={label} aria-label={label} className={`inline-flex items-center gap-0.5 h-[18px] px-1.5 rounded-full text-[10px] font-bold tabular-nums shrink-0 ${pill} ${className}`}>
      <Icon size={10} strokeWidth={2.5} />{flags.length}
    </span>
  )
}

interface Props {
  flag: QtyFlag
  /** Orderns rader — behövs för "Stämmer" och "Ändra till" */
  items: OrderWithDetails['items']
}

// Bricka bredvid antalet. Tryck öppnar en ruta med historiken (staplar för de
// senaste ordrarna + dagens), varför den varnar, och Ändra till / Stämmer.
export default function QtyFlagBadge({ flag, items }: Props) {
  const [pos, setPos] = useState<PopPos | null>(null)
  const confirmQty = useConfirmQty()
  const updateItem = useUpdateOrderItem()
  const { check } = flag
  const style = QTY_LEVEL[check.level]

  useEffect(() => {
    if (!pos) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPos(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pos])

  const flagItems = items.filter(i => flag.itemIds.includes(i.id))
  const canFix = check.suggested !== null && flagItems.length === 1
  const busy = confirmQty.isPending || updateItem.isPending

  const confirm = () => {
    confirmQty.mutate(flagItems.map(i => ({ id: i.id, quantity: i.quantity })), {
      onSuccess: () => { setPos(null); toast.success(`${flag.productName}: ${fmtQty(check.qty)} godkänt`) },
      onError: err => toast.error(err instanceof Error ? err.message : 'Kunde inte spara'),
    })
  }

  const fix = () => {
    if (!canFix || check.suggested === null) return
    updateItem.mutate({ id: flagItems[0].id, quantity: check.suggested }, {
      onSuccess: () => { setPos(null); toast.success(`${flag.productName} ändrad till ${fmtQty(check.suggested!)}`) },
    })
  }

  // Staplar: äldst till vänster, dagens antal längst till höger
  const past = [...flag.history].reverse()
  const scale = Math.max(check.qty, check.base.max, 1)
  const h = (v: number) => Math.max(3, Math.round((v / scale) * BAR_H))
  const reasons = explainQty(check, flag.unit, { includeRange: false })

  return (
    <>
      <button
        onClick={e => { e.stopPropagation(); setPos(p => p ? null : popPos(e)) }}
        onDoubleClick={e => e.stopPropagation()}
        title={`${style.title} — brukar ${fmtQty(check.base.usual)}`}
        aria-label={`${style.title}, brukar ${fmtQty(check.base.usual)}. Visa historik`}
        className={`inline-flex items-center gap-0.5 px-1.5 py-px [@media(hover:none)]:px-2 [@media(hover:none)]:py-1 [@media(hover:none)]:-my-1 rounded-md border text-[10px] font-semibold whitespace-nowrap transition-colors ${style.badge}`}
      >
        <style.Icon size={10} strokeWidth={2.5} /> brukar {fmtQty(check.base.usual)}
      </button>
      {pos && createPortal(
        <>
          <div className="fixed inset-0 z-[9998]" onClick={() => setPos(null)} />
          <div
            role="dialog"
            aria-label={`${style.title}: ${flag.productName}`}
            className="fixed z-[9999] bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-xl p-3.5 overflow-y-auto"
            style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate">{flag.productName}</p>
                <p className={`text-xs font-medium ${style.text}`}>
                  {style.title}
                </p>
              </div>
              <span className={`px-2 py-0.5 rounded-lg text-xs font-bold tabular-nums shrink-0 ${style.pill}`}>{fmtQty(check.qty)} {flag.unit}</span>
              <button onClick={() => setPos(null)} aria-label="Stäng" className="p-1 -m-1 rounded-lg text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 shrink-0">
                <X size={14} />
              </button>
            </div>

            {/* Historik */}
            <div className="mt-3">
              <div className="relative flex items-end gap-1" style={{ height: BAR_H }}>
                <div
                  className="absolute left-0 right-0 border-t border-dashed border-slate-400/70 dark:border-zinc-500/70 pointer-events-none"
                  style={{ bottom: h(check.base.usual) }}
                  title={`Vanligt: ${fmtQty(check.base.usual)}`}
                />
                {past.map((p, i) => (
                  <div key={i} className="flex-1 rounded-t-[3px] bg-slate-200 dark:bg-zinc-700" style={{ height: h(p.qty) }} title={`${DATE.format(new Date(p.at))}: ${fmtQty(p.qty)}`} />
                ))}
                <div className="w-px self-stretch bg-slate-200 dark:bg-zinc-700 mx-0.5" />
                <div className={`flex-[1.3] rounded-t-[3px] ${style.bar}`} style={{ height: h(check.qty) }} title={`Nu: ${fmtQty(check.qty)}`} />
              </div>
              <div className="flex gap-1 mt-1 text-[10px] tabular-nums text-slate-400 dark:text-zinc-500">
                {past.map((p, i) => <span key={i} className="flex-1 text-center">{fmtQty(p.qty)}</span>)}
                <span className="w-px mx-0.5" />
                <span className="flex-[1.3] text-center font-bold text-slate-700 dark:text-zinc-200">{fmtQty(check.qty)}</span>
              </div>
              {past.length > 0 && (
                <p className="mt-1 text-[10px] text-slate-400 dark:text-zinc-500">
                  {past.length} senaste ordrar · {DATE.format(new Date(past[0].at))} – {DATE.format(new Date(past[past.length - 1].at))}
                </p>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5 mt-3">
              {[
                ['Vanligt', check.base.usual],
                ['Max hittills', check.base.max],
                ['Väntat', Math.round(check.expected * 10) / 10],
              ].map(([label, v]) => (
                <div key={label} className="rounded-lg bg-slate-50 dark:bg-zinc-800 px-2 py-1.5">
                  <p className="text-[10px] text-slate-400 dark:text-zinc-500">{label}</p>
                  <p className="text-sm font-semibold tabular-nums text-slate-800 dark:text-zinc-100">{fmtQty(v as number)}</p>
                </div>
              ))}
            </div>

            <ul className="mt-2.5 space-y-0.5 text-xs text-slate-500 dark:text-zinc-400">
              {reasons.map(r => <li key={r}>{r}</li>)}
            </ul>

            <div className="flex gap-1.5 mt-3">
              {canFix && (
                <button
                  onClick={fix}
                  disabled={busy}
                  className="flex-1 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                >
                  {updateItem.isPending ? <Loader2 size={13} className="animate-spin mx-auto" /> : `Ändra till ${fmtQty(check.suggested!)}`}
                </button>
              )}
              <button
                onClick={confirm}
                disabled={busy}
                className="flex-1 flex items-center justify-center gap-1 py-2 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs font-semibold hover:bg-slate-200 dark:hover:bg-zinc-700 disabled:opacity-50 transition-colors"
              >
                {confirmQty.isPending ? <Loader2 size={13} className="animate-spin" /> : <><Check size={13} /> Stämmer</>}
              </button>
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  )
}
