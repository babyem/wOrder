import { useState, useEffect, useRef, forwardRef } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { CheckCircle, RotateCcw, Trash2, FileText, X, Bell, CheckSquare, Square, Loader2, Tag, ShoppingBag, AlertTriangle, AlertCircle, Copy, Ban, MoreHorizontal, ChevronRight, ChevronUp, Plus } from 'lucide-react'
import type { Order, OrderWithDetails } from '../../types'
import { useUpdateOrderStatus, useDeleteOrder, useRestoreOrder, useUpdateOrderItem, useMarkVendorDone, useUpdateAdminNote, useDeleteOrderItems } from '../../hooks/useOrders'
import { useVendors, useUnits } from '../../hooks/useMetadata'
import VendorContactButtons from './VendorContactButtons'
import AddItemModal from './AddItemModal'
import QtyFlagBadge, { QtyFlagPill } from './QtyFlagBadge'
import { confirmQtyFlags } from './qtyFlagUi'
import { worstLevel, type QtyFlag } from '../../lib/qtyAnomaly'
import { vendorContacts } from '../../lib/vendorContacts'
import { formatSplitText } from '../../lib/vendorSplit'
import { sendLocationName } from '../../lib/vendorMerge'
import { orderEmail } from '../../lib/orderEmail'
import SendPill from './flow/SendPill'
import Collapse, { CollapseItem } from '../ui/Collapse'
import SmoothSwap from '../ui/SmoothSwap'
import { MOVE, SMOOTH } from '../../lib/motion'
import { doneText, joinTimes, sendsLater, vendorSendStatus, type CardAutoSend } from '../../lib/autoSendCard'
import { linesText, repeatKey, type Repeat } from '../../lib/repeatOrder'
import { itemMatchesSearch, orderHasItemMatch } from '../../lib/orderSearch'
import { authedFetch } from '../../lib/authedFetch'
import toast from 'react-hot-toast'
import { confirmDialog } from '../../store/confirmStore'
import { startChefsLog, finishChefsLog } from '../../lib/sendLog'
import TingstadReviewDialog, { type TingstadReview, type TingstadReviewAnswer } from './TingstadReviewDialog'

interface Props {
  order: OrderWithDetails
  selectedVendors?: Set<string>   // which vendor cards of this order are selected
  onToggle?: (vendor: string) => void
  showLocation?: boolean          // false when the surrounding column is already the location
  highlight?: string              // normaliserad sökning — matchande rader markeras, hopfälld order vecklas ut
  qtyFlags?: Map<string, QtyFlag> // "Ovanligt antal" per orderrad (useQtyFlags)
  autoSend?: CardAutoSend         // automatiskt utskick (fas 4): plan eller resultat för ordern
  repeats?: Map<string, Repeat>   // varor som butiken redan fått skickade samma dag (findRepeats)
}

interface TingstadList {
  url: string
  name: string
  added: number
  failed: string[]
  usedAlt: string[]
  account?: string
  cartUrl?: string            // listan med shopAll=true — Tingstad lägger allt i varukorgen
  checkoutUrl?: string
  carted?: boolean            // länken ovan är redan öppnad (öppnas den igen dubblas varukorgen)
  address?: TingstadAddress | null
  addresses?: TingstadAddress[] // val när butikens adress inte kunde räknas ut
}

interface TingstadPreview {
  ok?: boolean
  error?: string
  account?: string
  added?: { index?: number; name: string; artnr: string; quantity: number; usedAlt: boolean; warning?: string | null }[]
  failed?: { index?: number; name: string; artnr: string | null; quantity?: number; reason: string; suggestedQuantity?: number | null }[]
  address?: TingstadAddress | null
  addresses?: TingstadAddress[]
  summary?: { lines: { label: string; amount: number }[]; total: number | null }
  problems?: string[]
  placed?: boolean | null
  orderNumber?: string | null
  payment?: TingstadPaymentPage | null
  knownOrders?: string[] | null
  since?: string
  paid?: boolean
}

// En kortorder som väntar på betalning. knownOrders = Tingstads orderlista före
// beställningen; en order som inte finns där är beviset på att betalningen gått igenom.
type TingstadPending = TingstadPaymentPage & { total: number; knownOrders?: string[] | null; since?: string }

// Tingstads betalleverantörs sida för en kortorder: en länk, eller ett formulär att posta.
interface TingstadPaymentPage {
  url?: string
  form?: { action: string; fields: [string, string][] }
}

const formatSek = (amount: number) =>
  `${amount.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr`

interface TingstadAddress {
  id: string
  label: string
  detail: string
}

interface TingstadListResponse {
  ok?: boolean
  error?: string
  url?: string | null
  listName?: string
  account?: string
  cartUrl?: string
  checkoutUrl?: string
  address?: TingstadAddress | null
  addresses?: TingstadAddress[]
  added?: { name: string; artnr: string; quantity: number; usedAlt: boolean }[]
  failed?: { name: string; artnr: string | null; reason: string }[]
}

// Coarse pointer / no hover: phones and tablets. Double-click is unreliable there.
const isTouch = typeof window !== 'undefined' && window.matchMedia('(hover: none)').matches

type DropPos = { top?: number; bottom?: number; left: number }
// Anchor a fixed-position dropdown to where the user clicked/tapped. Pointer
// coordinates are true viewport pixels even inside a CSS-zoomed container,
// unlike getBoundingClientRect (Safari returns unzoomed values there).
function dropPosFromEvent(e: React.MouseEvent, width: number, height: number): DropPos {
  const rect = e.currentTarget.getBoundingClientRect()
  const x = e.clientX || rect.right
  const y = e.clientY || rect.bottom
  const goUp = y + height + 8 > window.innerHeight
  const left = Math.max(4, Math.min(x - width / 2, window.innerWidth - width - 4))
  return goUp ? { bottom: window.innerHeight - y + 8, left } : { top: y + 8, left }
}

