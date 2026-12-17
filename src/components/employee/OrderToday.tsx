import { useEffect, useState } from 'react'
import { ArrowDown, Ban, Check, ChevronDown, Plus, Sparkles } from 'lucide-react'
import toast from 'react-hot-toast'
import { useCartStore } from '../../store/cartStore'
import { useStaffText } from '../../store/languageStore'
import { MAYBE, PICKED, shelfQuestions, uniqueLines, type PlanLine, type VendorPlan } from '../../lib/orderPlan'
import { NO_ORDER_BUTTON_VENDOR } from '../../lib/orderFlow'
import type { OrderPlan } from '../../hooks/useOrderHistory'
import Collapse from '../ui/Collapse'
import NoOrderButton from './NoOrderButton'

/**
 * "Att beställa i dag": AI-förslaget överst på personalsidan. Troliga leverantörer är förbockade,
 * tveksamma är knappar under "Kanske". Granska lägger varorna i korgen och flyttar skärmen till
 * första varan i listan under (AllGoods). Därefter följer korgen bockarna, och bockarna korgen:
 * den finns kvar när man varit i Backoffice och kommer tillbaka.
 */
interface Props {
  plan: OrderPlan
  locationId: string
  employeeId: string
  locationName: string
  /** Leverantörer från en påminnelse: bara de är förbockade, och deras varor läggs i korgen direkt */
  reminded: string[]
  /** Unik per påminnelse: korgen fylls bara en gång */
  reminderKey: string
  /** Butiken har sagt till att de inte beställer från Kho i dag */
  noOrderTold: boolean
  /** Varorna förslaget har lagt i korgen. Tom tills man tryckt Granska. */
  review: string[]
  onReview: (ids: string[], jump: boolean) => void
}

type Picks = Record<string, boolean>
type Answers = Record<string, 'left' | 'out'>

// Korgen finns bara i minnet, så det räcker att minnas påminnelsen lika länge
const filledReminders = new Set<string>()

