import { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { AlertTriangle, ChevronDown, ChevronUp, Replace, X } from 'lucide-react'

export interface TingstadReviewItem {
  name: string
  quantity?: number
  /** Artikelnumret som beställs (eller de som provades, för en vara som saknas) */
  artnr: string | null
  status: 'ok' | 'alt' | 'missing'
  /** Tingstads egen text: varför varan saknas, eller en varning om lager */
  note?: string | null
  /** Platsen i listan som skickades till Tingstad; behövs för att ändra antalet */
  index?: number
  /** Antalet Tingstad erbjuder i stället (helkartong) när det beställda avvisades */
  suggestedQuantity?: number | null
  /** Antalet i wOrder-ordern, när det ändrats här i rutan */
  originalQuantity?: number
}

/** Svaret från rutan: beställ, avbryt, eller räkna om med ett annat antal på en vara. */
export type TingstadReviewAnswer = boolean | { index: number; quantity: number }

export interface TingstadReview {
  payment: 'invoice' | 'card'
  addressLabel: string
  addressDetail?: string
  /** Att betala inkl. moms */
  total: number
  items: TingstadReviewItem[]
}

const formatSek = (amount: number) =>
  `${amount.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr`

const PILL: Record<TingstadReviewItem['status'], { label: string; className: string }> = {
  ok: { label: 'Med', className: 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300' },
  alt: { label: 'Reserv', className: 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300' },
  missing: { label: 'Saknas', className: 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300' },
}

// Produkten hos Tingstad: deras sök på artikelnumret (det första, om flera provades).
const productUrl = (artnr: string | null) => {
  const first = artnr?.split('/')[0].trim()
  return first ? `https://www.tingstad.com/se-sv/sokresultat?q=${encodeURIComponent(first)}` : null
}

// Varor som avviker visas alltid; vanliga varor fyller på upp till så här många rader.
const VISIBLE_ROWS = 3

// Sista kontrollen innan en Tingstad-order läggs: adress, summa inkl. moms och varorna.
export default function TingstadReviewDialog({ review, onAnswer }: {
  review: TingstadReview | null
  onAnswer: (answer: TingstadReviewAnswer) => void
}) {
  const [showAll, setShowAll] = useState(false)
  useEffect(() => { setShowAll(false) }, [review])

  useEffect(() => {
    if (!review) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onAnswer(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [review, onAnswer])

  const items = review?.items ?? []
  const flagged = (i: TingstadReviewItem) => i.status !== 'ok' || !!i.note
  // Saknas först, sedan reserv, sedan varningar, sist det som bara är med.
  const rank = (i: TingstadReviewItem) => (i.status === 'missing' ? 0 : i.status === 'alt' ? 1 : i.note ? 2 : 3)
  const sorted = [...items].sort((a, b) => rank(a) - rank(b))
  const alwaysShown = Math.max(sorted.filter(flagged).length, VISIBLE_ROWS)
  const shown = showAll ? sorted : sorted.slice(0, alwaysShown)
  const hidden = sorted.length - shown.length

  const ordered = items.filter(i => i.status !== 'missing').length
  const missing = items.length - ordered
  const swapped = items.filter(i => i.status === 'alt').length
  const warned = items.filter(i => i.status !== 'missing' && i.note).length
  const byCard = review?.payment === 'card'
  const verb = byCard ? 'Betala' : 'Beställ'

  return (
    <AnimatePresence>
      {review && (
        <div className="fixed inset-0 z-[10000] flex items-end sm:items-center justify-center p-4">
          <motion.div
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={() => onAnswer(false)}
          />
          <motion.div
            role="alertdialog" aria-modal="true" aria-labelledby="tingstad-review-title"
            className="relative w-full max-w-sm max-h-[calc(100dvh-2rem)] flex flex-col bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl border border-slate-100 dark:border-zinc-800 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-5"
            initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 24, scale: 0.97 }}
            transition={{ opacity: { duration: 0.15 }, default: { type: 'spring', damping: 26, stiffness: 320 } }}
          >
            <h2 id="tingstad-review-title" className="text-base font-semibold text-slate-900 dark:text-zinc-100">
              {byCard ? 'Beställ hos Tingstad med kort' : 'Beställ hos Tingstad på faktura'}
            </h2>

            <div className="mt-3 py-2.5 border-y border-slate-200 dark:border-zinc-700">
              <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{review.addressLabel}</div>
              {review.addressDetail && <div className="text-sm text-slate-500 dark:text-zinc-400">{review.addressDetail}</div>}
            </div>

            <div className="mt-3">
              <div className="text-xs text-slate-500 dark:text-zinc-400">Att betala inkl. moms</div>
              <div className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-zinc-100">{formatSek(review.total)}</div>
            </div>

            {missing > 0 && (
              <div className="mt-3 flex items-start gap-1.5 rounded-lg px-2.5 py-2 text-xs bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300">
                <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                <span>{missing} {missing === 1 ? 'vara' : 'varor'} kommer inte med. Summan gäller de {ordered} som går att beställa.</span>
              </div>
            )}
            {swapped > 0 && (
              <div className="mt-3 flex items-start gap-1.5 rounded-lg px-2.5 py-2 text-xs bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-300">
                <Replace size={13} className="shrink-0 mt-0.5" />
                <span>{swapped} {swapped === 1 ? 'vara byttes' : 'varor byttes'} till reservartikeln. Kolla att {swapped === 1 ? 'den' : 'de'} duger.</span>
              </div>
            )}
            {warned > 0 && (
              <div className="mt-3 flex items-start gap-1.5 rounded-lg px-2.5 py-2 text-xs bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-300">
                <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                <span>Tingstad varnar för {warned} {warned === 1 ? 'vara' : 'varor'}. Läs texten på raden.</span>
              </div>
            )}

            <div className="mt-3 min-h-0 overflow-y-auto">
              <div className="text-xs text-slate-500 dark:text-zinc-400 pb-1">{ordered} av {items.length} varor</div>
              {shown.map((item, i) => (
                <div key={`${item.name}-${i}`} className="flex items-start justify-between gap-2 py-1.5 border-t border-slate-100 dark:border-zinc-800 text-sm">
                  <div className="min-w-0">
                    <div className="text-slate-800 dark:text-zinc-100">
                      {item.quantity != null && <span className="text-slate-400 dark:text-zinc-500 tabular-nums">{item.quantity} × </span>}
                      {productUrl(item.artnr) ? (
                        <a href={productUrl(item.artnr)!} target="_blank" rel="noreferrer"
                          className="underline decoration-slate-300 dark:decoration-zinc-600 underline-offset-2 hover:decoration-slate-500">
                          {item.name}
                        </a>
                      ) : item.name}
                    </div>
                    {item.status === 'alt' && <div className="text-xs text-slate-500 dark:text-zinc-400">Reservartikel {item.artnr}</div>}
                    {item.status === 'missing' && (
                      <div className="text-xs text-slate-500 dark:text-zinc-400">
                        {item.artnr ? `Art. ${item.artnr}: ` : ''}{item.note || 'gick inte att beställa'}
                      </div>
                    )}
                    {item.status !== 'missing' && item.note && <div className="text-xs text-amber-700 dark:text-amber-300">{item.note}</div>}
                    {item.originalQuantity != null && item.originalQuantity !== item.quantity && (
                      <div className="text-xs text-slate-500 dark:text-zinc-400">Ändrat från {item.originalQuantity} st</div>
                    )}
                    {item.status === 'missing' && item.suggestedQuantity != null && item.index != null && (
                      <button
                        onClick={() => onAnswer({ index: item.index!, quantity: item.suggestedQuantity! })}
                        className="mt-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900 transition-colors"
                      >
                        Beställ {item.suggestedQuantity} st i stället
                      </button>
                    )}
                  </div>
                  <span className={`shrink-0 px-1.5 py-0.5 rounded-md text-xs font-semibold ${PILL[item.status].className}`}>{PILL[item.status].label}</span>
                </div>
              ))}
              {(hidden > 0 || showAll) && sorted.length > alwaysShown && (
                <button
                  onClick={() => setShowAll(v => !v)}
                  className="flex w-full items-center justify-between py-2.5 border-t border-slate-100 dark:border-zinc-800 text-sm text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200"
                >
                  <span>{showAll ? 'Visa färre' : `+ ${hidden} ${hidden === 1 ? 'vara' : 'varor'} till`}</span>
                  {showAll ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
              )}
            </div>

            <div className="flex gap-2 mt-4 shrink-0">
              <button
                onClick={() => onAnswer(false)}
                aria-label="Avbryt"
                className="w-12 shrink-0 flex items-center justify-center py-3 rounded-xl text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
              >
                <X size={18} />
              </button>
              <button
                onClick={() => onAnswer(true)}
                disabled={ordered === 0}
                className="flex-1 py-3 rounded-xl text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:hover:bg-indigo-600 transition-colors"
              >
                {missing > 0 ? `${verb} ${ordered} av ${items.length}` : verb}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