// forwardRef: the column's <AnimatePresence mode="popLayout"> needs a DOM ref on each card
// to pop it out of flow and run the exit animation. Without it a deleted card stayed on screen.
const OrderCard = forwardRef<HTMLDivElement, Props>(function OrderCard({ order, selectedVendors, onToggle, showLocation = true, highlight = '', qtyFlags, autoSend, repeats }, ref) {
  const updateStatus = useUpdateOrderStatus()
  const deleteOrder = useDeleteOrder()
  const restoreOrder = useRestoreOrder()
  const updateAdminNote = useUpdateAdminNote()
  const { data: vendorList } = useVendors()
  const updateOrderItem = useUpdateOrderItem()
  const markVendorDoneMutation = useMarkVendorDone()
  const deleteItems = useDeleteOrderItems()
  const [showNotifyVendor, setShowNotifyVendor] = useState<string | null>(null)
  const [hovered, setHovered] = useState(false)
  const [actionsPinned, setActionsPinned] = useState(false)
  // Leverantörer på kortet vars knappar (eller rader, om den är klar) är utfällda
  const [openVendors, setOpenVendors] = useState<ReadonlySet<string>>(new Set())
  const toggleVendor = (vendor: string) => setOpenVendors(prev => {
    const next = new Set(prev)
    if (!next.delete(vendor)) next.add(vendor)
    return next
  })
  const closeVendor = (vendor: string) => setOpenVendors(prev => {
    const next = new Set(prev)
    return next.delete(vendor) ? next : prev
  })
  const toggleNotify = (vendor: string) => setShowNotifyVendor(prev => prev === vendor ? null : vendor)
  const [editingNote, setEditingNote] = useState(false)
  const [noteVal, setNoteVal] = useState(order.admin_note ?? '')
  const [celebrate, setCelebrate] = useState(false)
  // Klara ordrar visas som en rad; tryck vecklar ut hela kortet
  const [expanded, setExpanded] = useState(false)
  // Modal för att lägga till en produkt i ordern (bara pending)
  const [adding, setAdding] = useState(false)

  const triggerCelebrate = () => {
    setCelebrate(true)
    setTimeout(() => setCelebrate(false), 800)
  }

  const saveNote = () => {
    const trimmed = noteVal.trim()
    const newVal = trimmed || null
    if (newVal !== order.admin_note) {
      updateAdminNote.mutate({ id: order.id, admin_note: newVal })
    }
    setEditingNote(false)
  }

  // Derived from server state — persists globally and syncs across users via Realtime
  const doneVendors = new Set(order.done_vendors ?? [])

  const markVendorDone = (vendor: string, done: boolean, allVendors?: string[]) => {
    const next = new Set(doneVendors)
    done ? next.add(vendor) : next.delete(vendor)
    markVendorDoneMutation.mutate({ id: order.id, done_vendors: [...next] })
    // Auto-complete order when every vendor is done
    if (done && allVendors && allVendors.every(v => next.has(v)) && order.status === 'pending') {
      updateStatus.mutateAsync({ id: order.id, status: 'done' })
    }
  }
  const [editingVendorItem, setEditingVendorItem] = useState<string | null>(null)
  const [editingVendorCard, setEditingVendorCard] = useState<string | null>(null)
  const [vendorCardDropPos, setVendorCardDropPos] = useState<DropPos>({ left: 0 })
  const [editingQtyItem, setEditingQtyItem] = useState<string | null>(null)
  const [qtyDraft, setQtyDraft] = useState('')
  const [sendingChefs, setSendingChefs] = useState(false)
  const [sendingTingstad, setSendingTingstad] = useState(false)
  // Inköpslistan som skapats på Tingstad för den här ordern (sparas per enhet)
  const [tingstadList, setTingstadListState] = useState<TingstadList | null>(() => {
    try { return JSON.parse(localStorage.getItem(`tingstad_list_${order.id}`) ?? 'null') as TingstadList | null }
    catch { return null }
  })
  const setTingstadList = (list: TingstadList | null) => {
    setTingstadListState(list)
    if (list) localStorage.setItem(`tingstad_list_${order.id}`, JSON.stringify(list))
    else localStorage.removeItem(`tingstad_list_${order.id}`)
  }
  const [chefsStatus, setChefsStatus] = useState<null | 'pending' | 'failed'>(
    () => (localStorage.getItem(`chefs_status_${order.id}`) as null | 'pending' | 'failed') ?? null
  )
  const chefsOrderFailed = chefsStatus === 'failed'

  const setChefsState = (status: null | 'pending' | 'failed') => {
    setChefsStatus(status)
    if (status === null) localStorage.removeItem(`chefs_status_${order.id}`)
    else localStorage.setItem(`chefs_status_${order.id}`, status)
  }

  // Local state for instant feedback — initialised from server, persisted to DB in background
  const [excluded, setExcluded] = useState<Set<string>>(
    () => new Set(order.items.filter(i => i.notify_excluded).map(i => i.id))
  )
  const [vendorOverrides, setVendorOverrides] = useState<Record<string, string>>(
    () => Object.fromEntries(order.items.filter(i => i.vendor_override).map(i => [i.id, i.vendor_override!]))
  )
  const [unitOverrides, setUnitOverrides] = useState<Record<string, string>>(
    () => Object.fromEntries(order.items.filter(i => i.unit_override).map(i => [i.id, i.unit_override!]))
  )
  // Sync local override state when the server row changes (e.g. after a vendor-card merge from OrdersPage)
  useEffect(() => {
    setVendorOverrides(Object.fromEntries(order.items.filter(i => i.vendor_override).map(i => [i.id, i.vendor_override!])))
    setExcluded(new Set(order.items.filter(i => i.notify_excluded).map(i => i.id)))
  }, [order.items])
  const [editingUnitItem, setEditingUnitItem] = useState<string | null>(null)
  const [unitDropPos, setUnitDropPos] = useState<Record<string, DropPos>>({})
  const [vendorDropPos, setVendorDropPos] = useState<Record<string, DropPos>>({})
  const longPress = useRef<ReturnType<typeof setTimeout> | null>(null)

  const { data: unitList } = useUnits()
  const vendorMap = Object.fromEntries((vendorList ?? []).map(v => [v.name, v]))

  const effectiveVendor = (item: typeof order.items[0]) =>
    vendorOverrides[item.id] ?? item.product?.vendor ?? '—'

  const effectiveUnit = (item: typeof order.items[0]) =>
    unitOverrides[item.id] ?? item.product?.unit ?? ''

  const isExcluded = (itemId: string) => excluded.has(itemId)

  const orderVendors = [
    ...new Set(order.items.map(i => effectiveVendor(i)).filter(v => v !== '—'))
  ].map(vName => {
    const meta = vendorMap[vName]
    return { name: vName, contacts: vendorContacts(meta) }
  })

  // Butiken som leverantören känner den (Kho: Lets Grab → Woso Triangeln), se vendorMerge.js
  const sendLocation = (vendorName: string) => sendLocationName(vendorName, order.location?.name ?? '')

  const copyVendor = (vendorName: string) => {
    const items = order.items.filter(i => effectiveVendor(i) === vendorName && !isExcluded(i.id))
    const text = formatSplitText(vendorMap[vendorName]?.split_rules, sendLocation(vendorName), items, i => {
      const unit = effectiveUnit(i)
      return `${i.product?.name ?? '?'}: ${i.quantity}${unit ? ` ${unit}` : ''}`
    })
    navigator.clipboard.writeText(text)
      .then(() => toast.success(`${vendorName} kopierad`))
      .catch(() => toast.error('Kunde inte kopiera'))
  }

  // Samma text som det automatiska utskicket skickar (src/lib/orderEmail.ts), med kortets egna val
  const cardEmail = (vendorName: string) => orderEmail(order.location?.name ?? '', vendorName, order.items, vendorMap[vendorName], {
    vendorOf: effectiveVendor,
    unitOf: effectiveUnit,
    excluded: i => isExcluded(i.id),
  })

  const toggleExclude = (item: typeof order.items[0]) => {
    const next = !excluded.has(item.id)
    setExcluded(prev => { const s = new Set(prev); next ? s.add(item.id) : s.delete(item.id); return s })
    updateOrderItem.mutate({ id: item.id, notify_excluded: next })
  }

  const setItemVendor = (item: typeof order.items[0], vendor: string) => {
    const override = vendor === item.product?.vendor ? null : vendor
    setVendorOverrides(prev => {
      const next = { ...prev }
      if (override === null) delete next[item.id]
      else next[item.id] = vendor
      return next
    })
    updateOrderItem.mutate({ id: item.id, vendor_override: override })
    setEditingVendorItem(null)
  }

  // Byt leverantör på ett helt leverantörskort — alla rader i sektionen flyttas
  const setCardVendor = (from: string, to: string) => {
    setEditingVendorCard(null)
    if (from === to) return
    const items = order.items.filter(i => effectiveVendor(i) === from)
    setVendorOverrides(prev => {
      const next = { ...prev }
      for (const item of items) {
        if (to === item.product?.vendor) delete next[item.id]
        else next[item.id] = to
      }
      return next
    })
    for (const item of items) {
      updateOrderItem.mutate({ id: item.id, vendor_override: to === item.product?.vendor ? null : to })
    }
    toast.success(`${from} → ${to}`)
  }

  const handleComplete = async () => {
    const prevDoneVendors = order.done_vendors ?? []
    try {
      await updateStatus.mutateAsync({ id: order.id, status: 'done' })
      toast.success(t => (
        <span className="flex items-center gap-3">
          Order klar
          <button
            onClick={async () => {
              toast.dismiss(t.id)
              await updateStatus.mutateAsync({ id: order.id, status: 'pending' })
              markVendorDoneMutation.mutate({ id: order.id, done_vendors: prevDoneVendors })
            }}
            className="px-2 py-0.5 rounded-lg bg-slate-800 dark:bg-zinc-800 text-white text-xs font-medium hover:bg-slate-700 dark:hover:bg-zinc-700"
          >
            Ångra
          </button>
        </span>
      ), { duration: 5000 })
      if (orderVendors.length > 0) setShowNotifyVendor(orderVendors[0].name)
    } catch {
      toast.error('Failed to update order')
    }
  }

  const markAllVendorsDone = (allVendors: string[]) => {
    markVendorDoneMutation.mutate({ id: order.id, done_vendors: allVendors })
  }

  // Stoppa: ordern blir grå ("ingen beställning") men ligger kvar på tavlan
  const handleStop = async () => {
    try {
      await updateStatus.mutateAsync({ id: order.id, status: 'stopped' })
      toast.success(t => (
        <span className="flex items-center gap-3">
          Order stoppad — ingen beställning
          <button
            onClick={async () => {
              toast.dismiss(t.id)
              await updateStatus.mutateAsync({ id: order.id, status: 'pending' })
            }}
            className="px-2 py-0.5 rounded-lg bg-slate-800 dark:bg-zinc-800 text-white text-xs font-medium hover:bg-slate-700 dark:hover:bg-zinc-700"
          >
            Ångra
          </button>
        </span>
      ), { duration: 5000 })
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      toast.error(msg.includes('status') ? 'Kör migration 029 i Supabase SQL editor' : 'Failed to update order')
    }
  }

  const handleReopen = async () => {
    try {
      await updateStatus.mutateAsync({ id: order.id, status: 'pending' })
      toast.success('Order reopened')
    } catch {
      toast.error('Failed to update order')
    }
  }

  // Ta bort en hel leverantörs del av en order (bara i flerleverantörsordrar)
  const removeVendor = async (vendor: string, items: typeof order.items) => {
    const ok = await confirmDialog({
      title: `Ta bort ${vendor} från ordern?`,
      message: `${items.length} rader försvinner. Går inte att ångra.`,
      confirmLabel: 'Ta bort',
      danger: true,
    })
    if (!ok) return
    try {
      await deleteItems.mutateAsync(items.map(i => i.id))
      toast.success(`${vendor} borttagen från ordern`)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const handleDelete = async () => {
    try {
      await deleteOrder.mutateAsync(order.id)
      toast.success(t => (
        <span className="flex items-center gap-3">
          Order borttagen
          <button
            onClick={() => {
              toast.dismiss(t.id)
              restoreOrder.mutate(order.id)
            }}
            className="px-2 py-0.5 rounded-lg bg-slate-800 dark:bg-zinc-800 text-white text-xs font-medium hover:bg-slate-700 dark:hover:bg-zinc-700"
          >
            Ångra
          </button>
        </span>
      ), { duration: 8000 })
    } catch (err) {
      toast.error(`Kunde inte ta bort ordern: ${err instanceof Error ? err.message : 'okänt fel'}`)
    }
  }

  const stableItems = [...order.items].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

  // "Ovanligt antal" — en varning per produkt även om den ligger på flera rader
  const flagsFor = (items: typeof order.items): QtyFlag[] => {
    const seen = new Map<string, QtyFlag>()
    for (const i of items) {
      const f = qtyFlags?.get(i.id)
      if (f) seen.set(f.key, f)
    }
    return [...seen.values()]
  }
  const orderFlags = order.status === 'pending' ? flagsFor(order.items) : []
  const flagLevel = worstLevel(orderFlags)

  const isChefsVendor = (v: string) =>
    v.toLowerCase().replace(/[\s-]/g, '').includes('chefsculinar')

  // Only items whose EFFECTIVE vendor name contains "chefsculinar" — ignores overridden items
  const chefsItems = stableItems.filter(i =>
    i.product?.chefsculinar_id && isChefsVendor(effectiveVendor(i))
  )
  const chefsVendorName = chefsItems.length > 0 ? effectiveVendor(chefsItems[0]) : null

  const handleSendToChefs = async () => {
    const webhookUrl = import.meta.env.VITE_N8N_CHEFSCULINAR_WEBHOOK
    if (!webhookUrl) { toast.error('Webhook URL saknas'); return }
    if (!order.location?.chefsculinar_customer_id) {
      toast.error(`ChefsCulinar-kundnummer saknas för ${order.location?.name ?? 'butiken'} — lägg till det under Butiker`)
      return
    }
    if (chefsVendorName && !await confirmQtyFlags(flagsFor(stableItems.filter(i => effectiveVendor(i) === chefsVendorName)), chefsVendorName)) return
    const products = chefsItems.filter(i => !isExcluded(i.id)).map(i => ({
      chefsculinar_id: i.product!.chefsculinar_id,
      quantity: i.quantity,
      unit: i.product!.chefsculinar_unit ?? 'st',
      unit_qty: i.product!.chefsculinar_unit_qty ?? 1,
    }))
    if (products.length === 0) { toast.error('Inga ChefsCulinar-artiklar i ordern'); return }
    // Det automatiska utskicket fick inget tydligt svar: ordern kan redan ligga hos dem
    if (autoSend?.results.some(r => r.channel === 'chefs' && r.status === 'sending') && !await confirmDialog({
      title: 'Ordern kan redan vara lagd',
      message: 'Det automatiska utskicket fick inget tydligt svar från Chefs Culinar. Kolla hos dem först, annars kan det bli dubbelt.',
      confirmLabel: 'Beställ ändå',
    })) return
    setSendingChefs(true)
    const logId = await startChefsLog({
      vendorName: chefsVendorName!,
      customerId: order.location.chefsculinar_customer_id,
      location: order.location.name,
      orderId: order.id,
      body: chefsItems.filter(i => !isExcluded(i.id))
        .map(i => `${i.product!.name}: ${i.quantity} ${i.product!.chefsculinar_unit ?? 'st'} · art.nr ${i.product!.chefsculinar_id}`).join('\n'),
    })
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 30_000)
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location_id: order.location_id,
          location_name: order.location?.name ?? '',
          customer_id: order.location?.chefsculinar_customer_id ?? null,
          products,
        }),
        signal: controller.signal,
      })
      clearTimeout(timeout)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)

      // Check response body for error fields even on 200
      let body: unknown
      try { body = await res.clone().json() } catch { /* not JSON, ignore */ }
      if (body && typeof body === 'object' && ('error' in body || 'success' in body && !(body as Record<string, unknown>).success)) {
        throw new Error(String((body as Record<string, unknown>).error ?? 'Webhook reported failure'))
      }

      // n8n may wrap response as [{json:{...}}], [{OrderNumber,...}], or {OrderNumber,...}
      const unwrap = (v: unknown): Record<string, unknown> | null => {
        if (!v || typeof v !== 'object') return null
        const arr = Array.isArray(v) ? v[0] : v
        if (!arr || typeof arr !== 'object') return null
        const rec = arr as Record<string, unknown>
        return (rec.json && typeof rec.json === 'object') ? rec.json as Record<string, unknown> : rec
      }
      const b = unwrap(body)
      const orderNum = b?.OrderNumber
      const orderTotal = b?.Total
      if (orderNum) {
        setChefsState(null)
        void finishChefsLog(logId, { subject: `Order #${orderNum}${orderTotal ? ` · ${orderTotal} kr` : ''}` })
        if (chefsVendorName) markVendorDone(chefsVendorName, true, allVendorNames)
        toast.success(`✓ Order #${orderNum} bekräftad${orderTotal ? ` — ${orderTotal} SEK` : ''}`, { duration: 6000 })
      } else {
        setChefsState('failed')
        void finishChefsLog(logId, { error: 'Oklart om ordern är lagd. Inget ordernummer i svaret.' })
        toast.error('Inget ordernummer — kontrollera ChefsCulinar')
      }
    } catch (err) {
      clearTimeout(timeout)
      const msg = err instanceof Error
        ? (err.name === 'AbortError' ? 'Timeout — inget svar från ChefsCulinar' : err.message)
        : String(err)
      setChefsState('failed')
      void finishChefsLog(logId, { error: msg })
      toast.error(`Misslyckades: ${msg}`)
    } finally {
      setSendingChefs(false)
    }
  }

  // "Skicka nu" i stället för att vänta på utskickstiden: välj kontaktväg. Chefs Culinar har ingen
  // att välja: där läggs ordern direkt, så frågan ställs först.
  const sendNow = async (vendor: string) => {
    if (vendor !== chefsVendorName) { toggleNotify(vendor); return }
    const ok = await confirmDialog({
      title: 'Beställa från Chefs Culinar nu?',
      message: `Ordern läggs direkt på kundnumret för ${order.location?.name ?? 'butiken'}.`,
      confirmLabel: 'Beställ nu',
    })
    if (ok) await handleSendToChefs()
  }

  // ── Tingstad: inköpslista skapas server-side på butikens Tingstad-konto ──
  const isTingstadVendor = (v: string) => v.toLowerCase().includes('tingstad')
  const tingstadItems = stableItems.filter(i =>
    (i.product?.tingstad_id || i.product?.tingstad_alt_id) && isTingstadVendor(effectiveVendor(i))
  )
  const tingstadVendorName = tingstadItems.length > 0 ? effectiveVendor(tingstadItems[0]) : null

  // Varukorgen hos Tingstad är bunden till webbläsarsessionen, men inköpslistor är
  // bundna till kontot. /api/tingstad-list loggar in och skapar listan i bakgrunden;
  // användaren öppnar listan, köper allt och väljer leveransadress i Tingstads kassa.
  // Vald leveransadress per butik minns vi på enheten, för konton där butikens namn
  // inte går att känna igen bland Tingstad-kontots adresser.
  const tingstadAddressKey = `tingstad_address_${order.location_id}`
  const [settingTingstadAddress, setSettingTingstadAddress] = useState(false)

  const handlePickTingstadAddress = async (address: TingstadAddress) => {
    if (!tingstadList) return
    setSettingTingstadAddress(true)
    try {
      const res = await authedFetch('/api/tingstad-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'address',
          location_id: order.location_id,
          location_name: order.location?.name ?? '',
          address_id: address.id,
        }),
      })
      const body = await res.json().catch(() => null) as TingstadListResponse | null
      if (!res.ok || !body?.ok || !body.address) throw new Error(body?.error ?? `HTTP ${res.status}`)
      localStorage.setItem(tingstadAddressKey, body.address.id)
      setTingstadList({ ...tingstadList, address: body.address, addresses: [] })
      toast.success(`✓ Leveransadress: ${body.address.label}`)
    } catch (err) {
      toast.error(`Tingstad: ${err instanceof Error ? err.message : String(err)}`, { duration: 8000 })
    } finally {
      setSettingTingstadAddress(false)
    }
  }

  // ── Tingstad: beställ direkt på faktura ──
  // Servern bygger ordern i en egen Tingstad-session (varukorg + leveransadress),
  // vi visar summan och lägger ordern först när användaren bekräftat.
  const [orderingTingstad, setOrderingTingstad] = useState(false)
  // Bekräftelserutan före en Tingstad-order; `answer` löser ut väntan i handleOrderTingstad.
  const [tingstadReview, setTingstadReview] = useState<{ review: TingstadReview; answer: (ok: TingstadReviewAnswer) => void } | null>(null)
  const reviewTingstadOrder = (review: TingstadReview) => new Promise<TingstadReviewAnswer>(resolve => {
    setTingstadReview({ review, answer: ok => { setTingstadReview(null); resolve(ok) } })
  })
  const [tingstadAddressChoices, setTingstadAddressChoices] = useState<TingstadAddress[] | null>(null)
  // Ordern skickades men Tingstad gick inte att läsa av efteråt: får inte skickas igen på måfå.
  const [tingstadUnsure, setTingstadUnsureState] = useState(() => localStorage.getItem(`tingstad_unsure_${order.id}`) === '1')
  const setTingstadUnsure = (unsure: boolean) => {
    setTingstadUnsureState(unsure)
    if (unsure) localStorage.setItem(`tingstad_unsure_${order.id}`, '1')
    else localStorage.removeItem(`tingstad_unsure_${order.id}`)
  }

  // Kortorder som väntar på betalning hos Tingstads betalleverantör
  const [tingstadPayment, setTingstadPaymentState] = useState<TingstadPending | null>(() => {
    try { return JSON.parse(localStorage.getItem(`tingstad_payment_${order.id}`) ?? 'null') as TingstadPending | null }
    catch { return null }
  })
  const setTingstadPayment = (payment: TingstadPending | null) => {
    setTingstadPaymentState(payment)
    if (payment) localStorage.setItem(`tingstad_payment_${order.id}`, JSON.stringify(payment))
    else localStorage.removeItem(`tingstad_payment_${order.id}`)
  }
  const [tingstadPayKind, setTingstadPayKind] = useState<'invoice' | 'card'>('invoice')

  const tingstadProducts = () => tingstadItems
    .filter(i => !isExcluded(i.id))
    .map(i => ({
      tingstad_id: i.product!.tingstad_id ?? null,
      tingstad_alt_id: i.product!.tingstad_alt_id ?? null,
      name: i.product!.name,
      quantity: i.quantity,
    }))

  const callTingstad = async (payload: Record<string, unknown>) => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 60_000)
    try {
      const res = await authedFetch('/api/tingstad-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location_id: order.location_id,
          location_name: order.location?.name ?? '',
          address_id: localStorage.getItem(tingstadAddressKey) ?? undefined,
          ...payload,
        }),
        signal: controller.signal,
      })
      const body = await res.json().catch(() => null) as TingstadPreview | null
      return { res, body }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw new Error('Timeout — inget svar från Tingstad')
      throw err
    } finally {
      clearTimeout(timeout)
    }
  }

  // Fråga Tingstad om kortordern är betald. Betald = ny order i deras orderlista.
  const [checkingTingstad, setCheckingTingstad] = useState(false)
  const checkTingstadPayment = async (manual: boolean) => {
    const pending = tingstadPayment
    if (!pending?.knownOrders || checkingTingstad) return
    setCheckingTingstad(true)
    try {
      const { res, body } = await callTingstad({ action: 'check', known_orders: pending.knownOrders, since: pending.since })
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? `HTTP ${res.status}`)
      if (body.paid) {
        setTingstadPayment(null)
        setTingstadList(null)
        if (tingstadVendorName) markVendorDone(tingstadVendorName, true, allVendorNames)
        toast.success(`✓ Betalt — Tingstad-order ${body.orderNumber ?? ''} lagd`.replace('  ', ' '), { duration: 8000 })
      } else if (manual) {
        toast('Ingen betald order hos Tingstad än', { duration: 5000 })
      }
    } catch (err) {
      if (manual) toast.error(`Tingstad: ${err instanceof Error ? err.message : String(err)}`, { duration: 8000 })
    } finally {
      setCheckingTingstad(false)
    }
  }
  // Kolla själv när användaren kommer tillbaka från betalsidan, och några gånger till.
  const checkTingstadRef = useRef(checkTingstadPayment)
  checkTingstadRef.current = checkTingstadPayment
  const awaitingTingstad = !!tingstadPayment?.knownOrders
  useEffect(() => {
    if (!awaitingTingstad) return
    let tries = 0
    const tick = () => { if (document.visibilityState === 'visible' && tries++ < 12) checkTingstadRef.current(false) }
    const onVisible = () => { if (document.visibilityState === 'visible') checkTingstadRef.current(false) }
    const timer = setInterval(tick, 30_000)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [awaitingTingstad])

  const handleOrderTingstad = async (payment: 'invoice' | 'card', skipQtyCheck = false) => {
    const byCard = payment === 'card'
    setTingstadPayKind(payment)
    if (!skipQtyCheck && tingstadVendorName && !await confirmQtyFlags(flagsFor(stableItems.filter(i => effectiveVendor(i) === tingstadVendorName)), tingstadVendorName)) return
    const ordered = tingstadProducts()
    if (ordered.length === 0) { toast.error('Inga Tingstad-artiklar i ordern'); return }
    setOrderingTingstad(true)
    setTingstadAddressChoices(null)
    try {
      // Antal som ändrats i rutan (helkartong), per plats i listan. Gäller bara Tingstad-ordern.
      const changed = new Map<number, number>()
      let products = ordered
      let added: NonNullable<TingstadPreview['added']> = []
      let total = 0
      for (;;) {
        products = ordered.map((p, i) => (changed.has(i) ? { ...p, quantity: changed.get(i)! } : p))
        const { res, body: preview } = await callTingstad({ action: 'preview', payment, products })
        if (!res.ok || !preview?.ok) throw new Error(preview?.error ?? `HTTP ${res.status}`)

        // Butikens leveransadress gick inte att räkna ut: låt användaren välja en gång.
        if (!preview.address && (preview.addresses?.length ?? 0) > 0) {
          setTingstadAddressChoices(preview.addresses!)
          return
        }
        added = preview.added ?? []
        const failed = preview.failed ?? []
        const blocking = (preview.problems ?? []).filter(p => p !== 'Leveransadress måste väljas')
        // Kom ingen vara med men Tingstad föreslår ett annat antal ska rutan ändå visas.
        const canAdjust = failed.some(f => f.suggestedQuantity != null)
        if ((blocking.length > 0 || preview.summary?.total == null) && !(added.length === 0 && canAdjust)) {
          throw new Error(blocking.join(' · ') || 'Kunde inte läsa ordersumman hos Tingstad')
        }
        total = preview.summary?.total ?? 0
        const original = (index?: number) => (index != null && changed.has(index) ? ordered[index]?.quantity : undefined)

        const answer = await reviewTingstadOrder({
          payment,
          addressLabel: preview.address?.label ?? order.location?.name ?? 'Kontots leveransadress',
          addressDetail: preview.address?.detail,
          total,
          items: [
            ...added.map(a => ({ name: a.name, quantity: a.quantity, artnr: a.artnr, status: a.usedAlt ? 'alt' as const : 'ok' as const, note: a.warning, index: a.index, originalQuantity: original(a.index) })),
            ...failed.map(f => ({ name: f.name, quantity: f.quantity, artnr: f.artnr, status: 'missing' as const, note: f.reason, index: f.index, suggestedQuantity: f.suggestedQuantity })),
          ],
        })
        if (answer === false) return
        if (answer === true) break
        changed.set(answer.index, answer.quantity)
      }

      const { res: orderRes, body: placed } = await callTingstad({
        action: 'order',
        payment,
        products,
        expected_total: total,
        expected_count: added.length,
      })
      if (!orderRes.ok || !placed?.ok) throw new Error(placed?.error ?? `HTTP ${orderRes.status}`)
      if (byCard) {
        if (placed.payment?.url || placed.payment?.form) {
          setTingstadPayment({ ...placed.payment, total, knownOrders: placed.knownOrders, since: placed.since })
          toast.success('Ordern är skickad — öppna betalsidan och betala', { duration: 8000 })
        } else {
          // Ordern gick iväg men Tingstad gav ingen betalsida: kan ligga obetald hos dem.
          setTingstadUnsure(true)
          toast.error('Tingstad gav ingen betalsida — kontrollera hos Tingstad innan du försöker igen', { duration: 12000 })
        }
        return
      }
      if (placed.placed === true) {
        setTingstadUnsure(false)
        setTingstadList(null)
        if (tingstadVendorName) markVendorDone(tingstadVendorName, true, allVendorNames)
        toast.success(placed.orderNumber ? `✓ Tingstad-order ${placed.orderNumber} lagd — ${formatSek(total)}` : `✓ Tingstad-order lagd — ${formatSek(total)}`, { duration: 8000 })
      } else {
        setTingstadUnsure(true)
        toast.error('Oklart om ordern lades — kontrollera hos Tingstad innan du försöker igen', { duration: 12000 })
      }
    } catch (err) {
      toast.error(`Tingstad: ${err instanceof Error ? err.message : String(err)}`, { duration: 10000 })
    } finally {
      setOrderingTingstad(false)
    }
  }

  const handleSendToTingstad = async () => {
    if (tingstadVendorName && !await confirmQtyFlags(flagsFor(stableItems.filter(i => effectiveVendor(i) === tingstadVendorName)), tingstadVendorName)) return
    const products = tingstadItems
      .filter(i => !isExcluded(i.id))
      .map(i => ({
        tingstad_id: i.product!.tingstad_id ?? null,
        tingstad_alt_id: i.product!.tingstad_alt_id ?? null,
        name: i.product!.name,
        quantity: i.quantity,
      }))
    if (products.length === 0) { toast.error('Inga Tingstad-artiklar i ordern'); return }
    setSendingTingstad(true)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 60_000)
    try {
      const res = await authedFetch('/api/tingstad-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location_id: order.location_id,
          location_name: order.location?.name ?? '',
          address_id: localStorage.getItem(tingstadAddressKey) ?? undefined,
          products,
        }),
        signal: controller.signal,
      })
      const body = await res.json().catch(() => null) as TingstadListResponse | null
      if (!res.ok || !body?.ok || !body.url) throw new Error(body?.error ?? `HTTP ${res.status}`)
      const failed = (body.failed ?? []).map(f => f.artnr ? `${f.name} (${f.artnr})` : f.name)
      const usedAlt = (body.added ?? []).filter(a => a.usedAlt).map(a => `${a.name} (${a.artnr})`)
      setTingstadList({
        url: body.url,
        name: body.listName ?? 'wOrder',
        added: body.added?.length ?? 0,
        failed,
        usedAlt,
        account: body.account,
        cartUrl: body.cartUrl,
        checkoutUrl: body.checkoutUrl,
        address: body.address ?? null,
        addresses: body.addresses ?? [],
      })
      if (failed.length > 0) toast.error(`Lista skapad — ${failed.length} ${failed.length === 1 ? 'vara' : 'varor'} kom inte med`, { duration: 8000 })
      else toast.success(`✓ Inköpslista skapad hos Tingstad (${body.added?.length ?? 0} varor)`, { duration: 6000 })
    } catch (err) {
      const msg = err instanceof Error
        ? (err.name === 'AbortError' ? 'Timeout — inget svar från Tingstad' : err.message)
        : String(err)
      toast.error(`Tingstad: ${msg}`, { duration: 8000 })
    } finally {
      clearTimeout(timeout)
      setSendingTingstad(false)
    }
  }

  const isPending = order.status === 'pending'
  const isStopped = order.status === 'stopped'

  // Relative, in Swedish time: "13:06" today, "igår 09:34", otherwise "6 sep."
  const TZ = 'Europe/Stockholm'
  const dayKey = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  const createdAt = new Date(order.created_at)
  const clock = createdAt.toLocaleTimeString('sv-SE', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })
  const createdKey = dayKey(createdAt)
  const time = createdKey === dayKey(new Date()) ? clock
    : createdKey === dayKey(new Date(Date.now() - 86_400_000)) ? `igår ${clock}`
    : createdAt.toLocaleDateString('sv-SE', { timeZone: TZ, day: 'numeric', month: 'short' })
  const locationName = order.location?.name ?? 'Unknown location'
  // Vendor label is noise when the vendor *is* the location and the column already names it
  const showVendorLabel = (vendor: string) => showLocation || vendor.trim().toLowerCase() !== locationName.trim().toLowerCase()

  const byVendor = new Map<string, typeof order.items>()
  for (const item of stableItems) {
    const v = effectiveVendor(item)
    byVendor.set(v, [...(byVendor.get(v) ?? []), item])
  }
  const isMultiVendor = byVendor.size > 1

  // På tavlan: det som väntar på dig först, sedan det som går av sig självt i tidsordning, klara sist
  const sendStatus = (vendor: string) => (autoSend && !doneVendors.has(vendor) ? vendorSendStatus(autoSend, vendor) : null)
  const vendorRank = (vendor: string): string => {
    if (doneVendors.has(vendor)) return '3'
    const status = sendStatus(vendor)
    return !status || status.needsYou ? '1' : `2${status.time}`
  }
  const vendorEntries = Array.from(byVendor.entries())
  if (autoSend && order.status === 'pending') vendorEntries.sort(([a], [b]) => vendorRank(a).localeCompare(vendorRank(b)))
  const allVendorNames = vendorEntries.map(([v]) => v)

  const copyButton = (vendor: string) => (
    <button onClick={e => { e.stopPropagation(); copyVendor(vendor) }} title="Kopiera beställningen" aria-label="Kopiera beställningen"
      className="p-1 rounded-lg text-slate-300 dark:text-zinc-600 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950 transition-colors [@media(hover:none)]:p-2.5 [@media(hover:none)]:-my-1.5 [@media(hover:none)]:text-indigo-500 dark:[@media(hover:none)]:text-indigo-400 [@media(hover:none)]:bg-indigo-50 dark:[@media(hover:none)]:bg-indigo-950">
      <Copy size={13} />
    </button>
  )

  const renderItems = (items: typeof order.items) => (
    <div>
      <AnimatePresence initial={false}>
      {items.map(item => {
        const excluded_ = isExcluded(item.id)
        const isOverridden = !!vendorOverrides[item.id]
        const isHit = itemMatchesSearch(item, highlight)
        // Brickan bara på första raden om produkten ligger på flera
        const qtyFlag = isPending ? qtyFlags?.get(item.id) : undefined
        const showQtyFlag = !!qtyFlag && qtyFlag.itemIds[0] === item.id
        return (
          <CollapseItem key={item.id}>
          <div
            className={`flex items-center justify-between text-sm group cursor-default select-none py-0.5 my-px overflow-hidden ${isHit ? '-mx-1.5 px-1.5 rounded-lg bg-indigo-100 dark:bg-indigo-900/50 ring-1 ring-indigo-300 dark:ring-indigo-700' : ''}`}
            onDoubleClick={() => toggleExclude(item)}
            onTouchStart={() => { if (!isTouch) return; longPress.current = setTimeout(() => { longPress.current = null; toggleExclude(item) }, 550) }}
            onTouchEnd={() => { if (longPress.current) { clearTimeout(longPress.current); longPress.current = null } }}
            onTouchMove={() => { if (longPress.current) { clearTimeout(longPress.current); longPress.current = null } }}
            title={isTouch ? 'Håll in för att exkludera från beställningen' : 'Double-click to exclude from notification'}
          >
            <span className={excluded_ ? 'line-through text-red-400' : isHit ? 'font-semibold text-indigo-900 dark:text-indigo-100' : 'text-slate-700 dark:text-zinc-200'}>
              {item.product?.name ?? 'Deleted product'}
            </span>
            <div className="flex items-center gap-1 [@media(hover:none)]:gap-2 shrink-0">
              <div className="flex items-center justify-end gap-1 [@media(hover:none)]:gap-3 min-w-[4.5rem]">
                {showQtyFlag && qtyFlag && <QtyFlagBadge flag={qtyFlag} items={order.items} />}
                {editingQtyItem === item.id ? (
                  <input
                    type="number" inputMode="decimal" min={1} value={qtyDraft}
                    onChange={e => setQtyDraft(e.target.value)}
                    onBlur={() => {
                      const n = parseFloat(qtyDraft)
                      if (!isNaN(n) && n > 0 && n !== item.quantity)
                        updateOrderItem.mutate({ id: item.id, quantity: n })
                      setEditingQtyItem(null)
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                      if (e.key === 'Escape') setEditingQtyItem(null)
                    }}
                    onClick={e => e.stopPropagation()}
                    onDoubleClick={e => e.stopPropagation()}
                    className="w-10 [@media(hover:none)]:w-14 [@media(hover:none)]:text-base text-sm tabular-nums text-right focus:outline-none bg-transparent font-semibold text-slate-800 dark:text-zinc-100 rounded border border-indigo-300 dark:border-indigo-700 px-1"
                    autoFocus
                  />
                ) : (
                  <span
                    className={`text-sm tabular-nums font-semibold cursor-pointer [@media(hover:none)]:px-2 [@media(hover:none)]:py-1 [@media(hover:none)]:-my-1 [@media(hover:none)]:rounded-md [@media(hover:none)]:bg-slate-100 dark:[@media(hover:none)]:bg-zinc-800 ${excluded_ ? 'line-through text-red-400' : 'text-slate-800 dark:text-zinc-100 hover:text-indigo-600 dark:hover:text-indigo-400'}`}
                    onDoubleClick={e => { e.stopPropagation(); setQtyDraft(String(item.quantity)); setEditingQtyItem(item.id) }}
                    onClick={e => { if (!isTouch) return; e.stopPropagation(); setQtyDraft(String(item.quantity)); setEditingQtyItem(item.id) }}
                    title={isTouch ? 'Tryck för att ändra antal' : 'Double-click to edit'}
                  >{item.quantity}</span>
                )}
                <div className="relative">
                  <button
                    onClick={e => { e.stopPropagation(); if (editingUnitItem === item.id) { setEditingUnitItem(null) } else { const pos = dropPosFromEvent(e, 88, 180); setUnitDropPos(prev => ({ ...prev, [item.id]: pos })); setEditingUnitItem(item.id) } }}
                    className={`text-xs transition-colors [@media(hover:none)]:px-1.5 [@media(hover:none)]:py-1 [@media(hover:none)]:-my-1 ${unitOverrides[item.id] ? 'text-indigo-500 dark:text-indigo-400 font-medium' : excluded_ ? 'line-through text-red-300 dark:text-red-700' : 'text-slate-400 dark:text-zinc-500 hover:text-slate-600 dark:hover:text-zinc-300'}`}
                  >{effectiveUnit(item)}</button>
                  {editingUnitItem === item.id && createPortal(
                    <>
                      <div className="fixed inset-0 z-[9998]" onClick={() => setEditingUnitItem(null)} />
                      <div className="fixed z-[9999] bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl shadow-lg p-1.5 flex flex-col gap-0.5 min-w-[88px]" style={unitDropPos[item.id]}>
                        {(unitList ?? []).map(u => (
                          <button key={u.id} onClick={() => {
                            const override = u.name === item.product?.unit ? null : u.name
                            setUnitOverrides(prev => { const next = { ...prev }; if (override === null) delete next[item.id]; else next[item.id] = u.name; return next })
                            updateOrderItem.mutate({ id: item.id, unit_override: override })
                            setEditingUnitItem(null)
                          }} className={`px-2.5 py-1 rounded-lg text-xs text-left transition-colors ${effectiveUnit(item) === u.name ? 'bg-indigo-600 text-white' : 'hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200'}`}>{u.name}</button>
                        ))}
                      </div>
                    </>,
                    document.body
                  )}
                </div>
              </div>
              <div className="relative">
                <button
                  onClick={e => { e.stopPropagation(); if (editingVendorItem === item.id) { setEditingVendorItem(null) } else { const pos = dropPosFromEvent(e, 138, 220); setVendorDropPos(prev => ({ ...prev, [item.id]: pos })); setEditingVendorItem(item.id) } }}
                  title="Change vendor"
                  className={`p-0.5 [@media(hover:none)]:p-1.5 [@media(hover:none)]:-my-1 rounded transition-all ${isOverridden ? 'text-amber-500 opacity-100' : 'text-slate-300 dark:text-zinc-600 opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 hover:text-slate-500 dark:hover:text-zinc-400'}`}
                ><Tag size={10} /></button>
                {editingVendorItem === item.id && createPortal(
                  <>
                    <div className="fixed inset-0 z-[9998]" onClick={() => setEditingVendorItem(null)} />
                    <div className="fixed z-[9999] bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl shadow-lg p-1.5 flex flex-col gap-0.5 min-w-[138px]" style={vendorDropPos[item.id]}>
                      {(vendorList ?? []).map(v => (
                        <button key={v.id} onClick={() => setItemVendor(item, v.name)} className={`px-2.5 py-1 rounded-lg text-xs text-left transition-colors ${effectiveVendor(item) === v.name ? 'bg-indigo-600 text-white' : 'hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200'}`}>{v.name}</button>
                      ))}
                    </div>
                  </>,
                  document.body
                )}
              </div>
            </div>
          </div>
          </CollapseItem>
        )
      })}
      </AnimatePresence>
    </div>
  )

  // Tingstad controls — rendered inside the vendor card that owns the Tingstad items
  const renderTingstadControls = () => {
    if (!isPending || doneVendors.has(tingstadVendorName ?? '')) return null
    return (
      <div className="mt-2 space-y-1.5">
        {tingstadUnsure && (
          <div className="bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2 text-xs text-amber-700 dark:text-amber-300 space-y-2">
            <div className="flex items-start gap-1.5">
              <AlertTriangle size={13} className="shrink-0 mt-0.5" />
              <span>Ordern skickades till Tingstad men kunde inte bekräftas. Kontrollera under Mina sidor → Beställningar hos Tingstad innan du gör något mer.</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => { setTingstadUnsure(false); if (tingstadVendorName) markVendorDone(tingstadVendorName, true, allVendorNames) }}
                className="flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-200 dark:hover:bg-emerald-800 font-medium transition-colors">
                <CheckCircle size={12} /> Den är lagd
              </button>
              <button
                onClick={() => setTingstadUnsure(false)}
                className="flex items-center gap-1 px-3 py-2 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900 font-medium transition-colors">
                <RotateCcw size={12} /> Den lades inte
              </button>
            </div>
          </div>
        )}
        {!tingstadUnsure && tingstadPayment && (
          <div className="bg-orange-50 dark:bg-orange-950 border border-orange-200 dark:border-orange-900 rounded-xl px-3 py-2 text-xs text-orange-700 dark:text-orange-300 space-y-2">
            <div>
              <div className="font-medium">Ordern väntar på betalning: {formatSek(tingstadPayment.total)}</div>
              <div className="opacity-80">
                {tingstadPayment.knownOrders
                  ? 'Betala med kort på Tingstads betalsida. Ordern markeras klar här av sig själv när betalningen gått igenom.'
                  : 'Betala med kort på Tingstads betalsida. Ordern gäller först när betalningen gått igenom.'}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {tingstadPayment.url ? (
                <a href={tingstadPayment.url} target="_blank" rel="noreferrer"
                  className="flex items-center gap-1 px-3 py-2 rounded-lg bg-orange-100 dark:bg-orange-900 hover:bg-orange-200 dark:hover:bg-orange-800 font-medium transition-colors">
                  <ShoppingBag size={12} /> Öppna betalsidan
                </a>
              ) : tingstadPayment.form ? (
                <form method="post" action={tingstadPayment.form.action} target="_blank">
                  {tingstadPayment.form.fields.map(([name, value], i) => (
                    <input key={`${name}-${i}`} type="hidden" name={name} value={value} />
                  ))}
                  <button type="submit"
                    className="flex items-center gap-1 px-3 py-2 rounded-lg bg-orange-100 dark:bg-orange-900 hover:bg-orange-200 dark:hover:bg-orange-800 font-medium transition-colors">
                    <ShoppingBag size={12} /> Öppna betalsidan
                  </button>
                </form>
              ) : null}
              {tingstadPayment.knownOrders && (
                <button
                  onClick={() => checkTingstadPayment(true)}
                  disabled={checkingTingstad}
                  className="flex items-center gap-1 px-3 py-2 rounded-lg bg-orange-100 dark:bg-orange-900 hover:bg-orange-200 dark:hover:bg-orange-800 disabled:opacity-50 font-medium transition-colors">
                  {checkingTingstad ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} Kontrollera betalning
                </button>
              )}
              <button
                onClick={() => { setTingstadPayment(null); if (tingstadVendorName) markVendorDone(tingstadVendorName, true, allVendorNames) }}
                className="flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-200 dark:hover:bg-emerald-800 font-medium transition-colors">
                <CheckCircle size={12} /> Betalt
              </button>
              <button
                onClick={() => setTingstadPayment(null)}
                className="flex items-center gap-1 px-3 py-2 rounded-lg hover:bg-orange-100 dark:hover:bg-orange-900 font-medium transition-colors">
                <X size={12} /> Avbryt
              </button>
            </div>
          </div>
        )}
        {!tingstadUnsure && !tingstadPayment && !tingstadList && (
          <div className="space-y-1.5">
            <div className="flex gap-1.5">
              <button
                onClick={() => handleOrderTingstad('invoice')}
                disabled={orderingTingstad || sendingTingstad}
                className="flex flex-1 items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-xl text-xs font-medium disabled:opacity-50 transition-colors bg-orange-50 dark:bg-orange-950 text-orange-600 dark:text-orange-400 hover:bg-orange-100 dark:hover:bg-orange-900"
              >
                {orderingTingstad && tingstadPayKind === 'invoice'
                  ? <><Loader2 size={12} className="animate-spin" /> Förbereder…</>
                  : <><ShoppingBag size={12} /> Tingstad · faktura</>}
              </button>
              <button
                onClick={() => handleOrderTingstad('card')}
                disabled={orderingTingstad || sendingTingstad}
                className="flex flex-1 items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-xl text-xs font-medium disabled:opacity-50 transition-colors bg-orange-50 dark:bg-orange-950 text-orange-600 dark:text-orange-400 hover:bg-orange-100 dark:hover:bg-orange-900"
              >
                {orderingTingstad && tingstadPayKind === 'card'
                  ? <><Loader2 size={12} className="animate-spin" /> Förbereder…</>
                  : <><ShoppingBag size={12} /> Tingstad · kort</>}
              </button>
            </div>
            {tingstadAddressChoices && (
              <div className="bg-orange-50 dark:bg-orange-950 border border-orange-200 dark:border-orange-900 rounded-xl px-3 py-2 text-xs text-orange-700 dark:text-orange-300 space-y-1.5">
                <div className="flex items-start gap-1.5">
                  <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                  <span>Välj leveransadress{order.location?.name ? ` för ${order.location.name}` : ''} (sparas till nästa gång):</span>
                </div>
                <div className="flex flex-col gap-1.5">
                  {tingstadAddressChoices.map(a => (
                    <button
                      key={a.id}
                      onClick={() => { localStorage.setItem(tingstadAddressKey, a.id); handleOrderTingstad(tingstadPayKind, true) }}
                      disabled={orderingTingstad}
                      className="text-left px-3 py-2 rounded-lg bg-orange-100 dark:bg-orange-900 hover:bg-orange-200 dark:hover:bg-orange-800 disabled:opacity-50 transition-colors">
                      <span className="font-medium">{a.label}</span>
                      {a.detail ? <span className="block opacity-80">{a.detail}</span> : null}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <button
              onClick={handleSendToTingstad}
              disabled={sendingTingstad || orderingTingstad}
              className="flex w-full items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium disabled:opacity-50 transition-colors text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950"
            >
              {sendingTingstad
                ? <><Loader2 size={12} className="animate-spin" /> Skapar inköpslista…</>
                : <>Skapa bara inköpslista (slutför själv hos Tingstad)</>}
            </button>
          </div>
        )}
        {!tingstadPayment && tingstadList && (
          <div className="bg-orange-50 dark:bg-orange-950 border border-orange-200 dark:border-orange-900 rounded-xl px-3 py-2 text-xs text-orange-700 dark:text-orange-300 space-y-2">
            <div>
              <div className="font-medium">Klart hos Tingstad: {tingstadList.name}</div>
              <div className="opacity-80">
                {tingstadList.added} {tingstadList.added === 1 ? 'vara' : 'varor'}
                {tingstadList.account ? <> · konto <span className="font-medium">{tingstadList.account}</span></> : null}
              </div>
            </div>
            {tingstadList.address && (
              <div className="flex items-start gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle size={13} className="shrink-0 mt-0.5" />
                <span>Leveransadress vald: <span className="font-medium">{tingstadList.address.label}</span>{tingstadList.address.detail ? ` — ${tingstadList.address.detail}` : ''}</span>
              </div>
            )}
            {!tingstadList.address && (tingstadList.addresses?.length ?? 0) > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-start gap-1.5">
                  <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                  <span>Välj leveransadress{order.location?.name ? ` för ${order.location.name}` : ''} (sparas till nästa gång):</span>
                </div>
                <div className="flex flex-col gap-1.5">
                  {tingstadList.addresses!.map(a => (
                    <button
                      key={a.id}
                      onClick={() => handlePickTingstadAddress(a)}
                      disabled={settingTingstadAddress}
                      className="text-left px-3 py-2 rounded-lg bg-orange-100 dark:bg-orange-900 hover:bg-orange-200 dark:hover:bg-orange-800 disabled:opacity-50 transition-colors">
                      <span className="font-medium">{a.label}</span>
                      {a.detail ? <span className="block opacity-80">{a.detail}</span> : null}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {!tingstadList.address && (tingstadList.addresses?.length ?? 0) === 0 && (
              <div className="opacity-80">Kontrollera leveransadressen{order.location?.name ? ` för ${order.location.name}` : ''} i kassan.</div>
            )}
            {tingstadList.usedAlt.length > 0 && (
              <div className="opacity-80">Alternativ artikel användes: {tingstadList.usedAlt.join(', ')}</div>
            )}
            {tingstadList.failed.length > 0 && (
              <div className="flex items-start gap-1.5 text-red-600 dark:text-red-400">
                <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                <span>Kom inte med: {tingstadList.failed.join(', ')}</span>
              </div>
            )}
            <ol className="opacity-80 list-decimal pl-4 space-y-0.5">
              <li>Öppna Tingstad och logga in på kontot ovan</li>
              <li>Mina sidor → Favoritlistor → listan → <span className="font-medium">Köp allt</span></li>
              <li>Betala med kort i kassan</li>
            </ol>
            <div className="opacity-80">Tingstad öppnar bara listan inifrån sin egen sajt, så det går inte att länka direkt till den.</div>
            <div className="flex flex-wrap items-center gap-1.5">
              <a href="https://www.tingstad.com/se-sv" target="_blank" rel="noreferrer"
                className="flex items-center gap-1 px-3 py-2 rounded-lg bg-orange-100 dark:bg-orange-900 hover:bg-orange-200 dark:hover:bg-orange-800 font-medium transition-colors">
                <ShoppingBag size={12} /> Öppna Tingstad
              </a>
              <button
                onClick={() => { setTingstadList(null); if (tingstadVendorName) markVendorDone(tingstadVendorName, true, allVendorNames) }}
                className="flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-200 dark:hover:bg-emerald-800 font-medium transition-colors">
                <CheckCircle size={12} /> Beställt
              </button>
              <a href="https://www.tingstad.com/se-sv/fixed/logout" target="_blank" rel="noreferrer"
                className="flex items-center gap-1 px-3 py-2 rounded-lg hover:bg-orange-100 dark:hover:bg-orange-900 font-medium transition-colors">
                Logga ut hos Tingstad
              </a>
              <button
                onClick={() => setTingstadList(null)}
                className="flex items-center gap-1 px-3 py-2 rounded-lg hover:bg-orange-100 dark:hover:bg-orange-900 font-medium transition-colors">
                <RotateCcw size={12} /> Gör om
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ChefsCulinar controls — rendered inside whichever vendor card owns the CC items
  const renderChefsControls = (showSend: boolean) => (
    <SmoothSwap id={`${showSend && isPending && !doneVendors.has(chefsVendorName ?? '')}-${chefsStatus}`}>
    <div className="mt-2 space-y-1.5">
      {showSend && isPending && chefsStatus !== 'pending' && !doneVendors.has(chefsVendorName ?? '') && (
        <button
          onClick={handleSendToChefs}
          disabled={sendingChefs}
          className={`flex w-full items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium disabled:opacity-50 transition-colors ${chefsStatus === 'failed' ? 'bg-red-100 dark:bg-red-900 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900' : 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900'}`}
        >
          {sendingChefs
            ? <Loader2 size={12} className="animate-spin" />
            : chefsStatus === 'failed'
              ? <><RotateCcw size={12} /> Försök igen</>
              : <><ShoppingBag size={12} /> Skicka till ChefsCulinar</>}
        </button>
      )}
      {chefsStatus === 'pending' && (
        <div className="bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2 text-xs text-amber-700 dark:text-amber-300 space-y-2">
          <div className="flex items-center gap-2">
            <AlertTriangle size={13} className="shrink-0" />
            <span className="font-medium">Skickat — verifiera på ChefsCulinar</span>
          </div>
          <div className="flex items-center gap-1">
            <a href="https://www.chefsculinar.se/sv-se/checkout" target="_blank" rel="noreferrer"
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-100 dark:bg-amber-900 hover:bg-amber-200 dark:hover:bg-amber-900 font-medium transition-colors">
              Öppna
            </a>
            <button
              onClick={() => { setChefsState(null); if (chefsVendorName) markVendorDone(chefsVendorName, true, allVendorNames) }}
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-200 dark:hover:bg-emerald-900 font-medium transition-colors">
              <CheckCircle size={11} /> OK
            </button>
            <button onClick={() => setChefsState('failed')}
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-red-100 dark:bg-red-900 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900 font-medium transition-colors">
              <X size={11} /> Fel
            </button>
          </div>
        </div>
      )}
      {chefsStatus === 'failed' && (
        <div className="flex items-center gap-2 bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-900 rounded-xl px-3 py-2 text-xs text-red-600 dark:text-red-400">
          <AlertTriangle size={13} className="shrink-0" />
          <span className="font-medium flex-1">Ordern är inte lagd!</span>
        </div>
      )}
    </div>
    </SmoothSwap>
  )

  // En knapp per kontaktväg (mail/SMS), smeknamnet syns i knappen
  const renderNotifyActions = (vendorName: string) => {
    const v = orderVendors.find(ov => ov.name === vendorName)
    if (!v) return null
    return (
      <VendorContactButtons
        variant="card"
        vendorName={v.name}
        contacts={v.contacts}
        body={cardEmail(v.name).body}
        subject={cardEmail(v.name).subject}
        bccSubject={cardEmail(v.name).bccSubject}
        onSent={() => { markVendorDone(v.name, true, allVendorNames); setShowNotifyVendor(null) }}
        locations={[order.location?.name ?? '']}
        orderIds={[order.id]}
        emptyText="Ingen kontaktinfo"
        beforeSend={() => confirmQtyFlags(isPending ? flagsFor(byVendor.get(v.name) ?? []) : [], v.name)}
      />
    )
  }

  // "Ingen beställning" — inga items, bara ett besked från butiken. Egen kompakt
  // kortvy; resten av komponenten förutsätter minst en leverantör.
  if (order.no_order_vendor) {
    const vendor = order.no_order_vendor
    const markSeen = async () => {
      try {
        await updateStatus.mutateAsync({ id: order.id, status: 'done' })
      } catch {
        toast.error('Failed to update order')
      }
    }
    return (
      <motion.div ref={ref} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8, transition: { duration: 0.2, ease: SMOOTH } }} transition={MOVE} className="relative">
        <div className={`transition-opacity duration-200 ${!isPending ? 'opacity-60 dark:opacity-75 hover:opacity-100' : ''}`}>
          <div className={`rounded-2xl border shadow-sm ${isPending ? 'bg-slate-100 dark:bg-zinc-800 border-dashed border-slate-300 dark:border-zinc-700' : 'bg-[#e2f6ec] dark:bg-emerald-950/40 dark:shadow-[inset_3px_0_0_0_#059669] border-transparent dark:border-zinc-800'}`}>
            <div className="px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 text-slate-500 dark:text-zinc-400">
              <span className="font-normal tabular-nums opacity-60">{time}</span>
              <button onClick={handleDelete} disabled={deleteOrder.isPending} title="Ta bort"
                className="ml-auto p-1 rounded-lg text-red-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-100/60 dark:hover:bg-red-900 disabled:opacity-50 transition-colors">
                <Trash2 size={13} />
              </button>
            </div>
            <div className="px-3 pb-3 flex items-center gap-2.5">
              <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${isPending ? 'bg-slate-200 dark:bg-zinc-800' : 'bg-emerald-100 dark:bg-emerald-900'}`}>
                {isPending ? <Ban size={16} className="text-slate-500 dark:text-zinc-400" /> : <CheckCircle size={16} className="text-emerald-600 dark:text-emerald-400" />}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">Ingen beställning · {vendor}</p>
                <p className="text-xs text-slate-400 dark:text-zinc-500 truncate">{order.employee?.name ?? 'Backoffice'} · {order.location?.name ?? 'Unknown location'}</p>
              </div>
            </div>
            <div className="border-t border-black/5 dark:border-zinc-800">
              {isPending ? (
                <button
                  onClick={markSeen}
                  disabled={updateStatus.isPending}
                  className="w-full flex items-center justify-center py-2 rounded-b-2xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                >
                  OK
                </button>
              ) : (
                <button
                  onClick={handleReopen}
                  disabled={updateStatus.isPending}
                  className="w-full flex items-center justify-center py-2 rounded-b-2xl text-xs font-medium text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 transition-colors"
                >
                  Ångra
                </button>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    )
  }

  const isMerged = !!(order as Order & { is_merged?: boolean }).is_merged && isPending
  const firstVendor = vendorEntries[0][0]
  const firstSelected = selectedVendors?.has(firstVendor) ?? false

  // Något skickas av sig självt senare i dag: då finns ingen Done som råkar stoppa det
  const goesLater = isPending && !!autoSend && sendsLater(autoSend)

  const isStale = isPending && Date.now() - new Date(order.created_at).getTime() > 24 * 60 * 60 * 1000

  // Klar/stoppad order hopfälld: ✓ tid namn · leverantörer ›
  // Vid produktträff visas hela kortet, annars syns inte varan man sökte på
  if (!isPending && !expanded && !orderHasItemMatch(order, highlight)) {
    const vendorsText = vendorEntries.map(([v]) => v).join(', ')
    return (
      <motion.div ref={ref} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8, transition: { duration: 0.2, ease: SMOOTH } }} transition={MOVE} className="relative">
        <SmoothSwap id="mini" className="rounded-2xl">
        <button
          onClick={() => setExpanded(true)}
          title={`${vendorsText} — tryck för att öppna`}
          className={`w-full text-left flex items-center gap-1.5 px-3 py-2 rounded-2xl border border-transparent dark:border-zinc-800 shadow-sm opacity-70 dark:opacity-80 hover:opacity-100 transition-opacity ${isStopped ? 'bg-slate-100 dark:bg-zinc-900 dark:shadow-[inset_3px_0_0_0_#52525b]' : 'bg-[#e2f6ec] dark:bg-emerald-950/40 dark:shadow-[inset_3px_0_0_0_#059669]'}`}
        >
          {isStopped
            ? <Ban size={12} className="text-slate-400 dark:text-zinc-500 shrink-0" aria-label="Stoppad — ingen beställning" />
            : <CheckCircle size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" aria-label="Klar" />}
          <span className={`text-xs tabular-nums shrink-0 opacity-70 ${isStopped ? 'text-slate-500 dark:text-zinc-400' : 'text-emerald-700 dark:text-emerald-300'}`}>{time}</span>
          <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate">{order.employee?.name ?? 'Unknown'}</span>
          {showLocation && <span className="text-xs text-slate-400 dark:text-zinc-500 truncate">· {locationName}</span>}
          {order.admin_note && <AlertCircle size={12} className="text-red-400 shrink-0" aria-label="Har anteckning" />}
          <span className="ml-auto text-[11px] text-slate-400 dark:text-zinc-500 truncate max-w-[45%] pl-2">
            {autoSend?.results.some(r => r.status === 'sent') ? `Skickad automatiskt ${joinTimes(autoSend.results.filter(r => r.status === 'sent').map(r => r.time))}` : vendorsText}
          </span>
          <ChevronRight size={13} className="text-slate-300 dark:text-zinc-600 shrink-0" />
        </button>
        </SmoothSwap>
      </motion.div>
    )
  }

  // Card-level ring only for single-vendor selection; multi-vendor highlights the section instead
  const cardBorder = chefsOrderFailed
    ? 'border-red-400 ring-2 ring-red-100 dark:ring-red-900'
    : !isMultiVendor && firstSelected ? 'border-indigo-400 ring-2 ring-indigo-100 dark:ring-indigo-900'
    : flagLevel === 'red' ? 'border-red-400 dark:border-red-700 ring-2 ring-red-100 dark:ring-red-950'
    : isMerged ? 'border-orange-400 dark:border-orange-800 ring-2 ring-orange-100 dark:ring-orange-900'
    : flagLevel === 'amber' ? 'border-amber-400 dark:border-amber-700'
    : flagLevel === 'low' ? 'border-sky-300 dark:border-sky-800'
    : isStale ? 'border-red-300 dark:border-red-800'
    : 'border-transparent dark:border-zinc-800'
  const statusBarClass = isPending ? 'text-amber-700 dark:text-amber-300' : isStopped ? 'text-slate-500 dark:text-zinc-400' : 'text-emerald-700 dark:text-emerald-300'
  const cardBg = isPending ? 'bg-[#fffaeb] dark:bg-zinc-900 dark:shadow-[inset_3px_0_0_0_#f59e0b]' : isStopped ? 'bg-slate-100 dark:bg-zinc-900 dark:shadow-[inset_3px_0_0_0_#52525b]' : 'bg-[#e2f6ec] dark:bg-emerald-950/40 dark:shadow-[inset_3px_0_0_0_#059669]'

  // Toggle selection when clicking the card itself — ignore clicks on interactive elements
  const cardClick = (vendor: string) => (e: React.MouseEvent) => {
    if (!onToggle) return
    const el = e.target as HTMLElement
    if (el.closest('button, a, input, textarea, select')) return
    onToggle(vendor)
  }

  const selectIcon = (selected: boolean) =>
    selected ? <CheckSquare size={13} className="text-indigo-600 dark:text-indigo-400" /> : <Square size={13} className="text-slate-400 dark:text-zinc-500" />

  // Klick på leverantörsnamnet (bara pending) öppnar en lista för att flytta hela kortet
  const vendorLabel = (vendor: string, strong = false) => {
    const labelClass = strong
      ? 'text-sm font-semibold text-slate-800 dark:text-zinc-100 truncate'
      : 'text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500 truncate'
    if (!isPending) return <p className={labelClass}>{vendor}</p>
    return (
      <>
        <button
          onClick={e => { e.stopPropagation(); if (editingVendorCard === vendor) { setEditingVendorCard(null) } else { setVendorCardDropPos(dropPosFromEvent(e, 138, 220)); setEditingVendorCard(vendor) } }}
          title="Byt leverantör för hela kortet"
          className={`${labelClass} min-w-0 text-left hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors [@media(hover:none)]:py-1.5 [@media(hover:none)]:-my-1.5`}
        >{vendor}</button>
        {editingVendorCard === vendor && createPortal(
          <>
            <div className="fixed inset-0 z-[9998]" onClick={e => { e.stopPropagation(); setEditingVendorCard(null) }} />
            <div className="fixed z-[9999] bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl shadow-lg p-1.5 flex flex-col gap-0.5 min-w-[138px] max-h-[60vh] overflow-y-auto no-scrollbar" style={vendorCardDropPos} onClick={e => e.stopPropagation()}>
              {(vendorList ?? []).map(v => (
                <button key={v.id} onClick={() => setCardVendor(vendor, v.name)} className={`px-2.5 py-1 rounded-lg text-xs text-left transition-colors ${vendor === v.name ? 'bg-indigo-600 text-white' : 'hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200'}`}>{v.name}</button>
              ))}
            </div>
          </>,
          document.body
        )}
      </>
    )
  }

  // Knapparna för en leverantör med utskicksstatus: skicka, klar, kopiera, ta bort
  const renderVendorActions = (vendor: string, items: typeof order.items) => {
    const isChefs = vendor === chefsVendorName
    const planned = !!autoSend?.planned.some(p => p.vendor === vendor)
    const canNotify = !!orderVendors.find(v => v.name === vendor && v.contacts.length > 0)
    const btn = 'h-7 [@media(hover:none)]:h-10 px-2.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-1'
    const quiet = 'bg-white dark:bg-zinc-800 border border-black/10 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-700'
    return (
      <div className="flex items-center gap-1.5 pb-2">
        {(isChefs ? chefsStatus !== 'pending' : canNotify) && (
          <button
            onClick={() => { void (isChefs && !planned ? handleSendToChefs() : sendNow(vendor)) }}
            disabled={isChefs && sendingChefs}
            className={`flex-1 ${btn} ${showNotifyVendor === vendor ? 'bg-indigo-700 text-white' : 'bg-indigo-600 text-white hover:bg-indigo-700'}`}
          >
            {isChefs && sendingChefs ? <Loader2 size={12} className="animate-spin" /> : isChefs ? (chefsStatus === 'failed' ? 'Försök igen' : planned ? 'Beställ nu' : 'Beställ') : planned ? 'Skicka nu' : 'Skicka'}
          </button>
        )}
        <button onClick={() => { closeVendor(vendor); void markVendorDone(vendor, true, allVendorNames) }} title="Markera som klar" className={`flex-1 ${btn} ${quiet}`}>Klar</button>
        {copyButton(vendor)}
        <button
          onClick={() => removeVendor(vendor, items)}
          disabled={deleteItems.isPending}
          title={`Ta bort ${vendor} från ordern`}
          aria-label={`Ta bort ${vendor} från ordern`}
          className="p-1 [@media(hover:none)]:p-2.5 rounded-lg text-slate-400 dark:text-zinc-500 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 disabled:opacity-50 transition-colors"
        >
          <Trash2 size={13} />
        </button>
      </div>
    )
  }

  // One section per vendor inside a single card. Multi-vendor sections carry their own
  // select box, notify bell and "Mark done"; single-vendor cards keep those at card level.
  const renderVendorSection = ([vendor, items]: [string, typeof order.items], i: number) => {
    const isVendorDone = doneVendors.has(vendor)
    const isVendorSelected = selectedVendors?.has(vendor) ?? false
    const canNotify = !!orderVendors.find(v => v.name === vendor && v.contacts.length > 0)
    const labelShown = showVendorLabel(vendor)
    const status = isPending ? sendStatus(vendor) : null
    const isOpen = openVendors.has(vendor)
    const repeat = isPending && !isVendorDone ? repeats?.get(repeatKey(order.id, vendor)) : undefined
    // Klar leverantör på ett öppet kort på tavlan: en rad, tryck för att se varorna
    const folded = isMultiVendor && isPending && !!autoSend && isVendorDone
    const afterFolded = folded && i > 0 && doneVendors.has(vendorEntries[i - 1][0])
    return (
      <CollapseItem key={vendor} move>
      <div
        onClick={isMultiVendor ? cardClick(vendor) : undefined}
        className={`transition-colors duration-300 ${afterFolded ? 'border-t border-black/5 dark:border-zinc-700 pt-2' : i > 0 ? 'border-t-2 border-dashed border-black/10 dark:border-zinc-700 pt-2.5 mt-2.5' : ''} ${
          isMultiVendor && isVendorSelected ? '-mx-1.5 px-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950 ring-2 ring-indigo-200 dark:ring-indigo-900'
          // Done section inside a pending order: same green as a finished card, bleeding to the card edges
          : isMultiVendor && isPending && isVendorDone ? `-mx-3 px-3 pb-2 bg-[#e2f6ec] dark:bg-emerald-950/50 ${i === 0 ? '-mt-1 pt-1' : ''} ${i === vendorEntries.length - 1 ? '-mb-3 pb-3' : ''}`
          : ''}`}
      >
        {folded ? (
            <div className="flex items-center justify-between gap-2 -mr-1">
              <span className="min-w-0 truncate text-sm text-slate-600 dark:text-zinc-300">{vendor} <span className="text-xs text-slate-500 dark:text-zinc-400">· {items.length} {items.length === 1 ? 'vara' : 'varor'}</span></span>
              <SendPill tone="ok" text={doneText(autoSend, vendor)} open={isOpen} onToggle={() => toggleVendor(vendor)} label={`${vendor}, ${doneText(autoSend, vendor)}: visa varorna`} />
            </div>
        ) : isMultiVendor && status ? (
          <>
            <div className="flex items-center justify-between gap-2 mb-1 -mr-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {onToggle && (
                  <button onClick={e => { e.stopPropagation(); onToggle(vendor) }} aria-label={`Markera ${vendor}`} className="shrink-0 [@media(hover:none)]:p-1.5 [@media(hover:none)]:-m-1.5">{selectIcon(isVendorSelected)}</button>
                )}
                {vendorLabel(vendor, true)}
              </div>
              <SendPill tone={status.tone} text={status.text} label={`${vendor}, ${status.text}: visa knapparna`}
                {...(status.needsYou ? {} : { open: isOpen, onToggle: () => toggleVendor(vendor) })} />
            </div>
            {status.note && <p className={`text-xs leading-snug mb-1.5 ${status.tone === 'bad' ? 'text-red-700 dark:text-red-400' : 'text-amber-800 dark:text-amber-400'}`}>{status.note}</p>}
          </>
        ) : isMultiVendor ? (
          <div className="flex items-center justify-between gap-2 mb-1 -mr-1">
            <div className="flex items-center gap-1.5 min-w-0">
              {onToggle && (
                <button onClick={e => { e.stopPropagation(); onToggle(vendor) }} className="shrink-0 [@media(hover:none)]:p-1.5 [@media(hover:none)]:-m-1.5">{selectIcon(isVendorSelected)}</button>
              )}
              {vendorLabel(vendor)}
            </div>
            {/* Klar leverantör: bara ✓ (tryck för att ångra). Annars kopiera / notifiera / Klar / ta bort. */}
            <div className="flex items-center gap-1 shrink-0">
              {isVendorDone ? (
                <button
                  onClick={() => markVendorDone(vendor, false, allVendorNames)}
                  title="Klar — tryck för att ångra"
                  className="flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900 transition-colors"
                >
                  <CheckCircle size={11} /> {autoSend ? doneText(autoSend, vendor) : 'Klar'}
                </button>
              ) : (
                <>
                  {copyButton(vendor)}
                  {canNotify && (
                    <button onClick={() => toggleNotify(vendor)} title="Notify vendor"
                      className={`p-1.5 rounded-lg transition-colors ${showNotifyVendor === vendor ? 'bg-indigo-600 text-white' : 'bg-indigo-100 dark:bg-indigo-900 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-200 dark:hover:bg-indigo-900'}`}>
                      <Bell size={13} />
                    </button>
                  )}
                  <button
                    onClick={() => markVendorDone(vendor, true, allVendorNames)}
                    title="Markera som klar"
                    className="flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-medium bg-slate-100 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 hover:bg-emerald-50 dark:hover:bg-emerald-950 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
                  >
                    <CheckCircle size={10} /> Klar
                  </button>
                </>
              )}
              {isPending && !isVendorDone && (
                <button
                  onClick={() => removeVendor(vendor, items)}
                  disabled={deleteItems.isPending}
                  title={`Ta bort ${vendor} från ordern`}
                  aria-label={`Ta bort ${vendor} från ordern`}
                  className="p-1 [@media(hover:none)]:p-2 [@media(hover:none)]:-my-1 rounded-lg text-slate-300 dark:text-zinc-600 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 disabled:opacity-50 transition-colors"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          </div>
        ) : labelShown || status ? (
          <>
            <div className="flex items-center justify-between gap-2 mb-0.5 -mr-1">
              {vendorLabel(vendor, !!status)}
              <span className="flex items-center gap-1 shrink-0">
                {labelShown && copyButton(vendor)}
                {status && <SendPill tone={status.tone} text={status.text} />}
              </span>
            </div>
            {status?.note && <p className={`text-xs leading-snug mb-1.5 [@media(hover:none)]:mt-2 ${status.tone === 'bad' ? 'text-red-700 dark:text-red-400' : 'text-amber-800 dark:text-amber-400'}`}>{status.note}</p>}
          </>
        ) : null}
        {repeat && (
          <p className="text-xs leading-snug mb-1.5 text-amber-800 dark:text-amber-400">
            <span className="font-semibold">Redan skickat samma dag ({repeat.at}):</span> {linesText(repeat.lines)}
          </p>
        )}
        <Collapse open={isMultiVendor && !!status && (status.needsYou || isOpen)}>{renderVendorActions(vendor, items)}</Collapse>
        <Collapse open={isMultiVendor && showNotifyVendor === vendor}>
          <div className="flex flex-wrap gap-1.5 pb-2">{renderNotifyActions(vendor)}</div>
        </Collapse>
        <Collapse open={folded && isOpen}>
          <button onClick={() => { closeVendor(vendor); void markVendorDone(vendor, false, allVendorNames) }}
            className="my-1.5 h-7 [@media(hover:none)]:h-10 px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900 transition-colors">
            Ångra klar
          </button>
        </Collapse>
        <Collapse open={!folded || isOpen}>
          <div className={`transition-opacity duration-300 ${isVendorDone ? 'opacity-60' : ''}`}>
            {renderItems(items)}
          </div>
        </Collapse>
        {/* Med status finns beställningsknappen vid rubriken, eller i foten när ordern går av sig själv */}
        {vendor === chefsVendorName && renderChefsControls(!status || (!isMultiVendor && status.needsYou))}
        {vendor === tingstadVendorName && (
          <SmoothSwap id={[isVendorDone, tingstadUnsure, !!tingstadPayment, !!tingstadList, !!tingstadList?.address].join()}>{renderTingstadControls()}</SmoothSwap>
        )}
      </div>
      </CollapseItem>
    )
  }

  return (
    <motion.div ref={ref} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8, transition: { duration: 0.2, ease: SMOOTH } }} transition={MOVE} className="relative">
    <SmoothSwap id="full" className="rounded-2xl">
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`transition-opacity duration-200 ${!isPending ? 'opacity-60 dark:opacity-75 hover:opacity-100' : ''}`}
    >

      <div onClick={isMultiVendor ? undefined : cardClick(firstVendor)} className={`relative z-10 rounded-2xl border shadow-sm transition-[background-color,border-color,box-shadow] duration-300 ${onToggle ? 'cursor-pointer' : ''} ${cardBg} ${cardBorder}`}>
        <div className="px-3 pt-2 pb-1 flex items-center gap-1.5 rounded-t-2xl min-w-0">
          {onToggle && !isMultiVendor && (
            <button onClick={e => { e.stopPropagation(); onToggle(firstVendor) }} className="shrink-0 mr-0.5 [@media(hover:none)]:p-1.5 [@media(hover:none)]:-m-1.5 [@media(hover:none)]:mr-0">{selectIcon(firstSelected)}</button>
          )}
          {!isPending && !isStopped && <CheckCircle size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" aria-label="Klar" />}
          <span className={`text-xs tabular-nums shrink-0 ${isStale ? 'text-red-600 dark:text-red-400 font-semibold' : `${statusBarClass} opacity-70`}`}>{time}</span>
          {isStale && <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" title="Väntat över 24h" />}
          <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate">{order.employee?.name ?? 'Unknown'}</span>
          {showLocation && <span className="text-xs text-slate-400 dark:text-zinc-500 truncate">· {locationName}</span>}
          {isStopped && <Ban size={12} className="text-slate-400 dark:text-zinc-500 shrink-0" aria-label="Stoppad — ingen beställning" />}
          <QtyFlagPill flags={orderFlags} />
          <span className="ml-auto" />
          {/* Single vendor without a label row: copy lives up here instead of on an otherwise empty row */}
          {!isMultiVendor && !showVendorLabel(firstVendor) && copyButton(firstVendor)}
          {isPending && (
            <button onClick={e => { e.stopPropagation(); setAdding(true) }} title="Lägg till produkt" aria-label="Lägg till produkt"
              className="p-1 [@media(hover:none)]:p-2 [@media(hover:none)]:-my-1 rounded-lg text-slate-400 dark:text-zinc-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950 transition-colors">
              <Plus size={14} />
            </button>
          )}
          {isPending && (
            <button onClick={handleStop} disabled={updateStatus.isPending} title="Stoppa — ingen beställning"
              className="p-1 [@media(hover:none)]:p-2 [@media(hover:none)]:-my-1 rounded-lg text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-200/60 dark:hover:bg-zinc-700 disabled:opacity-50 transition-colors">
              <Ban size={13} />
            </button>
          )}
          <button onClick={handleDelete} disabled={deleteOrder.isPending} title="Ta bort order"
            className="p-1 [@media(hover:none)]:p-2 [@media(hover:none)]:-my-1 rounded-lg text-red-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-100/60 dark:hover:bg-red-900 disabled:opacity-50 transition-colors">
            <Trash2 size={13} />
          </button>
          {!isPending && (
            <button onClick={() => setExpanded(false)} title="Fäll ihop"
              className="p-1 [@media(hover:none)]:p-2 [@media(hover:none)]:-my-1 rounded-lg text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-200/60 dark:hover:bg-zinc-700 transition-colors">
              <ChevronUp size={13} />
            </button>
          )}
        </div>

        <div className="px-3 pb-3 pt-1 space-y-2">
          {order.note && (
            <div className="flex items-start gap-2 bg-slate-50 dark:bg-zinc-800 rounded-xl p-2.5 text-xs text-slate-600 dark:text-zinc-300">
              <FileText size={12} className="text-slate-400 dark:text-zinc-500 mt-0.5 shrink-0" />
              {order.note}
            </div>
          )}
          <div><AnimatePresence initial={false}>{vendorEntries.map(renderVendorSection)}</AnimatePresence></div>
        </div>

        {/* Integrated action bar. Finished cards: Order always visible, Note/Ångra slide in on hover or via ⋯ */}
        <div className="border-t border-black/5 dark:border-zinc-800">
          <div className="flex divide-x divide-black/5 dark:divide-zinc-800 text-xs font-medium">
            {/* Flera leverantörer på tavlan: varje leverantör har sin egen Skicka */}
            {!(isMultiVendor && isPending && autoSend) && <button
              onClick={() => { void (goesLater ? sendNow(firstVendor) : toggleNotify(firstVendor)) }}
              disabled={orderVendors.length === 0 || (goesLater && sendingChefs)}
              className={`flex-1 flex items-center justify-center py-2 transition-colors disabled:opacity-30 ${!isPending || goesLater ? 'rounded-bl-2xl' : ''} ${showNotifyVendor === firstVendor ? 'bg-indigo-600 text-white' : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950'}`}
            >
              {goesLater ? 'Skicka nu' : 'Order'}
            </button>}
            {isPending ? (
              <button
                onClick={() => { setEditingNote(v => !v); setNoteVal(order.admin_note ?? '') }}
                className={`flex-1 flex items-center justify-center py-2 transition-colors ${goesLater ? (isMultiVendor ? 'rounded-b-2xl' : 'rounded-br-2xl') : ''} ${order.admin_note || editingNote ? 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950' : 'text-slate-500 dark:text-zinc-400 hover:bg-red-50 dark:hover:bg-red-950 hover:text-red-500 dark:hover:text-red-400'}`}
              >
                Note
              </button>
            ) : (
              <>
                <AnimatePresence initial={false}>
                  {(hovered || actionsPinned || editingNote) && (
                    <motion.div
                      key="more-actions"
                      initial={{ width: 0, opacity: 0 }}
                      animate={{ width: 'auto', opacity: 1 }}
                      exit={{ width: 0, opacity: 0 }}
                      transition={{ duration: 0.26, ease: SMOOTH }}
                      className="flex overflow-hidden divide-x divide-black/5 dark:divide-zinc-800 shrink-0"
                    >
                      <button
                        onClick={() => { setEditingNote(v => !v); setNoteVal(order.admin_note ?? '') }}
                        className={`px-4 py-2 whitespace-nowrap transition-colors ${order.admin_note || editingNote ? 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950' : 'text-slate-500 dark:text-zinc-400 hover:bg-red-50 dark:hover:bg-red-950 hover:text-red-500 dark:hover:text-red-400'}`}
                      >
                        Note
                      </button>
                      <button
                        onClick={handleReopen}
                        disabled={updateStatus.isPending}
                        className="px-4 py-2 whitespace-nowrap text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-30 transition-colors"
                      >
                        Ångra
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
                <button
                  onClick={() => setActionsPinned(v => !v)}
                  title="Fler åtgärder"
                  aria-expanded={hovered || actionsPinned}
                  className={`px-2.5 [@media(hover:none)]:px-4 py-2 rounded-br-2xl transition-colors ${actionsPinned ? 'text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-zinc-800' : 'text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800'}`}
                >
                  <MoreHorizontal size={14} />
                </button>
              </>
            )}
          </div>
          <Collapse open={!isMultiVendor && showNotifyVendor === firstVendor}>
            <div className="flex flex-wrap gap-1.5 px-2 py-1.5">{renderNotifyActions(firstVendor)}</div>
          </Collapse>
          {isPending && !goesLater && (
            <button
              onClick={() => { setExpanded(true); markAllVendorsDone(allVendorNames); handleComplete(); triggerCelebrate(); setTimeout(() => setExpanded(false), 900) }}
              disabled={updateStatus.isPending}
              className="w-full flex items-center justify-center py-2 rounded-b-2xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 transition-colors border-t border-black/5 dark:border-transparent"
            >
              Done
            </button>
          )}
        </div>

        {/* Confetti burst on Done */}
        <AnimatePresence>
          {celebrate && (
            <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center">
              {Array.from({ length: 14 }).map((_, i) => {
                const angle = (i / 14) * Math.PI * 2
                const dist = 70 + (i % 3) * 25
                const colors = ['#10b981', '#6366f1', '#f59e0b', '#ef4444', '#3b82f6']
                return (
                  <motion.span
                    key={i}
                    initial={{ x: 0, y: 0, scale: 1, opacity: 1 }}
                    animate={{ x: Math.cos(angle) * dist, y: Math.sin(angle) * dist, scale: 0, opacity: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.7, ease: 'easeOut' }}
                    className="absolute w-2 h-2 rounded-full"
                    style={{ backgroundColor: colors[i % colors.length] }}
                  />
                )
              })}
            </div>
          )}
        </AnimatePresence>
      </div>
    </div>

    {/* Admin note — edit or display */}
    <Collapse open={editingNote || !!order.admin_note} className="relative z-10">
      <SmoothSwap id={editingNote ? 'edit' : 'show'}>
        <div className="pt-1.5">
          {editingNote ? (
            <div className="bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-900 rounded-xl p-2.5 flex gap-2">
              <AlertCircle size={13} className="text-red-400 mt-0.5 shrink-0" />
              <textarea
                autoFocus
                value={noteVal}
                onChange={e => setNoteVal(e.target.value)}
                onBlur={saveNote}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveNote() } if (e.key === 'Escape') { setEditingNote(false); setNoteVal(order.admin_note ?? '') } }}
                placeholder="Anteckning… (Enter för att spara, Esc för att avbryta)"
                rows={2}
                className="flex-1 text-xs text-red-800 dark:text-red-300 bg-transparent resize-none focus:outline-none placeholder:text-red-300 dark:placeholder:text-red-700"
              />
            </div>
          ) : order.admin_note ? (
            <button onClick={() => { setEditingNote(true); setNoteVal(order.admin_note ?? '') }}
              className="w-full text-left bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-900 rounded-xl p-2.5 flex items-start gap-2 hover:bg-red-100 dark:hover:bg-red-900 transition-colors">
              <AlertCircle size={13} className="text-red-400 mt-0.5 shrink-0" />
              <span className="text-xs text-red-800 dark:text-red-300">{order.admin_note}</span>
            </button>
          ) : null}
        </div>
      </SmoothSwap>
    </Collapse>
    </SmoothSwap>

    {createPortal(
      <TingstadReviewDialog review={tingstadReview?.review ?? null} onAnswer={ok => tingstadReview?.answer(ok)} />,
      document.body,
    )}

    {isPending && (
      <AddItemModal
        order={order}
        open={adding}
        onClose={() => setAdding(false)}
        orderVendors={allVendorNames}
        effectiveVendor={effectiveVendor}
        // Leverantören var redan klarmarkerad — nya raden är inte beställd, så den ska skickas igen
        onAdded={vendor => { if (doneVendors.has(vendor)) markVendorDone(vendor, false) }}
      />
    )}
    </motion.div>
  )
})

export default OrderCard
