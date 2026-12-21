import { useState, useEffect, useMemo, useCallback } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, Search, RefreshCw, GitMerge, Bell, X, GripVertical, ZoomIn, ZoomOut, Trash2, Undo2, Ban, AlertTriangle } from 'lucide-react'
import { useOrders, useMergeOrders, useMergeVendorCards, useDeletedOrders, useRestoreOrder } from '../../hooks/useOrders'
import { useLocations, useReorderLocations } from '../../hooks/useLocations'
import { useAdminEmployees } from '../../hooks/useAdminData'
import { useVendors } from '../../hooks/useMetadata'
import OrderCard from '../../components/admin/OrderCard'
import VendorGapChip from '../../components/admin/VendorGapCard'
import { useVendorGaps, type VendorGap } from '../../hooks/useVendorGaps'
import VendorContactButtons from '../../components/admin/VendorContactButtons'
import { QtyFlagPill } from '../../components/admin/QtyFlagBadge'
import { confirmQtyFlags, QTY_LEVEL } from '../../components/admin/qtyFlagUi'
import { useQtyFlags } from '../../hooks/useQtyFlags'
import { getQtySensitivity } from '../../lib/qtySensitivity'
import { worstLevel, type QtyFlag } from '../../lib/qtyAnomaly'
import Spinner from '../../components/ui/Spinner'
import Modal from '../../components/ui/Modal'
import Collapse from '../../components/ui/Collapse'
import { supabase } from '../../lib/supabase'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import type { OrderWithDetails } from '../../types'
import { vendorContacts } from '../../lib/vendorContacts'
import { buildExpressData, expressOrderCount, formatVendorBlocks, vendorSendLocations, type VendorItem } from '../../lib/express'
import { normalizeSearch, orderMatchesSearch } from '../../lib/orderSearch'
import type { Location } from '../../types/database'
import {
  useFlowSettings, useOrderActivity, useLocationOrderers, useHiddenGapsToday, useFlowRunsToday,
  useDuplicateDismissals, useTodayShifts, useLocationFlowSettings, useExpectationConfigs,
  useAutoSends, useVendorLastSends,
  useDayOverrides, useLocationDeviations,
} from '../../hooks/useOrderFlow'
import {
  resolveExpectations, withDayOverrides, expandDeviations, addDays, responsibleFor, findDuplicates, buildColumns, sortColumns, pickOrderer, stockholmDay, stockholmClock,
  effectiveVendor, planAutoSend, planExtraSends, lateAutoSends, autoSendWindowStart, AUTO_HOLD_TEXT,
  ownSendTime, sendTimeFor, timesFor, vendorSendPhase, waitingDeadline, DEFAULT_FLOW_SETTINGS,
  type ColumnState, type OrdererPick,
} from '../../lib/orderFlow'
import { useSendLog } from '../../hooks/useSendLog'
import { cardAutoSendMap } from '../../lib/autoSendCard'
import { findRepeats } from '../../lib/repeatOrder'
import DailyFlowBar, { type OwnSend } from '../../components/admin/flow/DailyFlowBar'
import { useNow } from '../../hooks/useNow'
import ColumnInfo, { HandledCount } from '../../components/admin/flow/ColumnInfo'
import WaitingRow from '../../components/admin/flow/WaitingRow'
import DuplicateBox from '../../components/admin/flow/DuplicateBox'
import NothingToday from '../../components/admin/flow/NothingToday'
import VendorView, { type StoreRow } from '../../components/admin/flow/VendorView'
import {
  DndContext, closestCenter, PointerSensor, useSensor, useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, useSortable, horizontalListSortingStrategy, arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

const formatStamp = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('sv-SE', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '–'

function SortableColumn({
  loc,
  count,
  pendingCount,
  qtyFlags,
  headerRight,
  info,
  children,
}: {
  loc: Location
  count: number
  pendingCount: number
  qtyFlags: QtyFlag[]
  /** Dagens flöde: "2/3" i stället för antalet kort */
  headerRight?: React.ReactNode
  /** Dagens flöde: vem som beställer och status per leverantör */
  info?: React.ReactNode
  children: React.ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: loc.id })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }}
      id={`order-col-${loc.id}`}
      className="w-[calc(100vw-2rem)] snap-start md:w-64 flex-none flex flex-col gap-2 animate-fade-in motion-reduce:animate-none max-md:h-full max-md:overflow-y-auto max-md:overscroll-y-contain no-scrollbar"
    >
      <div className="sticky top-0 z-30 bg-slate-50 dark:bg-zinc-800 flex items-center justify-between px-1 py-1 -my-1 mb-0">
        <div className="flex items-center gap-1.5">
          <button
            {...attributes}
            {...listeners}
            className="cursor-grab active:cursor-grabbing text-slate-300 dark:text-zinc-600 hover:text-slate-400 dark:hover:text-zinc-500 touch-none"
          >
            <GripVertical size={14} />
          </button>
          <h2 className="text-xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-widest">{loc.name}</h2>
        </div>
        <div className="flex items-center gap-1.5">
          <QtyFlagPill flags={qtyFlags} />
          {pendingCount > 0 && (
            <span className="min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold tabular-nums">{pendingCount}</span>
          )}
          {headerRight ?? (count > 0 && <span className="text-xs text-slate-300 dark:text-zinc-600 font-medium">{count}</span>)}
        </div>
      </div>
      {info}
      {children}
    </div>
  )
}

const STATUS_VIEWS = [
  { value: 'pending', label: 'Att göra' },
  { value: 'done', label: 'Klara' },
  { value: 'all', label: 'Alla' },
] as const

