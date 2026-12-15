import { useMemo, useState } from 'react'
import { Download, RefreshCw, ChevronDown } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import Spinner from '../../components/ui/Spinner'
import Collapse from '../../components/ui/Collapse'
import SmoothSwap from '../../components/ui/SmoothSwap'
import { useQoplaOverview, type QoplaShopOverview } from '../../plugins/qopla/useQoplaOverview'
import { useQoplaZSum } from '../../plugins/qopla/useQoplaZSum'
import { useQoplaHourly } from '../../plugins/qopla/useQoplaHourly'
import toast from 'react-hot-toast'
import { authedFetch } from '../../lib/authedFetch'
import { usePosDailySales, useRunDinkassa, useRunAncon, useRunAnconLive, type PosDailySale } from '../../hooks/useFortnox'

const dymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

type PeriodKey = 'today' | 'yesterday' | 'week' | 'month' | 'lastMonth'

interface PeriodDef {
  key: PeriodKey
  label: string
  start: Date
  end: Date
}

function startOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}
function endOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(23, 59, 59, 0)
  return x
}

function buildPeriods(): PeriodDef[] {
  const now = new Date()
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1)
  const weekStart = new Date(now)
  weekStart.setDate(now.getDate() - ((weekStart.getDay() + 6) % 7))
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0)

  return [
    { key: 'today', label: 'Idag', start: startOfDay(now), end: endOfDay(now) },
    { key: 'yesterday', label: 'Igår', start: startOfDay(yesterday), end: endOfDay(yesterday) },
    { key: 'week', label: 'Denna vecka', start: startOfDay(weekStart), end: endOfDay(now) },
    { key: 'month', label: 'Denna månad', start: startOfDay(monthStart), end: endOfDay(monthEnd) },
    { key: 'lastMonth', label: 'Föregående månad', start: startOfDay(lastMonthStart), end: endOfDay(lastMonthEnd) },
  ]
}

function formatKrCompact(n: number) {
  return Math.round(n).toLocaleString('sv-SE')
}

function formatDateShort(d: Date) {
  return d.toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' })
}

function ymd(d: Date) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
}

function safeName(s: string) {
  return s.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_-]/g, '')
}

const ZERO_SHOP = (id: string, name: string): QoplaShopOverview => ({
  shopId: id, shopName: name, totalSales: 0, totalOrders: 0, byChannel: {},
})

export default function ReportsPage() {
  const periods = useMemo(buildPeriods, [])
  const queryClient = useQueryClient()
  const [expanded, setExpanded] = useState<Set<string>>(new Set()) // keys = `${periodKey}::${shopId}`
  const { data: posSales = [] } = usePosDailySales()

  // Canonical shop order from "month" data (sales DESC)
  const monthPeriod = periods.find(p => p.key === 'month')!
  const monthQuery = useQoplaOverview({
    startISO: monthPeriod.start.toISOString(),
    endISO: monthPeriod.end.toISOString(),
  })
  const canonicalOrder: { shopId: string; shopName: string }[] | null = useMemo(() => {
    if (!monthQuery.data) return null
    return [...monthQuery.data]
      .sort((a, b) => b.totalSales - a.totalSales)
      .map(s => ({ shopId: s.shopId, shopName: s.shopName }))
  }, [monthQuery.data])

  const handleSync = () => {
    periods.forEach(p => {
      queryClient.refetchQueries({ queryKey: ['qopla-overview', p.start.toISOString(), p.end.toISOString()] })
    })
    queryClient.refetchQueries({ queryKey: ['pos-daily-sales'] })
    queryClient.refetchQueries({ queryKey: ['qopla-zsum'] })
  }

  const toggleExpand = (periodKey: PeriodKey, shopId: string) => {
    const k = `${periodKey}::${shopId}`
    setExpanded(prev => {
      const next = new Set(prev)
      next.has(k) ? next.delete(k) : next.add(k)
      return next
    })
  }

  return (
    <div className="flex flex-col gap-4 h-full pb-20">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-zinc-100">Rapporter</h1>
          <p className="text-sm text-slate-500 dark:text-zinc-400">Alla perioder · alla restauranger</p>
        </div>
        <button
          onClick={handleSync}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 hover:border-indigo-300 dark:hover:border-indigo-800 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
          title="Hämta senaste siffrorna"
        >
          <RefreshCw size={13} />
          Synka
        </button>
      </div>

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {periods.map(p => (
          <PeriodColumn
            key={p.key}
            period={p}
            canonicalOrder={canonicalOrder}
            expandedKeys={expanded}
            onToggleExpand={toggleExpand}
            posRows={posSales}
            useZsum={p.key === 'lastMonth'}
          />
        ))}
      </div>
    </div>
  )
}

