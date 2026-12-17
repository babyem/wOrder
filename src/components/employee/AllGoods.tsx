import { useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, Package, Plus, Sparkles } from 'lucide-react'
import { useProducts } from '../../hooks/useProducts'
import { useVendors } from '../../hooks/useMetadata'
import type { OrderPlan } from '../../hooks/useOrderHistory'
import { useCartStore } from '../../store/cartStore'
import { useStaffText } from '../../store/languageStore'
import { MAYBE, NO_VENDOR } from '../../lib/orderPlan'
import { NO_ORDER_BUTTON_VENDOR } from '../../lib/orderFlow'
import type { Product } from '../../types'
import ProductCard from './ProductCard'
import LocationOrders from './LocationOrders'
import NoOrderButton from './NoOrderButton'
import Spinner from '../ui/Spinner'
import EmptyState from '../ui/EmptyState'
import Collapse from '../ui/Collapse'

/** Hit flyttar "Granska" skärmen */
export const REVIEW_ID = 'kontrollera'

const vendorOf = (p: Product) => p.vendor || NO_VENDOR

const CARD = 'bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-sm overflow-hidden divide-y divide-slate-100 dark:divide-zinc-800'

/**
 * Överst varorna från AI-förslaget, att kontrollera. Under dem alla varor med en hopfälld rad per
 * leverantör, och sist de senaste beställningarna.
 */
interface Props {
  plan: OrderPlan
  locationId: string
  employeeId: string
  locationName: string
  noOrderTold: boolean
  /** Varorna förslaget har lagt i korgen */
  review: string[]
}

export default function AllGoods({ plan, locationId, employeeId, locationName, noOrderTold, review }: Props) {
  const t = useStaffText()
  const { data: products, isLoading, error } = useProducts(true, locationId)
  const { data: vendorList } = useVendors()
  const items = useCartStore(s => s.items)
  const setItem = useCartStore(s => s.setItem)
  const [open, setOpen] = useState<string | null>(null)

  const byVendor = useMemo(() => {
    const map = new Map<string, Product[]>()
    for (const p of products ?? []) map.set(vendorOf(p), [...(map.get(vendorOf(p)) ?? []), p])
    return map
  }, [products])
  // Samma ordning som i Settings. Leverantörer som inte finns där kommer efter, "Övrigt" allra sist.
  const vendors = useMemo(() => {
    const order = (vendorList ?? []).map(v => v.name).filter(v => byVendor.has(v))
    const rest = [...byVendor.keys()].filter(v => v !== NO_VENDOR && !order.includes(v))
    return [...order, ...rest, ...(byVendor.has(NO_VENDOR) ? [NO_VENDOR] : [])]
  }, [byVendor, vendorList])

  if (isLoading) return <div className="flex justify-center py-16"><Spinner size={32} /></div>
  if (error) return <div className="text-center py-16 text-red-600 dark:text-red-400 text-sm">{t.loadFailed}</div>
  if (!products?.length) return <EmptyState icon={Package} title={t.noGoods} description={t.noGoodsHint} />

  const inReview = review.map(id => plan.byId.get(id)).filter((p): p is Product => !!p)
  const checking = [...new Set(inReview.map(vendorOf))]
  const title = (vendor: string) => vendor || t.noVendor

  const row = (key: string, label: string, right: ReactNode, body: ReactNode) => (
    <div key={key}>
      <button
        onClick={() => setOpen(open === key ? null : key)}
        aria-expanded={open === key}
        className="w-full min-h-[52px] px-4 flex items-center gap-3 text-left"
      >
        <span className="flex-1 min-w-0 truncate font-medium text-slate-900 dark:text-zinc-100">{label}</span>
        {right}
        <ChevronDown size={16} className={`shrink-0 text-slate-400 dark:text-zinc-500 transition-transform duration-300 ease-smooth ${open === key ? 'rotate-180' : ''}`} />
      </button>
      <Collapse open={open === key}>{body}</Collapse>
    </div>
  )

  return (
    <>
      {checking.length > 0 && (
        <section id={REVIEW_ID} className="scroll-mt-24">
          <h2 className="px-1 pt-2 pb-2 flex items-center gap-1.5 text-sm font-semibold text-indigo-700 dark:text-indigo-300">
            <Sparkles size={14} /> {t.checkSuggestion}
          </h2>
          <div className="space-y-3">
            {checking.map(vendor => {
              const rest = (byVendor.get(vendor) ?? []).filter(p => !review.includes(p.id))
              return (
                <div key={vendor} className={CARD}>
                  <h3 className="px-4 py-2.5 text-sm font-semibold text-slate-900 dark:text-zinc-100 bg-slate-50 dark:bg-zinc-800">{title(vendor)}</h3>
                  {inReview.filter(p => vendorOf(p) === vendor).map(p => <ProductCard key={p.id} product={p} plainImage />)}
                  {rest.length > 0 && row(`more:${vendor}`, t.moreFrom(title(vendor)), null, (
                    <div className="border-t border-slate-100 dark:border-zinc-800">
                      {rest.map(p => <ProductCard key={p.id} product={p} />)}
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        </section>
      )}

      <section>
        <h2 className="px-1 pt-2 pb-2 text-sm font-semibold text-slate-600 dark:text-zinc-300">{checking.length ? t.otherVendors : t.allGoods}</h2>
        <div className={CARD}>
          {vendors.filter(v => !checking.includes(v)).map(vendor => {
            const own = byVendor.get(vendor)!
            const inCart = items.filter(i => own.some(p => p.id === i.product_id)).length
            const vendorPlan = plan.plans.find(p => p.vendor === vendor)
            // Leverantörer som inte är på tur i dag: det vanliga med ett tryck
            const usual = vendorPlan && vendorPlan.chance < MAYBE && vendorPlan.usual.length > 1 ? vendorPlan.usual : []
            const missing = usual.filter(l => !items.some(i => i.product_id === l.product_id))
            const canSkip = vendor === NO_ORDER_BUTTON_VENDOR && !noOrderTold && !vendorPlan?.orderedToday
            return row(vendor, title(vendor), inCart > 0 && (
              <span className="shrink-0 text-sm font-medium text-indigo-600 dark:text-indigo-400">{t.inCart(inCart)}</span>
            ), (
              <div className="border-t border-slate-100 dark:border-zinc-800">
                {(missing.length > 0 || canSkip) && (
                  <div className="px-4 pt-3 pb-1 space-y-2">
                    {missing.length > 0 && (
                      <button
                        onClick={() => missing.forEach(l => setItem(plan.byId.get(l.product_id)!, l.quantity))}
                        className="w-full min-h-[44px] rounded-xl bg-indigo-50 dark:bg-indigo-950 text-sm font-semibold text-indigo-700 dark:text-indigo-300 flex items-center justify-center gap-1.5"
                      >
                        <Plus size={15} /> {t.addUsual(missing.length)}
                      </button>
                    )}
                    {canSkip && <NoOrderButton locationId={locationId} employeeId={employeeId} locationName={locationName} />}
                  </div>
                )}
                {own.map(p => <ProductCard key={p.id} product={p} />)}
              </div>
            ))
          })}
        </div>
      </section>

      <div className={CARD}>
        {row('recent', t.recentOrders, null, <div className="px-3 pb-3"><LocationOrders locationId={locationId} /></div>)}
      </div>
    </>
  )
}