export default function OrdersPage() {
  // "Att göra" är standardvyn — tavlan ska vara nästan tom när allt är gjort. Valet
  // gäller bara fliken (sessionStorage), så sidan öppnas alltid på "Att göra".
  const [status, setStatusState] = useState(() => {
    try { return sessionStorage.getItem('orders-status') ?? 'pending' } catch { return 'pending' }
  })
  const setStatus = (v: string) => {
    setStatusState(v)
    try { sessionStorage.setItem('orders-status', v) } catch { /* ignore */ }
  }
  // Dagens flöde (migration 042). Utan tabellen eller med inställningen av: gamla tavlan.
  const { data: flow } = useFlowSettings()
  const overview = !!flow?.available && flow.settings.boardOverview
  const todo = overview && status === 'pending'
  const [mobileCol, setMobileCol] = useState(0)
  // Zoom is a desktop tool; on phones it would also break fixed-position dropdowns anchored by rect
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 767px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const on = () => setIsMobile(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  const [search, setSearch] = useState('')
  const [daysBack, setDaysBack] = useState(8)
  // Selection key: "orderId::vendor"
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [showBatchNotify, setShowBatchNotify] = useState(false)
  const [showMergePicker, setShowMergePicker] = useState(false)
  const [showVendorMergePicker, setShowVendorMergePicker] = useState(false)
  const [showTrash, setShowTrash] = useState(false)
  const [zoom, setZoom] = useState<number>(() => {
    const raw = parseFloat(localStorage.getItem('orders-zoom') ?? '1')
    return Number.isFinite(raw) && raw >= 0.5 && raw <= 1.5 ? raw : 1
  })
  const qc = useQueryClient()

  const ZOOM_MIN = 0.5
  const ZOOM_MAX = 1.5
  const ZOOM_STEP = 0.1
  const setZoomPersist = (z: number) => {
    const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100))
    setZoom(clamped)
    localStorage.setItem('orders-zoom', String(clamped))
  }
  const effectiveZoom = isMobile ? 1 : zoom

  const fromDate = useMemo(() => {
    const d = new Date()
    d.setDate(d.getDate() - daysBack)
    d.setHours(0, 0, 0, 0)
    return d.toISOString()
  }, [daysBack])
  // Med dagens flöde hämtas alla statusar: "Att göra" visar historiken ihopfälld per kolumn
  const { data: orders, isLoading, refetch } = useOrders({ status: overview ? 'all' : status, fromDate })
  // "Ovanligt antal": varningar mot butikens egen historik (src/lib/qtyAnomaly.ts)
  const [qtySensitivity] = useState(getQtySensitivity)
  const qtyFlags = useQtyFlags(orders, qtySensitivity)
  // "Granska" visar bara kort med öppna varningar; slår av sig själv när allt är kollat
  const [reviewOnly, setReviewOnly] = useState(false)
  const reviewing = reviewOnly && qtyFlags.flags.length > 0
  useEffect(() => {
    if (reviewOnly && qtyFlags.flags.length === 0) setReviewOnly(false)
  }, [reviewOnly, qtyFlags.flags.length])
  const qtyLevel = worstLevel(qtyFlags.flags)
  // Sökningen styr bara vilka kort som visas — express, val och sammanslagning går på alla ordrar
  const q = normalizeSearch(search)
  const visibleOrders = useMemo(
    () => (orders ?? []).filter(o =>
      orderMatchesSearch(o, q)
      && (!reviewing || qtyFlags.byOrder.has(o.id))
      // Hämtat som 'all' för dagens flöde — "Klara" filtreras här
      && (!overview || status !== 'done' || o.status !== 'pending')),
    [orders, q, reviewing, qtyFlags.byOrder, overview, status],
  )
  const { data: locations } = useLocations()
  const { data: vendorGaps } = useVendorGaps()
  const gapsByLocation = useMemo(() => {
    const m: Record<string, VendorGap[]> = {}
    for (const g of vendorGaps ?? []) (m[g.location_id] ??= []).push(g)
    return m
  }, [vendorGaps])
  const { data: vendorList } = useVendors()
  const mergeOrders = useMergeOrders()
  const mergeVendorCards = useMergeVendorCards()
  const reorderLocations = useReorderLocations()
  const { data: deletedOrders, isLoading: trashLoading, error: trashError } = useDeletedOrders(showTrash)
  const restoreOrder = useRestoreOrder()


  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))

  const sortedLocations = useMemo(() => locations ?? [], [locations])

  const handleColumnDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const ids = sortedLocations.map(l => l.id)
    const newOrder = arrayMove(ids, ids.indexOf(active.id as string), ids.indexOf(over.id as string))
    reorderLocations.mutate(newOrder)
  }

  useEffect(() => {
    const channel = supabase
      .channel('orders-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        qc.invalidateQueries({ queryKey: ['orders'] })
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [qc])

  const toggleSelect = (orderId: string, vendor: string) => {
    const key = `${orderId}::${vendor}`
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const clearSelection = () => setSelected(new Set())

  // Parse selected keys into { orderId, vendor } pairs
  const selectedPairs = [...selected].map(k => {
    const idx = k.indexOf('::')
    return { orderId: k.slice(0, idx), vendor: k.slice(idx + 2) }
  })
  const selectedOrderIds = new Set(selectedPairs.map(p => p.orderId))

  // Group orders by location_id
  const ordersByLocation: Record<string, OrderWithDetails[]> = {}
  for (const order of visibleOrders) {
    const lid = order.location_id
    if (!ordersByLocation[lid]) ordersByLocation[lid] = []
    ordersByLocation[lid].push(order)
  }
  // Pending on top, then finished — newest first inside each group
  const statusRank = (o: OrderWithDetails) => (o.status === 'pending' ? 0 : 1)
  for (const list of Object.values(ordersByLocation)) {
    list.sort((a, b) => statusRank(a) - statusRank(b) || b.created_at.localeCompare(a.created_at))
  }

  // --- Batch notify logic ---
  const vendorMap = Object.fromEntries((vendorList ?? []).map(v => [v.name, v]))
  const selectedOrders = (orders ?? []).filter(o => selectedOrderIds.has(o.id))
  const canMerge = selectedOrders.length >= 2
  // Flera leverantörskort valda inom en och samma order → slå ihop korten (vendor_override)
  const vendorMergeOrder = selectedOrders.length === 1 && selectedPairs.length >= 2 ? selectedOrders[0] : null
  const vendorMergeVendors = vendorMergeOrder ? selectedPairs.map(p => p.vendor) : []
  const sameLocation = canMerge &&
    new Set(selectedOrders.map(o => o.location_id)).size === 1
  // Unique locations among selected orders (for cross-location merge target picker)
  const selectedLocations = [...new Map(
    selectedOrders.map(o => [o.location_id, o.location?.name ?? 'Unknown'])
  ).entries()].map(([id, name]) => ({ id, name }))

  // Only include items from selected vendor cards (not the whole order)
  const vendorLocItems = new Map<string, Map<string, VendorItem[]>>()
  for (const { orderId, vendor: selVendor } of selectedPairs) {
    const order = (orders ?? []).find(o => o.id === orderId)
    if (!order) continue
    const loc = order.location?.name ?? 'Unknown'
    for (const item of order.items) {
      const itemVendor = item.vendor_override ?? item.product?.vendor
      if (itemVendor !== selVendor) continue
      if (!vendorLocItems.has(selVendor)) vendorLocItems.set(selVendor, new Map())
      const locMap = vendorLocItems.get(selVendor)!
      const list = locMap.get(loc) ?? []
      const displayName = item.product?.vendor_name ?? item.product?.name ?? '?'
      // Use || (not ??) so empty-string unit_override falls through to product.unit
      const unit = item.unit_override || item.product?.unit || ''
      const existing = list.find(e => e.product === displayName)
      if (existing) {
        existing.quantity += item.quantity
        // Fill in unit if first occurrence had none
        if (!existing.unit && unit) existing.unit = unit
      } else {
        const artnr = item.product?.tingstad_id || item.product?.tingstad_alt_id || undefined
        list.push({ product: displayName, quantity: item.quantity, unit, artnr, product_id: item.product_id })
      }
      locMap.set(loc, list)
    }
  }

  // After notifying a vendor, persist done_vendors to the DB for every affected order
  // and auto-complete orders where all vendors are now done.
  const markVendorDoneAcrossOrders = async (vendorName: string, orderIds?: string[]) => {
    const affectedOrderIds = orderIds ?? selectedPairs
      .filter(p => p.vendor === vendorName)
      .map(p => p.orderId)

    const now = new Date().toISOString()

    await Promise.all(
      affectedOrderIds.map(async (orderId) => {
        const order = (orders ?? []).find(o => o.id === orderId)
        if (!order || order.status !== 'pending') return

        // All actual vendors in this order
        const allVendors = [
          ...new Set(order.items.map(i => i.vendor_override ?? i.product?.vendor).filter(Boolean))
        ] as string[]

        // Merge with whatever is already done on the server
        const doneSet = new Set(order.done_vendors ?? [])
        doneSet.add(vendorName)
        const doneArray = [...doneSet]
        const allDone = allVendors.every(v => doneSet.has(v))

        // One DB call: update done_vendors and, if fully done, flip status too
        await supabase.from('orders').update(
          allDone
            ? { done_vendors: doneArray, status: 'done', completed_at: now }
            : { done_vendors: doneArray }
        ).eq('id', orderId)
      })
    )

    qc.invalidateQueries({ queryKey: ['orders'] })
  }

  // ── Express: alla väntande varor per leverantör, över samtliga pending-orders ──
  // Logiken ligger i src/lib/express.ts (testad i src/lib/__tests__/express.test.ts)
  const expressData = useMemo(() => buildExpressData(orders ?? []), [orders])

  // Same restaurant order as the kanban columns
  const locationRank = Object.fromEntries(sortedLocations.map((l, i) => [l.name, i]))
  const expressVendors = [...expressData.itemsByVendor.entries()]
    .filter(([name]) => vendorContacts(vendorMap[name]).length > 0)
    .map(([name, rawLocMap]) => {
      return {
        name,
        contacts: vendorContacts(vendorMap[name]),
        // Antal ordercard (inte artiklar) som går med i utskicket
        orderCount: expressOrderCount(expressData, name),
        // Kho-sammanslagning och delning (t.ex. Letsgrab ur Woso Triangeln), se vendorSendLocations
        locations: vendorSendLocations(name, rawLocMap, vendorMap[name]?.split_rules, locationRank),
        // Visas bara i modalen som info till backoffice — går inte med i meddelandet
        noOrderLocations: [...(expressData.noOrderByVendor.get(name) ?? [])]
          .sort((a, b) => (locationRank[a] ?? 999) - (locationRank[b] ?? 999)),
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))

  // Håll bara namnet i state och slå upp vendorn live — annars visar en öppen
  // modal gammal data när ordrarna (eller koden) uppdateras under tiden.
  const [expressModalVendor, setExpressModalVendor] = useState<string | null>(null)
  const expressModal = expressVendors.find(v => v.name === expressModalVendor) ?? null

  const batchNotifiableVendors = Array.from(vendorLocItems.entries())
    .map(([name, locMap]) => {
      const meta = vendorMap[name]
      // Samma regler som Express: Kho-sammanslagning, sortering och delning
      const locations = vendorSendLocations(name, locMap, meta?.split_rules, locationRank)
      return { name, contacts: vendorContacts(meta), locations }
    })
    .filter(v => v.contacts.length > 0)

  const buildBatchBody = (vendor: typeof batchNotifiableVendors[0]) =>
    formatVendorBlocks(vendor.name, vendor.locations, vendorMap[vendor.name]?.hide_unit ?? false)

  // ── Dagens flöde: förväntade leverantörer, dubbletter, vem som beställer ──
  // Logiken ligger i src/lib/orderFlow.ts (testad i src/lib/__tests__/orderFlow.test.ts)
  const now = useNow()
  const today = stockholmDay(now)
  const { data: activity } = useOrderActivity()
  const { data: hiddenGaps } = useHiddenGapsToday()
  const { data: flowRuns } = useFlowRunsToday()
  const ranSteps = useMemo(() => new Set(flowRuns?.keys()), [flowRuns])
  const { data: dupDismissed } = useDuplicateDismissals()
  const { data: orderers } = useLocationOrderers()
  const { data: locFlow } = useLocationFlowSettings()
  const { data: expectConfigs } = useExpectationConfigs()
  const { data: allEmployees } = useAdminEmployees()
  const shifts = useTodayShifts(sortedLocations, locFlow)
  // Avvikande dagar (hela verksamheter, och per butik och leverantör): styr vad som väntas och leverantörens utskickstid den dagen
  const { data: pairOverrides } = useDayOverrides()
  const { data: deviations } = useLocationDeviations()
  const dayOverrides = useMemo(
    () => expandDeviations(deviations ?? [], pairOverrides ?? [], activity ?? [], expectConfigs ?? [], [addDays(today, -1), today]),
    [deviations, pairOverrides, activity, expectConfigs, today])
  const flowVendors = useMemo(() => withDayOverrides(vendorList ?? [], dayOverrides), [vendorList, dayOverrides])
  const expectations = useMemo(() => resolveExpectations(activity ?? [], today, expectConfigs ?? [], undefined, dayOverrides), [activity, today, expectConfigs, dayOverrides])
  const duplicates = useMemo(() => (overview ? findDuplicates(orders ?? [], dupDismissed) : []), [overview, orders, dupDismissed])
  const vendorByName = useMemo(() => new Map(flowVendors.map(v => [v.name, v])), [flowVendors])
  const sendTime = useCallback(
    (vendor: string) => sendTimeFor(flow?.settings ?? DEFAULT_FLOW_SETTINGS, vendorByName.get(vendor), today),
    [flow?.settings, vendorByName, today])
  /** Leverantörens utskickstid i dag, null när automatiken är av */
  const autoSendTime = useCallback((vendor: string) => (flow?.settings.autoSend ? sendTime(vendor) : null), [flow?.settings.autoSend, sendTime])
  // Det som väntas är lugnt till den vanliga tiden (eller utskicket), sedan "saknas"
  const clock = stockholmClock(now)
  const columns = useMemo(() => buildColumns({
    locationIds: sortedLocations.map(l => l.id),
    orders: orders ?? [],
    expectations,
    hiddenGaps: hiddenGaps ?? new Set(),
    duplicates,
    today,
    isLate: (vendor, e) => clock > waitingDeadline(e, timesFor(flow?.settings ?? DEFAULT_FLOW_SETTINGS, today).check, autoSendTime(vendor)),
  }), [sortedLocations, orders, expectations, hiddenGaps, duplicates, today, clock, flow?.settings, autoSendTime])
  const employeeName = useMemo(() => new Map((allEmployees ?? []).map(e => [e.id, e.name])), [allEmployees])
  const configByPair = useMemo(() => new Map((expectConfigs ?? []).map(c => [`${c.locationId}|${c.vendor}`, c])), [expectConfigs])
  // Ansvarig/reserv från inställningarna (leverantörens egen vinner), annars historiken; sedan schemat
  const ordererFor = (locationId: string, vendor?: string): OrdererPick => {
    const { responsible, reserve } = responsibleFor(
      locFlow?.get(locationId), vendor ? configByPair.get(`${locationId}|${vendor}`) : null, id => employeeName.get(id))
    return pickOrderer({ responsible, reserve, regulars: orderers?.get(locationId) ?? [], shifts: shifts.get(locationId) ?? null })
  }
  const [showEmptyColumns, setShowEmptyColumns] = useState(false)
  const [openHistory, setOpenHistory] = useState<Set<string>>(new Set())
  const { active: activeLocations, empty: emptyLocations } = sortColumns(sortedLocations, columns)
  // Att göra: sorterat efter behov, butiker utan något i dag i en egen ruta
  const boardLocations = todo && !q && !reviewing
    ? (showEmptyColumns ? [...activeLocations, ...emptyLocations] : activeLocations)
    : sortedLocations
  const waitingToday = [...columns.values()].flatMap(c => c.waiting)
  const missingCount = waitingToday.filter(w => w.late).length

  // Automatiskt utskick (fas 4): samma plan som servern kör vid utskickstiden, och dagens resultat.
  // Leverantörer kan ha egna tider (vendors.send_weekday/send_weekend): var och en har sitt läge.
  const { data: sendRows } = useAutoSends({ enabled: overview, sinceHours: 72 })
  const { data: lastSends } = useVendorLastSends()
  const { data: sendLog } = useSendLog({ enabled: overview, sinceHours: 72 })
  const sendPhaseOf = useCallback(
    (vendor: string) => vendorSendPhase(flow?.settings ?? DEFAULT_FLOW_SETTINGS, vendorByName.get(vendor), now, ranSteps, flow?.timesChangedAt),
    [flow, vendorByName, now, ranSteps])
  // Extra beställning: öppna ordrar med varor som redan är skickade samma dag (visas på kortet)
  const repeats = useMemo(() => findRepeats(orders ?? []), [orders])
  const { autoPlan, autoExtra, autoLate } = useMemo(() => {
    if (!overview || !flow?.settings.autoSend) return { autoPlan: [], autoExtra: [], autoLate: [] }
    const input = {
      orders: orders ?? [],
      handled: new Set((sendRows ?? []).map(r => `${r.order_id}|${r.vendor}`)),
      duplicates,
      qtyFlagged: new Set(qtyFlags.flags.map(f => `${f.orderId}|${f.vendor}`)),
      vendors: flowVendors,
      lastSends: lastSends ?? [],
      macSms: flow.settings.macSms,
      chefs: flow.settings.chefsAuto,
      tried: new Set((sendLog ?? []).filter(e => e.channel === 'chefs' && !e.auto).flatMap(e => e.order_ids)),
    }
    // Ordrar som kom efter leverantörens utskick i dag: samlat vid sista tiden eller efter X minuter (vendors, migration 056)
    const autoExtra = planExtraSends({
      ...input,
      repeats: new Set(repeats.keys()),
      sent: new Set((sendLog ?? []).filter(e => e.status === 'sent').flatMap(e => e.order_ids.map(id => `${id}|${e.vendor_name}`))),
    }, { settings: flow.settings, now, runs: flowRuns ?? new Map() })
    return {
      autoExtra,
      autoPlan: planAutoSend({
        ...input,
        since: v => autoSendWindowStart(flow.settings, today, vendorByName.get(v)),
        include: v => ['later', 'due'].includes(sendPhaseOf(v)),
      }),
      autoLate: lateAutoSends(input, { settings: flow.settings, now, ran: ranSteps, timesChangedAt: flow.timesChangedAt, extra: autoExtra }),
    }
  }, [overview, flow, orders, today, now, flowRuns, ranSteps, repeats, duplicates, qtyFlags.flags, flowVendors, vendorByName, lastSends, sendRows, sendLog, sendPhaseOf])
  const cardAuto = useMemo(() => cardAutoSendMap({
    timeOf: sendTime,
    dryRun: flow?.settings.dryRun ?? true,
    plan: autoPlan,
    extra: autoExtra,
    late: flow?.settings.dryRun ? [] : autoLate,
    rows: (sendRows ?? []).filter(r => r.day === today),
    log: sendLog,
    today,
  }), [sendTime, flow?.settings.dryRun, autoPlan, autoExtra, autoLate, sendRows, sendLog, today])
  // "Dagens flöde": leverantörer med egen tid i dag, en bricka per klockslag
  const ownSends = useMemo(() => {
    const groups = new Map<string, OwnSend>()
    for (const v of flowVendors) {
      const time = ownSendTime(v, today)
      if (!time) continue
      const phase = sendPhaseOf(v.name)
      const state = phase === 'due' ? 'later' : phase
      const g = groups.get(`${time}|${state}`) ?? { time, state, vendors: [] }
      g.vendors.push(v.name)
      groups.set(`${time}|${state}`, g)
    }
    return [...groups.values()].sort((a, b) => a.time.localeCompare(b.time))
  }, [flowVendors, today, sendPhaseOf])
  const pendingOrderCount = (orders ?? []).filter(o => o.status === 'pending').length

  // Leverantörsknapparna: allt med öppna rader eller som väntas i dag
  const boardVendors = useMemo(() => {
    const names = new Set<string>(expressData.itemsByVendor.keys())
    for (const c of columns.values()) for (const v of c.vendors) names.add(v.vendor)
    return [...names]
      .map(name => ({ name, count: expressOrderCount(expressData, name), open: expressData.itemsByVendor.has(name) }))
      .sort((a, b) => Number(b.open) - Number(a.open) || a.name.localeCompare(b.name, 'sv'))
  }, [expressData, columns])
  const [vendorView, setVendorView] = useState<string | null>(null)

  // Vad det automatiska utskicket gör med leverantören i dag (samma plan som korten visar)
  const vendorSendNote = (vendor: string): string => {
    if (!flow?.settings.autoSend) return ''
    const time = sendTime(vendor)
    const phase = sendPhaseOf(vendor)
    if (phase === 'ran') {
      const extra = autoExtra.find(d => d.vendor === vendor && d.action === 'send')
      return `Dagens utskick är gjort (${time})${extra ? ` · ny order skickas ${stockholmClock(extra.at)}` : ''}`
    }
    if (phase === 'passed') return `Utskickstiden ${time} har passerat i dag`
    const decisions = autoPlan.filter(d => d.vendor === vendor)
    if (!decisions.length) return ''
    const dry = flow.settings.dryRun ? ' · torrkörning' : ''
    const send = decisions.find(d => d.action === 'send')
    if (send) return `${send.channel === 'sms' ? 'SMS från Macen' : send.channel === 'chefs' ? 'Beställs automatiskt' : 'Mailas automatiskt'} ${time}${dry}`
    const reason = decisions[0].reason
    return `Skickas för hand${reason ? ` · ${AUTO_HOLD_TEXT[reason]}` : ''}`
  }

  const vendorViewData = (() => {
    if (!vendorView) return null
    const v = vendorView
    const rawLocMap = expressData.itemsByVendor.get(v) ?? new Map()
    // Samma block som Express skickar: leverantörens sammanslagning och delningsregler
    const locations = vendorSendLocations(v, rawLocMap, vendorMap[v]?.split_rules, locationRank)
    const contacts = vendorContacts(vendorMap[v])
    const orderIds = [...(expressData.orderIdsByVendor.get(v) ?? [])]
    const stores: StoreRow[] = []
    for (const loc of sortedLocations) {
      const status = columns.get(loc.id)?.vendors.find(s => s.vendor === v)
      const openItems = rawLocMap.get(loc.name)
      const state = openItems?.length || status?.state === 'ordered' ? 'ordered' : status?.state
      if (!state) continue
      const pick = ordererFor(loc.id, v)
      // Ingen på schemat: påminn den ordinarie ändå
      const orderer = pick.name ?? pick.regular
      let detail = ''
      if (state === 'ordered') {
        const latest = (orders ?? [])
          .filter(o => o.location_id === loc.id && !o.no_order_vendor && o.items.some(i => effectiveVendor(i) === v))
          .sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
        const who = latest ? `${(latest.employee?.name ?? 'Okänd').split(' ')[0]} ${stockholmClock(latest.created_at)}` : ''
        detail = openItems?.length
          ? `${openItems.length} ${openItems.length === 1 ? 'rad' : 'rader'}${who ? ` · ${who}` : ''}`
          : `Skickad${who ? ` · ${who}` : ''}`
      } else if (state === 'waiting') {
        detail = status?.expectation?.usualTime ? `Brukar beställa runt ${status.expectation.usualTime}` : 'Ingen order än'
      } else if (status?.noOrder) {
        detail = `Kvitterad ${stockholmClock(status.noOrder.created_at)} · ${status.noOrder.employee?.name ?? 'Backoffice'}`
      }
      stores.push({ locationId: loc.id, name: loc.name, state, late: state === 'waiting' && !!status?.late, detail, orderer })
    }
    return { name: v, locations, storeItems: rawLocMap, contacts, orderIds, stores, body: buildBatchBody({ name: v, contacts, locations }) }
  })()

  const renderColumnBody = (loc: Location, col: ColumnState) => {
    const byId = new Map((orders ?? []).map(o => [o.id, o]))
    const card = (order: OrderWithDetails) => (
      <OrderCard
        key={order.id}
        order={order}
        selectedVendors={new Set(selectedPairs.filter(p => p.orderId === order.id).map(p => p.vendor))}
        onToggle={(vendor) => toggleSelect(order.id, vendor)}
        showLocation={false}
        highlight={q}
        qtyFlags={qtyFlags.byItem}
        autoSend={cardAuto.get(order.id)}
        repeats={repeats}
      />
    )
    const rendered = new Set<string>()
    const historyOpen = openHistory.has(loc.id)
    const isEmpty = col.duplicates.length === 0 && col.open.length === 0 && col.waiting.length === 0 && col.history.length === 0
    return (
      <>
        {col.duplicates.map(group => {
          const members = group.orderIds.filter(id => !rendered.has(id)).map(id => byId.get(id)).filter((o): o is OrderWithDetails => !!o)
          members.forEach(o => rendered.add(o.id))
          return (
            <DuplicateBox key={group.key} group={group} orders={orders ?? []}>
              <AnimatePresence mode="popLayout">{members.map(card)}</AnimatePresence>
            </DuplicateBox>
          )
        })}
        <AnimatePresence mode="popLayout">{col.open.map(card)}</AnimatePresence>
        <WaitingRow
          waiting={col.waiting}
          locationId={loc.id}
          locationName={loc.name}
          ordererFor={v => { const pick = ordererFor(loc.id, v); return pick.name ?? pick.regular }}
          sendTimeFor={autoSendTime}
        />
        {isEmpty && (
          <div className="rounded-2xl border-2 border-dashed border-slate-100 dark:border-zinc-800 h-20 flex items-center justify-center">
            <span className="text-xs text-slate-300 dark:text-zinc-600">Inget i dag</span>
          </div>
        )}
        {col.history.length > 0 && (
          <div>
          <button
            onClick={() => setOpenHistory(prev => {
              const next = new Set(prev)
              if (next.has(loc.id)) next.delete(loc.id)
              else next.add(loc.id)
              return next
            })}
            aria-expanded={historyOpen}
            className="w-full h-9 [@media(hover:none)]:h-11 rounded-xl border border-dashed border-slate-300 dark:border-zinc-700 px-3 flex items-center gap-1.5 text-left text-xs font-medium text-slate-500 dark:text-zinc-400 hover:bg-white dark:hover:bg-zinc-900 transition-colors"
          >
            <ChevronDown size={13} className={`shrink-0 transition-transform duration-300 ease-smooth ${historyOpen ? '' : '-rotate-90'}`} aria-hidden />
            <span className="truncate">Tidigare ({daysBack} dagar) · {col.history.length} {col.history.length === 1 ? 'order' : 'ordrar'}</span>
          </button>
          <Collapse open={historyOpen}>
            <div className="flex flex-col gap-2 pt-2">
              <AnimatePresence mode="popLayout" initial={false}>{col.history.map(card)}</AnimatePresence>
            </div>
          </Collapse>
          </div>
        )}
      </>
    )
  }

  const handleRestore = async (id: string) => {
    try {
      await restoreOrder.mutateAsync(id)
      toast.success('Order återställd')
    } catch {
      // useRestoreOrder already toasts the error
    }
  }

  const handleMerge = async (targetLocationId?: string) => {
    const toMerge = selectedOrders as OrderWithDetails[]
    if (toMerge.length < 2) return
    try {
      await mergeOrders.mutateAsync({ orders: toMerge, targetLocationId })
      toast.success(`${toMerge.length} orders merged`)
      setShowMergePicker(false)
      clearSelection()
    } catch {
      toast.error('Failed to merge orders')
    }
  }

  const handleVendorMerge = async (targetVendor: string) => {
    if (!vendorMergeOrder) return
    try {
      await mergeVendorCards.mutateAsync({ order: vendorMergeOrder, vendors: vendorMergeVendors, targetVendor })
      toast.success(`Kort sammanslagna till ${targetVendor}`)
      setShowVendorMergePicker(false)
      clearSelection()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kunde inte slå ihop korten')
    }
  }

  return (
    <div className="flex flex-col gap-4 h-full pb-20">
      {/* Top bar */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="basis-full md:basis-auto md:flex-1 relative">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') setSearch('') }}
            placeholder="Sök produkt, personal eller butik…"
            className={`w-full pl-9 ${q ? 'pr-28' : 'pr-4'} py-2 rounded-xl border border-slate-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-zinc-900 [&::-webkit-search-cancel-button]:hidden`}
          />
          {q && (
            <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
              <span className="text-xs tabular-nums text-slate-400 dark:text-zinc-500 whitespace-nowrap">
                {visibleOrders.length} {visibleOrders.length === 1 ? 'träff' : 'träffar'}
              </span>
              <button
                onClick={() => setSearch('')}
                title="Rensa sökningen"
                aria-label="Rensa sökningen"
                className="p-1 rounded-lg text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200 transition-colors"
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>
        <div className="flex-1 md:flex-none flex items-center gap-0.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-1">
          {STATUS_VIEWS.map(v => (
            <button
              key={v.value}
              onClick={() => setStatus(v.value)}
              className={`flex-1 md:flex-none px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${status === v.value ? 'bg-indigo-600 text-white' : 'text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'}`}
            >
              {v.label}
              {overview && v.value === 'pending' && pendingOrderCount + missingCount > 0 && (
                <span className="tabular-nums"> ({pendingOrderCount + missingCount})</span>
              )}
            </button>
          ))}
        </div>
        <div className="hidden md:flex items-center gap-0.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-1 py-1">
          <button
            onClick={() => setZoomPersist(zoom - ZOOM_STEP)}
            disabled={zoom <= ZOOM_MIN + 0.001}
            title="Zoom out"
            className="p-1.5 rounded-lg text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <ZoomOut size={15} />
          </button>
          <button
            onClick={() => setZoomPersist(1)}
            title="Reset zoom"
            className="px-1.5 text-xs tabular-nums font-medium text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 min-w-[40px]"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            onClick={() => setZoomPersist(zoom + ZOOM_STEP)}
            disabled={zoom >= ZOOM_MAX - 0.001}
            title="Zoom in"
            className="p-1.5 rounded-lg text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <ZoomIn size={15} />
          </button>
        </div>
        <button
          onClick={() => setShowTrash(true)}
          title="Borttagna ordrar"
          className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200"
        >
          <Trash2 size={17} />
        </button>
        <button
          onClick={() => refetch()}
          className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200"
        >
          <RefreshCw size={17} />
        </button>
      </div>

      {/* Dagens flöde: tider, räknare, "Ändra tider" och automatiskt utskick */}
      {overview && flow && (
        <DailyFlowBar settings={flow.settings} missing={missingCount} waiting={waitingToday.length - missingCount} duplicates={duplicates.length} doneSteps={ranSteps} ownSends={ownSends} />
      )}

      {/* Express — skicka alla väntande varor per leverantör. Granska — kort med ovanliga antal. */}
      {((overview ? boardVendors.length > 0 : expressVendors.length > 0) || qtyFlags.flags.length > 0) && (
        <div className="flex items-center gap-2 flex-wrap">
          {overview && boardVendors.length > 0 && (
            <>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">Leverantör</span>
              {boardVendors.map(v => (
                <button
                  key={v.name}
                  onClick={() => setVendorView(v.name)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 [@media(hover:none)]:py-2 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-xs font-medium hover:border-indigo-300 dark:hover:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-950 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors ${v.open ? 'text-slate-700 dark:text-zinc-200' : 'text-slate-400 dark:text-zinc-500'}`}
                >
                  {v.open && <span>⚡</span>}
                  {v.name}
                  <span className="text-slate-400 dark:text-zinc-500 tabular-nums">{v.count}</span>
                </button>
              ))}
              <span className="hidden xl:inline text-xs text-slate-400 dark:text-zinc-500">Tryck för att se allt till en leverantör</span>
            </>
          )}
          {!overview && expressVendors.length > 0 && <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">Express</span>}
          {!overview && expressVendors.map(v => (
            <button
              key={v.name}
              onClick={() => setExpressModalVendor(v.name)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:border-indigo-300 dark:hover:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-950 hover:text-indigo-700 dark:hover:text-indigo-300 disabled:opacity-50 transition-colors"
            >
              <span>⚡</span>
              {v.name}
              <span className="text-slate-400 dark:text-zinc-500 tabular-nums">{v.orderCount}</span>
            </button>
          ))}
          {qtyLevel && (
            <button
              onClick={() => setReviewOnly(v => !v)}
              aria-pressed={reviewing}
              title={reviewing ? 'Visa alla kort' : 'Visa bara kort med ovanliga antal'}
              className={`ml-auto flex items-center gap-1.5 px-3 py-1.5 [@media(hover:none)]:py-2 rounded-xl border text-xs font-semibold transition-colors ${reviewing
                ? 'bg-indigo-600 border-indigo-600 text-white hover:bg-indigo-700'
                : `${QTY_LEVEL[qtyLevel].badge}`}`}
            >
              {reviewing ? <X size={13} /> : <AlertTriangle size={13} />}
              {reviewing ? 'Visa alla' : 'Granska'}
              <span className={`tabular-nums ${reviewing ? 'text-white/80' : ''}`}>{qtyFlags.flags.length}</span>
            </button>
          )}
        </div>
      )}

      {/* Kanban board */}
      {isLoading ? (
        <div className="flex justify-center py-16"><Spinner size={32} /></div>
      ) : (
        <>
        {/* Mobile: location tabs — one column fills the screen, tap or swipe between them */}
        <div className="md:hidden -mx-4 px-4 flex gap-1.5 overflow-x-auto no-scrollbar">
          {boardLocations.map((loc, i) => {
            const pend = (ordersByLocation[loc.id] ?? []).filter(o => o.status === 'pending').length
            const active = i === mobileCol
            const tabFlag = worstLevel(qtyFlags.byLocation.get(loc.id) ?? [])
            return (
              <button
                key={loc.id}
                onClick={() => {
                  setMobileCol(i)
                  document.getElementById(`order-col-${loc.id}`)?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' })
                }}
                className={`relative shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${active ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300'}`}
              >
                {tabFlag && (
                  <span
                    aria-label="Ovanligt antal att kolla"
                    // Inne i knappen: raden scrollar i sidled och klipper allt som sticker utanför
                    className={`absolute top-1 right-1 w-2 h-2 rounded-full ${tabFlag === 'red' ? 'bg-red-500' : tabFlag === 'amber' ? 'bg-amber-400' : 'bg-sky-400'}`}
                  />
                )}
                {loc.name}
                {pend > 0 && <span className={`min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold tabular-nums flex items-center justify-center ${active ? 'bg-white/20 text-white' : 'bg-red-500 text-white'}`}>{pend}</span>}
              </button>
            )
          })}
        </div>
        <div
          /* Mobile: only horizontal here, each column scrolls vertically — separate scrollers let the browser lock the gesture to one axis */
          className="no-scrollbar overflow-x-auto md:overflow-y-auto max-md:overflow-y-hidden max-md:h-[calc(100vh-190px)] max-md:overscroll-x-contain -mx-4 md:-mx-6 px-4 md:px-6 snap-x snap-mandatory md:snap-none scroll-px-4"
          style={{ zoom: effectiveZoom, maxHeight: `calc((100vh - 150px) / ${effectiveZoom})` }}
          onScroll={e => {
            if (window.innerWidth >= 768) return
            const el = e.currentTarget
            const idx = Math.round(el.scrollLeft / (el.clientWidth - 16))
            if (idx !== mobileCol) setMobileCol(idx)
          }}
        >
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleColumnDragEnd}>
            <SortableContext items={boardLocations.map(l => l.id)} strategy={horizontalListSortingStrategy}>
              <div className="flex gap-4 pb-4 max-md:h-full max-md:pb-0" style={{ minWidth: 'max-content' }}>
                {boardLocations.map(loc => {
                  const colOrders = ordersByLocation[loc.id] ?? []
                  // Spökkorten säger inget om sökningen eller granskningen — dölj dem då.
                  // Med dagens flöde ersätts de av raden "Väntas".
                  const colGaps = q || reviewing || overview ? [] : gapsByLocation[loc.id] ?? []
                  const col = overview ? columns.get(loc.id) : undefined
                  const flowBody = todo && col && !q && !reviewing
                  return (
                    <SortableColumn
                      key={loc.id}
                      loc={loc}
                      count={colOrders.length}
                      pendingCount={colOrders.filter(o => o.status === 'pending').length}
                      qtyFlags={qtyFlags.byLocation.get(loc.id) ?? []}
                      headerRight={col ? <HandledCount column={col} /> : undefined}
                      info={col && !q && !reviewing ? <ColumnInfo orderer={ordererFor(loc.id)} /> : undefined}
                    >
                      {flowBody ? renderColumnBody(loc, col) : (<>
                      {/* Saknas idag: leverantörer som brukar beställas den här veckodagen */}
                      {colGaps.length > 0 && (
                        <div className="flex flex-wrap gap-1 px-0.5 -mt-1">
                          {colGaps.map(g => <VendorGapChip key={`gap-${g.vendor}`} gap={g} locationName={loc.name} />)}
                        </div>
                      )}
                      <AnimatePresence mode="popLayout">
                        {colOrders.length === 0 && colGaps.length === 0 ? (
                          <div className="rounded-2xl border-2 border-dashed border-slate-100 dark:border-zinc-800 h-20 flex items-center justify-center">
                            <span className="text-xs text-slate-300 dark:text-zinc-600">{q ? 'Inga träffar' : reviewing ? 'Inget att kolla' : 'No orders'}</span>
                          </div>
                        ) : (
                          colOrders.map(order => {
                            const orderSelectedVendors = new Set(
                              selectedPairs.filter(p => p.orderId === order.id).map(p => p.vendor)
                            )
                            return (
                            <OrderCard
                              key={order.id}
                              order={order}
                              selectedVendors={orderSelectedVendors}
                              onToggle={(vendor) => toggleSelect(order.id, vendor)}
                              showLocation={false}
                              highlight={q}
                              qtyFlags={qtyFlags.byItem}
                              repeats={repeats}
                            />
                            )
                          })
                        )}
                      </AnimatePresence>
                      </>)}
                    </SortableColumn>
                  )
                })}
                {todo && !q && !reviewing && (
                  <NothingToday locations={emptyLocations} expanded={showEmptyColumns} onToggle={() => setShowEmptyColumns(v => !v)} />
                )}
              </div>
            </SortableContext>
          </DndContext>
        </div>
        </>
      )}

      {/* Load more */}
      <div className="flex justify-center pt-2 pb-4">
        <button
          onClick={() => setDaysBack(d => d + 8)}
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium text-slate-500 dark:text-zinc-400 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200 transition-colors shadow-sm"
        >
          Visa fler — visar {daysBack} dagar tillbaka
        </button>
      </div>

      {/* Floating action bar */}
      <AnimatePresence>
        {selected.size > 0 && (
          <motion.div
            initial={{ y: 100, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 100, opacity: 0 }}
            transition={{ type: 'spring', damping: 20, stiffness: 260 }}
            className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-4 right-4 max-w-lg mx-auto bg-slate-900 dark:bg-zinc-800 rounded-2xl px-4 py-3 flex items-center gap-2 shadow-2xl z-40"
          >
            <span className="text-white text-sm font-medium flex-1">{selected.size} vendor card{selected.size !== 1 ? 's' : ''} selected</span>
            {batchNotifiableVendors.length > 0 && (
              <button
                onClick={() => setShowBatchNotify(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 transition-colors"
              >
                <Bell size={13} /> Notify
              </button>
            )}
            {canMerge && (
              <button
                onClick={() => sameLocation ? handleMerge() : setShowMergePicker(true)}
                disabled={mergeOrders.isPending}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 text-xs font-medium hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors"
              >
                <GitMerge size={13} /> Merge
              </button>
            )}
            {vendorMergeOrder && (
              <button
                onClick={() => setShowVendorMergePicker(true)}
                disabled={mergeVendorCards.isPending}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 text-xs font-medium hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors"
              >
                <GitMerge size={13} /> Merge
              </button>
            )}
            <button onClick={clearSelection} className="p-1.5 rounded-xl text-slate-400 dark:text-zinc-500 hover:text-white transition-colors">
              <X size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Papperskorg — borttagna ordrar med återställning */}
      <Modal open={showTrash} onClose={() => setShowTrash(false)} title="Borttagna ordrar" maxWidth="max-w-xl">
        {trashLoading ? (
          <div className="flex justify-center py-8"><Spinner size={24} /></div>
        ) : trashError ? (
          <p className="text-sm text-red-600 dark:text-red-400">{trashError instanceof Error ? trashError.message : 'Kunde inte hämta borttagna ordrar'}</p>
        ) : !deletedOrders?.length ? (
          <p className="text-sm text-slate-400 dark:text-zinc-500 py-4 text-center">Inga borttagna ordrar.</p>
        ) : (
          <div className="space-y-2 max-h-[60vh] overflow-y-auto -mx-1 px-1">
            {deletedOrders.map(o => (
              <div key={o.id} className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-zinc-800 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-800 dark:text-zinc-200 truncate">
                    {o.location?.name ?? 'Okänd butik'}
                    <span className="text-slate-400 dark:text-zinc-500 font-normal"> · {o.employee?.name ?? 'Okänd'}</span>
                  </p>
                  <p className="text-xs text-slate-400 dark:text-zinc-500 tabular-nums">
                    {o.no_order_vendor ? `Ingen ${o.no_order_vendor}-beställning` : `${o.items.length} varor`} · lagd {formatStamp(o.created_at)} · borttagen {formatStamp(o.deleted_at)}
                  </p>
                </div>
                <button
                  onClick={() => handleRestore(o.id)}
                  disabled={restoreOrder.isPending}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 dark:bg-zinc-800 text-white text-xs font-medium hover:bg-slate-700 dark:hover:bg-zinc-700 disabled:opacity-50 transition-colors shrink-0"
                >
                  <Undo2 size={12} />
                  Återställ
                </button>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Merge target picker — choose which location receives the merged order */}
      <AnimatePresence>
        {showMergePicker && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
            onClick={() => setShowMergePicker(false)}
          >
            <motion.div
              initial={{ scale: 0.95, y: 10 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 10 }}
              className="bg-white dark:bg-zinc-900 rounded-2xl shadow-xl p-5 w-80"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold text-slate-900 dark:text-zinc-100 text-sm">Vem ska få den nya ordern?</h3>
                <button onClick={() => setShowMergePicker(false)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800">
                  <X size={15} className="text-slate-400 dark:text-zinc-500" />
                </button>
              </div>
              <div className="space-y-1.5">
                {selectedLocations.map(loc => (
                  <button
                    key={loc.id}
                    onClick={() => handleMerge(loc.id)}
                    disabled={mergeOrders.isPending}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 text-sm font-medium text-slate-700 dark:text-zinc-200 hover:border-indigo-300 dark:hover:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-950 disabled:opacity-50 transition-colors text-left"
                  >
                    <GitMerge size={14} className="text-indigo-500 dark:text-indigo-400 shrink-0" />
                    {loc.name}
                  </button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Vendor-card merge picker — choose which vendor card keeps the items */}
      <AnimatePresence>
        {showVendorMergePicker && vendorMergeOrder && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
            onClick={() => setShowVendorMergePicker(false)}
          >
            <motion.div
              initial={{ scale: 0.95, y: 10 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 10 }}
              className="bg-white dark:bg-zinc-900 rounded-2xl shadow-xl p-5 w-80"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-1">
                <h3 className="font-semibold text-slate-900 dark:text-zinc-100 text-sm">Vilket kort ska behålla varorna?</h3>
                <button onClick={() => setShowVendorMergePicker(false)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800">
                  <X size={15} className="text-slate-400 dark:text-zinc-500" />
                </button>
              </div>
              <p className="text-xs text-slate-400 dark:text-zinc-500 mb-3">Övriga valda kort flyttas till den leverantören.</p>
              <div className="space-y-1.5">
                {vendorMergeVendors.map(v => (
                  <button
                    key={v}
                    onClick={() => handleVendorMerge(v)}
                    disabled={mergeVendorCards.isPending}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 text-sm font-medium text-slate-700 dark:text-zinc-200 hover:border-indigo-300 dark:hover:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-950 disabled:opacity-50 transition-colors text-left"
                  >
                    <GitMerge size={14} className="text-indigo-500 dark:text-indigo-400 shrink-0" />
                    {v}
                  </button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Express modal — samma stil som batch notify */}
      <AnimatePresence>
        {expressModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center p-4 bg-black/40 backdrop-blur-sm"
            onClick={() => setExpressModalVendor(null)}
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="bg-white dark:bg-zinc-900 rounded-2xl p-5 w-full max-w-sm shadow-2xl space-y-3 max-h-[80vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-900 dark:text-zinc-100">Express order</p>
                  <p className="text-xs text-slate-400 dark:text-zinc-500 mt-0.5">Alla väntande varor</p>
                </div>
                <button onClick={() => setExpressModalVendor(null)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">
                  <X size={16} className="text-slate-400 dark:text-zinc-500" />
                </button>
              </div>
              <div className="border border-slate-100 dark:border-zinc-800 rounded-xl p-3 space-y-2">
                <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">{expressModal.name}</p>
                <div className="text-xs text-slate-400 dark:text-zinc-500 space-y-2">
                  {expressModal.locations.map(({ loc, items }) => (
                    <div key={loc}>
                      <p className="font-medium text-slate-500 dark:text-zinc-400">{loc}</p>
                      {items.map(i => (
                        <p key={i.product}>{i.product}: {i.quantity} {i.unit}</p>
                      ))}
                    </div>
                  ))}
                </div>
                {expressModal.noOrderLocations.length > 0 && (
                  <div className="flex items-start gap-1.5 rounded-lg bg-slate-50 dark:bg-zinc-800 px-2.5 py-2 text-xs text-slate-500 dark:text-zinc-400">
                    <Ban size={12} className="mt-0.5 shrink-0" />
                    <span>Ingen beställning idag: <span className="font-medium text-slate-700 dark:text-zinc-200">{expressModal.noOrderLocations.join(', ')}</span></span>
                  </div>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <VendorContactButtons
                    variant="modal"
                    vendorName={expressModal.name}
                    contacts={expressModal.contacts}
                    body={buildBatchBody(expressModal)}
                    subject={`Order – ${expressModal.name}`}
                    locations={expressModal.locations.map(l => l.loc)}
                    orderIds={[...(expressData.orderIdsByVendor.get(expressModal.name) ?? [])]}
                    beforeSend={() => {
                      const ids = expressData.orderIdsByVendor.get(expressModal.name) ?? new Set<string>()
                      return confirmQtyFlags(qtyFlags.flags.filter(f => f.vendor === expressModal.name && ids.has(f.orderId)), expressModal.name)
                    }}
                    onSent={async () => {
                      await markVendorDoneAcrossOrders(
                        expressModal.name,
                        [...(expressData.orderIdsByVendor.get(expressModal.name) ?? [])],
                      )
                      setExpressModalVendor(null)
                    }}
                  />
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Dagens flöde: vy per leverantör — status per butik, sammanställda rader och utskick */}
      {overview && (
        <VendorView
          vendor={vendorViewData?.name ?? null}
          onClose={() => setVendorView(null)}
          dayLabel={new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', weekday: 'long', day: 'numeric', month: 'short' }).format(now)}
          stores={vendorViewData?.stores ?? []}
          locations={vendorViewData?.locations ?? []}
          storeItems={vendorViewData?.storeItems ?? new Map()}
          contacts={vendorViewData?.contacts ?? []}
          body={vendorViewData?.body ?? ''}
          orderIds={vendorViewData?.orderIds ?? []}
          beforeSend={() => {
            if (!vendorViewData) return Promise.resolve(false)
            const ids = new Set(vendorViewData.orderIds)
            return confirmQtyFlags(qtyFlags.flags.filter(f => f.vendor === vendorViewData.name && ids.has(f.orderId)), vendorViewData.name)
          }}
          onSent={async () => {
            if (!vendorViewData) return
            await markVendorDoneAcrossOrders(vendorViewData.name, vendorViewData.orderIds)
            setVendorView(null)
          }}
          sendNote={vendorSendNote(vendorViewData?.name ?? '')}
        />
      )}

      {/* Batch notify modal */}
      <AnimatePresence>
        {showBatchNotify && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center p-4 bg-black/40 backdrop-blur-sm"
            onClick={() => setShowBatchNotify(false)}
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="bg-white dark:bg-zinc-900 rounded-2xl p-5 w-full max-w-sm shadow-2xl space-y-3"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-900 dark:text-zinc-100">Notify vendors</p>
                  <p className="text-xs text-slate-400 dark:text-zinc-500 mt-0.5">{selected.size} orders combined</p>
                </div>
                <button onClick={() => setShowBatchNotify(false)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">
                  <X size={16} className="text-slate-400 dark:text-zinc-500" />
                </button>
              </div>
              <div className="space-y-2">
                {batchNotifiableVendors.map(v => (
                  <div key={v.name} className="border border-slate-100 dark:border-zinc-800 rounded-xl p-3 space-y-2">
                    <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">{v.name}</p>
                    <div className="text-xs text-slate-400 dark:text-zinc-500 space-y-2">
                      {v.locations.map(({ loc, items }) => (
                        <div key={loc}>
                          <p className="font-medium text-slate-500 dark:text-zinc-400">{loc}</p>
                          {items.map(i => (
                            <p key={i.product}>{i.product}: {i.quantity} {i.unit}</p>
                          ))}
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <VendorContactButtons
                        variant="modal"
                        vendorName={v.name}
                        contacts={v.contacts}
                        body={buildBatchBody(v)}
                        subject={`Order – ${v.name}`}
                        locations={v.locations.map(l => l.loc)}
                        orderIds={selectedPairs.filter(p => p.vendor === v.name).map(p => p.orderId)}
                        beforeSend={() => confirmQtyFlags(
                          qtyFlags.flags.filter(f => f.vendor === v.name && selectedPairs.some(p => p.vendor === v.name && p.orderId === f.orderId)),
                          v.name,
                        )}
                        onSent={async () => { await markVendorDoneAcrossOrders(v.name); setShowBatchNotify(false); clearSelection() }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