interface PeriodColumnProps {
  period: PeriodDef
  canonicalOrder: { shopId: string; shopName: string }[] | null
  expandedKeys: Set<string>
  onToggleExpand: (periodKey: PeriodKey, shopId: string) => void
  posRows: PosDailySale[]
  useZsum?: boolean
}

function PeriodColumn({ period, canonicalOrder, expandedKeys, onToggleExpand, posRows, useZsum }: PeriodColumnProps) {
  const startISO = period.start.toISOString()
  const endISO = period.end.toISOString()
  const overviewQuery = useQoplaOverview({ startISO, endISO })
  const zsumQuery     = useQoplaZSum({ startISO, endISO })
  const { data, isLoading, isError, isFetching } = useZsum ? zsumQuery : overviewQuery
  const runDinkassa = useRunDinkassa()
  const runAncon = useRunAncon()
  const runAnconLive = useRunAnconLive()
  const a = dymd(period.start), b = dymd(period.end)

  // Synced (non-live) shops with their period sales/orders.
  const syncedShops = useMemo(() => {
    const map = new Map<string, { id: string; name: string; source: string; sales: number; orders: number; synced: boolean }>()
    for (const r of posRows) {
      let e = map.get(r.qopla_shop_id)
      if (!e) { e = { id: r.qopla_shop_id, name: r.shop_name || r.qopla_shop_id, source: r.source, sales: 0, orders: 0, synced: false }; map.set(r.qopla_shop_id, e) }
      if (r.business_date >= a && r.business_date <= b) { e.sales += Number(r.sales); e.orders += Number(r.orders) || 0; e.synced = true }
    }
    return [...map.values()]
  }, [posRows, a, b])

  const chaoTotal = useMemo(
    () => syncedShops.reduce((acc, s) => ({ sales: acc.sales + s.sales, orders: acc.orders + s.orders }), { sales: 0, orders: 0 }),
    [syncedShops],
  )

  const [syncingId, setSyncingId] = useState<string | null>(null)

  // ancon TODAY = server-side intraday fetch (~1-2s). Past ancon ranges = server-side
  // Z-report sync. dinkassa = Playwright Action (~1-2 min).
  const syncShop = (shop: { id: string; name: string; source: string }) => {
    setSyncingId(shop.id)
    const done = () => setSyncingId(null)
    const onError = (e: unknown) => { toast.error((e as Error).message); done() }
    const args = { from: a, to: b }
    if (shop.source === 'ancon' && period.key === 'today') {
      runAnconLive.mutate(undefined, { onSuccess: (r) => { toast.success(`${shop.name}: ${Number(r.sales).toLocaleString('sv-SE')} kr`); done() }, onError })
    } else if (shop.source === 'ancon') {
      runAncon.mutate(args, { onSuccess: () => { toast.success(`${shop.name} synkad`); done() }, onError })
    } else {
      runDinkassa.mutate(args, { onSuccess: () => { toast.success(`Synkar ${shop.name} — klart om ~1–2 min`); done() }, onError })
    }
  }

  const totals = useMemo(() => {
    if (!data) return { sales: 0, orders: 0 }
    return data.reduce(
      (acc, s) => ({ sales: acc.sales + s.totalSales, orders: acc.orders + s.totalOrders }),
      { sales: 0, orders: 0 }
    )
  }, [data])

  // Render in canonical order. Fallback: own data sorted by sales.
  const ordered = useMemo(() => {
    if (!data) return []
    if (canonicalOrder) {
      const byId = new Map(data.map(s => [s.shopId, s]))
      const result = canonicalOrder.map(c => byId.get(c.shopId) ?? ZERO_SHOP(c.shopId, c.shopName))
      // Append any shops in data not in canonical
      for (const s of data) {
        if (!canonicalOrder.find(c => c.shopId === s.shopId)) result.push(s)
      }
      return result
    }
    return [...data].sort((a, b) => b.totalSales - a.totalSales)
  }, [data, canonicalOrder])

  const isDayPeriod = period.key === 'today' || period.key === 'yesterday'

  return (
    <div className="flex flex-col gap-2 min-w-0">
      <div className="px-2 flex items-baseline justify-between">
        <div className="flex items-center gap-1.5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">{period.label}</h2>
          {isFetching && !isLoading && <span className="text-[10px] text-indigo-500 dark:text-indigo-400">…</span>}
        </div>
        <span className="text-[10px] text-slate-400 dark:text-zinc-500">
          {formatDateShort(period.start)}–{formatDateShort(period.end)}
        </span>
      </div>

      <div className="relative z-10 bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-sm p-2">
        {isLoading && (
          <div className="flex justify-center py-4">
            <Spinner size={18} />
          </div>
        )}
        {isError && <p className="text-xs text-red-400 px-2 py-2">Kunde inte hämta</p>}

        {data && (
          <div className="flex flex-col gap-0.5">
            {ordered.length === 0 ? (
              <p className="text-xs text-slate-400 dark:text-zinc-500 py-2 px-2">Ingen data</p>
            ) : (
              ordered.map(s => (
                <ShopRowWithExpand
                  key={s.shopId}
                  shop={s}
                  period={period}
                  isExpanded={expandedKeys.has(`${period.key}::${s.shopId}`)}
                  canExpand={isDayPeriod}
                  onToggle={() => onToggleExpand(period.key, s.shopId)}
                />
              ))
            )}
            {syncedShops.map(sh => (
              <div key={sh.id} className="flex items-center gap-1.5 py-1 px-1.5 whitespace-nowrap">
                <span className="flex-1 truncate text-xs text-slate-700 dark:text-zinc-200 flex items-center gap-1">
                  {sh.name} <span className="text-[9px] text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950 px-1 rounded">synk</span>
                </span>
                <span className="tabular-nums text-xs font-semibold text-slate-800 dark:text-zinc-200 shrink-0">
                  {sh.synced ? formatKrCompact(sh.sales) : '—'}
                </span>
                <span className="tabular-nums text-[10px] text-slate-500 dark:text-zinc-400 shrink-0 w-8 text-right">{sh.orders || ''}</span>
                <button
                  onClick={() => syncShop(sh)}
                  disabled={syncingId === sh.id}
                  title={`Synka ${sh.name} för perioden`}
                  className="shrink-0 inline-flex items-center justify-center w-5 h-5 rounded text-indigo-500 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950 disabled:opacity-50 transition-colors"
                >
                  <RefreshCw size={11} className={syncingId === sh.id ? 'animate-spin' : ''} />
                </button>
              </div>
            ))}
            <div className="flex items-center gap-1.5 mt-1 pt-1.5 border-t border-slate-100 dark:border-zinc-800 px-1.5 whitespace-nowrap">
              <span className="flex-1 text-[11px] font-semibold text-slate-600 dark:text-zinc-300">Totalt</span>
              <span className="tabular-nums text-xs font-bold text-indigo-600 dark:text-indigo-400 shrink-0">
                {formatKrCompact(totals.sales + chaoTotal.sales)} kr
              </span>
              <span className="tabular-nums text-[10px] text-slate-500 dark:text-zinc-400 shrink-0 w-8 text-right">
                {totals.orders + chaoTotal.orders}
              </span>
              <span className="shrink-0 w-5" />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

interface ShopRowProps {
  shop: QoplaShopOverview
  period: PeriodDef
  isExpanded: boolean
  canExpand: boolean
  onToggle: () => void
}

function ShopRowWithExpand({ shop, period, isExpanded, canExpand, onToggle }: ShopRowProps) {
  const handleSie = async (e: React.MouseEvent) => {
    e.stopPropagation()
    const fileName = `${safeName(shop.shopName)}_SIE${ymd(period.start)}-${ymd(period.end)}.se`
    const params = new URLSearchParams({
      action: 'sie',
      shopId: shop.shopId,
      start: period.start.toISOString(),
      end: period.end.toISOString(),
      name: fileName,
    })
    // Endpointen kräver bearer-token, så filen hämtas och sparas som blob
    // istället för att länkas direkt (en <a href> kan inte skicka headers).
    try {
      const res = await authedFetch(`/api/qopla?${params.toString()}`)
      if (!res.ok) {
        const json = await res.json().catch(() => null)
        throw new Error(json?.error ?? `SIE-hämtning misslyckades (${res.status})`)
      }
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  return (
    <div className="flex flex-col">
      <div
        className={`flex items-center gap-1.5 py-1 px-1.5 rounded-lg whitespace-nowrap ${
          canExpand ? 'hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer' : ''
        } ${isExpanded ? 'bg-slate-50 dark:bg-zinc-800' : ''}`}
        onClick={canExpand ? onToggle : undefined}
      >
        {canExpand && (
          <ChevronDown
            size={11}
            className={`shrink-0 text-slate-400 dark:text-zinc-500 transition-transform duration-300 ease-smooth ${isExpanded ? '' : '-rotate-90'}`}
          />
        )}
        <span className={`flex-1 truncate text-xs text-slate-700 dark:text-zinc-200 ${canExpand ? 'select-none' : ''}`}>
          {shop.shopName}
        </span>
        <span className="tabular-nums text-xs font-semibold text-slate-800 dark:text-zinc-200 shrink-0">
          {formatKrCompact(shop.totalSales)}
        </span>
        <span className="tabular-nums text-[10px] text-slate-500 dark:text-zinc-400 shrink-0 w-8 text-right">
          {shop.totalOrders}
        </span>
        <button
          onClick={handleSie}
          title={`Ladda ned SIE för ${period.label}`}
          className="shrink-0 inline-flex items-center justify-center w-5 h-5 rounded text-indigo-500 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950 transition-colors"
        >
          <Download size={11} />
        </button>
      </div>

      <Collapse open={isExpanded && canExpand}>
        <HourlyDetails shopId={shop.shopId} period={period} />
      </Collapse>
    </div>
  )
}

function HourlyDetails({ shopId, period }: { shopId: string; period: PeriodDef }) {
  const hourly = useQoplaHourly({
    shopId,
    startISO: period.start.toISOString(),
    endISO: period.end.toISOString(),
  })
  return <SmoothSwap id={hourly.status}><HourlyBody {...hourly} /></SmoothSwap>
}

function HourlyBody({ data, isLoading, isError, error }: Pick<ReturnType<typeof useQoplaHourly>, 'data' | 'isLoading' | 'isError' | 'error'>) {

  if (isLoading) {
    return (
      <div className="px-3 py-2 flex justify-center">
        <Spinner size={14} />
      </div>
    )
  }

  if (isError) {
    return (
      <div className="px-3 py-2 text-[10px] text-red-400">
        {error instanceof Error ? error.message : 'Kunde inte hämta timme-data'}
      </div>
    )
  }

  if (!data || data.length === 0) {
    return <div className="px-3 py-2 text-[10px] text-slate-400 dark:text-zinc-500">Ingen timme-data</div>
  }

  const max = Math.max(...data.map(b => b.sales), 1)

  return (
    <div className="px-2 py-2 border-l-2 border-indigo-100 dark:border-indigo-900 ml-1.5 mt-0.5 flex flex-col gap-0.5">
      {data.map(b => (
        <div key={b.hour} className="flex items-center gap-1.5 text-[10px] whitespace-nowrap">
          <span className="tabular-nums text-slate-400 dark:text-zinc-500 shrink-0 w-7">{String(b.hour).padStart(2, '0')}:00</span>
          <div className="flex-1 h-1.5 bg-slate-100 dark:bg-zinc-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-indigo-400"
              style={{ width: `${(b.sales / max) * 100}%` }}
            />
          </div>
          <span className="tabular-nums text-slate-700 dark:text-zinc-200 font-medium shrink-0">
            {formatKrCompact(b.sales)}
          </span>
        </div>
      ))}
    </div>
  )
}