export default function OrderToday({ plan, locationId, employeeId, locationName, reminded, reminderKey, noOrderTold, review, onReview }: Props) {
  const t = useStaffText()
  const { plans, byId } = plan
  const [picks, setPicks] = useState<Picks>({})
  const [answers, setAnswers] = useState<Answers>({})
  const [open, setOpen] = useState<string | null>(null)

  const likely = (p: VendorPlan) => (reminded.length ? reminded.includes(p.vendor) : p.chance >= PICKED)
  const inCart = (p: VendorPlan) => p.usual.every(l => review.includes(l.product_id))
  const pickedIn = (from: Picks, p: VendorPlan) => from[p.vendor] ?? (review.length ? inCart(p) : likely(p))
  const title = (vendor: string) => vendor || t.noVendor

  const ordered = plans.filter(p => p.orderedToday).map(p => p.vendor)
  const today = plans.filter(p =>
    p.usual.length > 0 && !p.orderedToday
    && (p.chance >= MAYBE || reminded.includes(p.vendor) || inCart(p))
    && !(noOrderTold && p.vendor === NO_ORDER_BUTTON_VENDOR))

  const result = (from: Picks, replies: Answers) => {
    const chosen = today.filter(p => pickedIn(from, p))
    const isOut = (l: PlanLine) => (replies[l.product_id] ?? (review.includes(l.product_id) ? 'out' : '')) === 'out'
    const answered = [...Object.keys(replies), ...chosen.flatMap(p => p.check).filter(isOut).map(l => l.product_id)]
    const questions = shelfQuestions(chosen, new Set(answered))
    const out = questions.filter(isOut)
    return { questions, out, lines: uniqueLines([...chosen.flatMap(p => p.usual), ...out]) }
  }
  const { questions, out, lines } = result(picks, answers)
  const replyTo = (l: PlanLine) => (out.includes(l) ? 'out' : answers[l.product_id])

  const rows = today.filter(p => likely(p) || pickedIn(picks, p))
  const maybe = today.filter(p => !rows.includes(p))

  /** Lägger nya varor i korgen och tar bort de som inte längre föreslås. Redan ändrade antal rörs inte. */
  const fillCart = (next: PlanLine[], jump: boolean) => {
    const { items, setItem, removeItem } = useCartStore.getState()
    const ids = next.map(l => l.product_id)
    for (const id of review) if (!ids.includes(id)) removeItem(id)
    for (const l of next) {
      const inCart = items.some(i => i.product_id === l.product_id)
      if (!inCart && !review.includes(l.product_id)) setItem(byId.get(l.product_id)!, l.quantity)
    }
    onReview(ids, jump)
  }
  const pick = (vendor: string, on: boolean) => {
    const next = { ...picks, [vendor]: on }
    setPicks(next)
    if (review.length) fillCart(result(next, answers).lines, false)
  }
  const answer = (id: string, reply: 'left' | 'out') => {
    const next = { ...answers, [id]: reply }
    setAnswers(next)
    if (review.length) fillCart(result(picks, next).lines, false)
  }

  useEffect(() => {
    if (!reminded.length || !lines.length || filledReminders.has(reminderKey)) return
    filledReminders.add(reminderKey)
    fillCart(lines, false)
  })

  // Någon har beställt från leverantören, eller sagt till att det inte blir något i dag, sedan
  // förslaget lade varorna i korgen: ta bort dem, annars beställs de två gånger
  const gone = review.filter(id => !today.some(p => [...p.usual, ...p.check].some(l => l.product_id === id)))
  useEffect(() => {
    if (!gone.length) return
    const { items, removeItem } = useCartStore.getState()
    const removed = items.filter(i => gone.includes(i.product_id))
    gone.forEach(removeItem)
    onReview(review.filter(id => !gone.includes(id)), false)
    if (removed.length) toast(t.goodsRemoved([...new Set(removed.map(i => title(i.product.vendor ?? '')))]), { duration: 6000 })
  })

  // Ny butik utan historik: inget att gissa på
  if (!plans.length) return null

  const shortDate = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(t.locale, { day: 'numeric', month: 'short' }).replace('.', '')

  return (
    <section className="bg-white dark:bg-zinc-900 rounded-2xl border-2 border-indigo-200 dark:border-indigo-800 shadow-sm overflow-hidden">
      <div className="mb-2 px-4 py-3 bg-indigo-50 dark:bg-indigo-950 border-b border-indigo-100 dark:border-indigo-900">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold text-slate-900 dark:text-zinc-100">{t.orderToday}</h2>
          <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white">
            <Sparkles size={12} /> {t.aiSuggestion}
          </span>
        </div>
        <p className="mt-0.5 text-sm text-slate-600 dark:text-zinc-300">{t.aiNote}</p>
      </div>

      {ordered.length > 0 && (
        <p className="px-4 pb-2 flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
          <Check size={15} className="shrink-0" /> {t.isOrdered(ordered.map(title))}
        </p>
      )}
      {noOrderTold && !ordered.includes(NO_ORDER_BUTTON_VENDOR) && (
        <p className="px-4 pb-2 flex items-center gap-1.5 text-sm text-slate-600 dark:text-zinc-300">
          <Ban size={15} className="shrink-0" /> {t.noOrderTold(NO_ORDER_BUTTON_VENDOR)}
        </p>
      )}

      {today.length === 0 ? (
        <p className="px-4 pt-1 pb-4 text-sm text-slate-500 dark:text-zinc-400">
          {ordered.length ? t.nothingMore : t.nothingToday} {t.missingSomething}
        </p>
      ) : (
        <>
          <ul className="px-2">
            {rows.map(p => {
              const on = pickedIn(picks, p)
              const isOpen = open === p.vendor
              return (
                <li key={p.vendor}>
                  <div className="flex items-center">
                    <button
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => pick(p.vendor, !on)}
                      className="flex-1 min-w-0 min-h-[52px] px-2 flex items-center gap-3 text-left"
                    >
                      <span className={`w-6 h-6 rounded-lg shrink-0 flex items-center justify-center transition-colors ${on ? 'bg-indigo-600 text-white' : 'border-2 border-slate-300 dark:border-zinc-600'}`}>
                        {on && <Check size={15} strokeWidth={3} />}
                      </span>
                      <span className={`flex-1 truncate font-medium ${on ? 'text-slate-900 dark:text-zinc-100' : 'text-slate-500 dark:text-zinc-400'}`}>{title(p.vendor)}</span>
                      <span className="shrink-0 text-sm text-slate-500 dark:text-zinc-400">{on ? t.goods(p.usual.length) : t.notToday}</span>
                    </button>
                    <button
                      onClick={() => setOpen(isOpen ? null : p.vendor)}
                      aria-expanded={isOpen}
                      aria-label={t.showGoods(title(p.vendor))}
                      className="w-11 h-11 shrink-0 flex items-center justify-center text-slate-400 dark:text-zinc-500"
                    >
                      <ChevronDown size={16} className={`transition-transform duration-300 ease-smooth ${isOpen ? 'rotate-180' : ''}`} />
                    </button>
                  </div>
                  <Collapse open={isOpen}>
                    <ul className="pl-11 pr-4 pb-3 space-y-1 text-sm text-slate-600 dark:text-zinc-300">
                      {p.usual.map(l => (
                        <li key={l.product_id} className="flex justify-between gap-3">
                          <span className="truncate">{byId.get(l.product_id)!.name}</span>
                          <span className="shrink-0 tabular-nums text-slate-500 dark:text-zinc-400">{l.quantity} {byId.get(l.product_id)!.unit}</span>
                        </li>
                      ))}
                    </ul>
                  </Collapse>
                  <Collapse open={!on && p.vendor === NO_ORDER_BUTTON_VENDOR}>
                    <div className="pl-11 pr-2 pb-2">
                      <NoOrderButton locationId={locationId} employeeId={employeeId} locationName={locationName} />
                    </div>
                  </Collapse>
                </li>
              )
            })}
          </ul>

          {maybe.length > 0 && (
            <div className="px-4 py-1 flex flex-wrap items-center gap-2">
              <span className="text-sm text-slate-500 dark:text-zinc-400">{t.maybe}</span>
              {maybe.map(p => (
                <button
                  key={p.vendor}
                  onClick={() => pick(p.vendor, true)}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-zinc-700 inline-flex items-center gap-1 text-sm font-medium text-slate-700 dark:text-zinc-200"
                >
                  <Plus size={14} className="text-indigo-600 dark:text-indigo-400" /> {title(p.vendor)}
                </button>
              ))}
            </div>
          )}

          <Collapse open={questions.length > 0}>
            <div className="mx-4 pt-2">
              <div className="pt-3 border-t border-slate-100 dark:border-zinc-800">
                <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{t.checkShelf}</p>
                {questions.map(l => {
                  const name = byId.get(l.product_id)!.name
                  return (
                    <div key={l.product_id} className="min-h-[56px] flex items-center gap-3">
                      <p className="flex-1 min-w-0 text-sm text-slate-800 dark:text-zinc-200">
                        <span className="block truncate">{name}</span>
                        <span className="block text-xs text-slate-500 dark:text-zinc-400">{t.lastTime(shortDate(l.lastOrdered))}</span>
                      </p>
                      <div role="radiogroup" aria-label={name} className="shrink-0 flex rounded-xl bg-slate-100 dark:bg-zinc-800 p-0.5">
                        {(['left', 'out'] as const).map(reply => (
                          <button
                            key={reply}
                            role="radio"
                            aria-checked={replyTo(l) === reply}
                            onClick={() => answer(l.product_id, reply)}
                            className={`h-11 min-w-[72px] px-3 rounded-[10px] text-sm font-semibold transition-colors ${
                              replyTo(l) !== reply
                                ? 'text-slate-600 dark:text-zinc-300'
                                : reply === 'out' ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-zinc-600 text-slate-900 dark:text-white shadow-sm'
                            }`}
                          >
                            {reply === 'left' ? t.inStock : t.outOfStock}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </Collapse>

          <Collapse open={lines.length > 0}>
            <div className="px-4 pt-3">
              <button
                onClick={() => fillCart(lines, true)}
                className="w-full min-h-[56px] px-5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold flex items-center justify-between active:scale-[0.98] transition-all"
              >
                <span>{t.review(lines.length)}</span>
                <ArrowDown size={20} />
              </button>
            </div>
          </Collapse>
          <div className="h-4" />
        </>
      )}
    </section>
  )
}
