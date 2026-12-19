import { useState, useEffect, useRef, useMemo } from 'react'
import { flushSync } from 'react-dom'
import { useParams, Link, useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { motion, AnimatePresence } from 'framer-motion'
import { ChefHat, Bell, MapPin, X, ChevronDown, LayoutDashboard, User } from 'lucide-react'
import LocationSelector from '../components/employee/LocationSelector'
import EmployeeSelector from '../components/employee/EmployeeSelector'
import CartBar from '../components/employee/CartBar'
import OrderModal from '../components/employee/OrderModal'
import OrderToday from '../components/employee/OrderToday'
import LocationOrders from '../components/employee/LocationOrders'
import AllGoods, { REVIEW_ID } from '../components/employee/AllGoods'
import NoOrderButton from '../components/employee/NoOrderButton'
import LanguagePicker from '../components/employee/LanguagePicker'
import ReminderOptIn from '../components/employee/ReminderOptIn'
import Collapse from '../components/ui/Collapse'
import Spinner from '../components/ui/Spinner'
import { useLocationAlarms } from '../hooks/useLocationAlarms'
import { useAdminLocations } from '../hooks/useAdminData'
import { useEmployees } from '../hooks/useEmployees'
import { useLocationOrders } from '../hooks/useOrders'
import { useOrderPlan, useToday } from '../hooks/useOrderHistory'
import { useCartStore } from '../store/cartStore'
import { useLanguageStore, useStaffText } from '../store/languageStore'
import { supabase } from '../lib/supabase'
import { NO_ORDER_BUTTON_VENDOR, parseReminderParams, stockholmDay } from '../lib/orderFlow'
import { toSlug } from '../lib/slug'
import type { LocationAlarm } from '../hooks/useLocationAlarms'

// ── Alarm sound (Web Audio API) ───────────────────────────────────────────────

function useAlarmSound(playing: boolean) {
  const stopRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!playing) {
      stopRef.current?.()
      stopRef.current = null
      return
    }

    let active = true
    let ctx: AudioContext | null = null

    const start = () => {
      ctx = new AudioContext()

      const beep = () => {
        if (!active || !ctx) return
        // Two-tone beep: high then low
        const tones = [880, 660]
        tones.forEach((freq, i) => {
          const osc = ctx!.createOscillator()
          const gain = ctx!.createGain()
          osc.connect(gain)
          gain.connect(ctx!.destination)
          osc.type = 'sine'
          osc.frequency.value = freq
          const t = ctx!.currentTime + i * 0.18
          gain.gain.setValueAtTime(0, t)
          gain.gain.linearRampToValueAtTime(0.35, t + 0.02)
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16)
          osc.start(t)
          osc.stop(t + 0.16)
        })
        setTimeout(() => { if (active) beep() }, 1200)
      }

      beep()
    }

    start()
    stopRef.current = () => { active = false; ctx?.close() }
    return () => { active = false; ctx?.close() }
  }, [playing])
}

// ── Alarm modal ───────────────────────────────────────────────────────────────

function AlarmModal({ locationId }: { locationId: string }) {
  const t = useStaffText()
  const { data: alarms } = useLocationAlarms(locationId)
  const [active, setActive] = useState<LocationAlarm | null>(null)
  const fired = useRef(new Set<string>())

  useAlarmSound(!!active)

  useEffect(() => {
    if (!alarms) return

    const check = () => {
      const now = new Date()
      const day = now.getDay()
      const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      const minuteKey = `${now.toDateString()}-${currentTime}`

      for (const alarm of alarms) {
        if (!alarm.active || !alarm.days.includes(day) || alarm.time !== currentTime) continue
        const key = `${alarm.id}-${minuteKey}`
        if (!fired.current.has(key)) {
          fired.current.add(key)
          setActive(alarm)
          return
        }
      }
    }

    check()
    const id = setInterval(check, 15_000)
    return () => clearInterval(id)
  }, [alarms])

  const dismiss = () => setActive(null)

  return (
    <AnimatePresence>
      {active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          {/* Backdrop */}
          <motion.div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          />

          {/* Modal */}
          <motion.div
            className="relative bg-white dark:bg-zinc-900 rounded-3xl p-8 w-full max-w-sm shadow-2xl text-center space-y-6"
            initial={{ opacity: 0, scale: 0.8, y: 32 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: { type: 'spring', damping: 18, stiffness: 280 } }}
            exit={{ opacity: 0, scale: 0.9, y: 16, transition: { duration: 0.2 } }}
          >
            <button
              onClick={dismiss}
              className="absolute top-4 right-4 p-1.5 rounded-xl text-slate-300 dark:text-zinc-600 hover:text-slate-500 dark:hover:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <X size={16} />
            </button>

            {/* Animated bell */}
            <div className="relative flex items-center justify-center mx-auto w-24 h-24">
              {/* Pulse rings */}
              {[0, 1, 2].map(i => (
                <motion.div
                  key={i}
                  className="absolute inset-0 rounded-full bg-amber-300/40 dark:bg-amber-900"
                  animate={{ scale: [1, 1.8], opacity: [0.6, 0] }}
                  transition={{ duration: 1.4, repeat: Infinity, delay: i * 0.45, ease: 'easeOut' }}
                />
              ))}
              <div className="w-20 h-20 bg-amber-100 dark:bg-amber-900 rounded-full flex items-center justify-center relative z-10">
                <motion.div
                  animate={{ rotate: [0, -18, 18, -14, 14, -8, 8, 0] }}
                  transition={{ duration: 0.7, repeat: Infinity, repeatDelay: 0.8 }}
                >
                  <Bell size={36} className="text-amber-500" />
                </motion.div>
              </div>
            </div>

            <div>
              <motion.h2
                className="text-2xl font-bold text-slate-900 dark:text-zinc-100"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0, transition: { delay: 0.15 } }}
              >
                {active.label}
              </motion.h2>
              <motion.p
                className="text-slate-400 dark:text-zinc-500 text-sm mt-1.5"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: { delay: 0.25 } }}
              >
                {t.alarm}
              </motion.p>
            </div>

            <motion.div
              className="flex gap-3"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: { delay: 0.3 } }}
            >
              <button
                onClick={dismiss}
                className="flex-1 py-3.5 rounded-2xl border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 text-sm font-medium hover:bg-slate-50 dark:hover:bg-zinc-800 active:scale-95 transition-all"
              >
                {t.alarmSkip}
              </button>
              <button
                onClick={dismiss}
                className="flex-1 py-3.5 rounded-2xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 active:scale-95 transition-all"
              >
                {t.alarmOrder}
              </button>
            </motion.div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

const LS_LOCATION = 'order_location_id'
const LS_EMPLOYEE = 'order_employee_id'

const NONE: string[] = []
const sameVendor = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export default function OrderPage() {
  const t = useStaffText()
  const language = useLanguageStore(s => s.language)
  const { slug } = useParams<{ slug?: string }>()
  const { data: locations } = useAdminLocations()

  // Resolve locationId from slug or localStorage
  const fixedLocation = !!slug
  const resolvedId = slug
    ? (locations?.find(l => toSlug(l.name) === slug)?.id ?? '')
    : (localStorage.getItem(LS_LOCATION) ?? '')

  const [locationId, setLocationId] = useState('')
  const [pickedEmployee, setEmployeeId] = useState('')
  const [cartOpen, setCartOpen] = useState(false)
  // Arket längst ner: byt butik eller byt namn
  const [picker, setPicker] = useState<'store' | 'name' | null>(null)

  // Varorna AI-förslaget har lagt i korgen. De ligger i korgens minne, så de följer med till
  // Backoffice och tillbaka, men gäller bara den här butiken och dagen.
  const today = useToday()
  const { suggestion, setSuggestion } = useCartStore()
  // AI-förslaget kan stängas av per butik i Backoffice (locations.ai_suggestions, migration 054)
  const aiOn = locations?.find(l => l.id === locationId)?.ai_suggestions !== false
  const review = aiOn && suggestion?.locationId === locationId && suggestion.day === today ? suggestion.ids : NONE
  useEffect(() => {
    if (!suggestion || !locationId) return
    if (suggestion.locationId !== locationId) {
      // Förslaget gällde en annan butik: varorna ska inte följa med hit
      const { removeItem } = useCartStore.getState()
      suggestion.ids.forEach(removeItem)
      setSuggestion(null)
    } else if (suggestion.day !== today) {
      // Midnatt: det som ligger i korgen ligger kvar, men räknas inte längre till förslaget
      setSuggestion(null)
    }
  }, [suggestion, setSuggestion, locationId, today])
  const handleReview = (ids: string[], jump: boolean) => {
    const next = { locationId, day: today, ids }
    if (!jump) { setSuggestion(next); return }
    flushSync(() => setSuggestion(next)) // listan måste finnas innan skärmen kan flyttas dit
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document.getElementById(REVIEW_ID)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' })
  }

  // Länk från en påminnelse: ?leverantor=Kho&anstalld=<id>&paminn=<token>
  const { search } = useLocation()
  const reminder = useMemo(() => parseReminderParams(search), [search])
  const { data: locEmployees } = useEmployees(locationId || undefined)
  // En gammal påminnelselänk kan gälla någon som slutat eller bytt butik: då får man välja namn
  const employeeName = locEmployees?.find(e => e.id === pickedEmployee)?.name ?? ''
  const employeeId = locEmployees && !employeeName ? '' : pickedEmployee

  // Set locationId once locations load (needed for slug-based pages)
  useEffect(() => {
    if (resolvedId) setLocationId(resolvedId)
  }, [resolvedId])

  useEffect(() => {
    if (locationId && !fixedLocation) localStorage.setItem(LS_LOCATION, locationId)
  }, [locationId, fixedLocation])

  useEffect(() => {
    if (employeeId) localStorage.setItem(LS_EMPLOYEE, employeeId)
  }, [employeeId])

  // Påminnelsen gällde en viss person: välj hen direkt
  useEffect(() => {
    const id = reminder.employeeId
    if (id && locationId) setEmployeeId(prev => prev || id)
  }, [reminder.employeeId, locationId])

  // Notisen är öppnad: stoppar SMS-reserven (service workern gör samma sak vid tryck)
  useEffect(() => {
    if (reminder.token) supabase.rpc('mark_reminder_opened', { p_token: reminder.token }).then(() => {}, () => {})
  }, [reminder.token])

  // Läggs sidan på hemskärmen ska appen starta på just den här sidan, inte i backoffice.
  // manifest-staff.json saknar start_url, så den sparade adressen blir sidans egen.
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
    if (!link) return
    const before = link.getAttribute('href')
    link.setAttribute('href', '/manifest-staff.json')
    return () => { if (before) link.setAttribute('href', before) }
  }, [])

  // Språket på sidan: webbläsaren ska inte erbjuda sig att översätta, och skärmläsare läser rätt
  useEffect(() => {
    const before = document.documentElement.lang
    document.documentElement.lang = language
    return () => { document.documentElement.lang = before }
  }, [language])

  const handleLocationChange = (id: string) => {
    if (id === locationId) return
    setLocationId(id)
    setEmployeeId('')
    localStorage.removeItem(LS_EMPLOYEE)
  }

  const locationName = locations?.find(l => l.id === locationId)?.name

  const plan = useOrderPlan(locationId, today)
  const { data: recentOrders } = useLocationOrders(locationId)
  // Den listan hämtas var 30:e sekund. Dyker en ny order upp (en kollega på en annan telefon)
  // hämtas historiken om, så att förslaget vet vad som redan är beställt.
  const newestOrder = recentOrders?.length ? `${locationId} ${recentOrders[0].id}` : ''
  const seenOrder = useRef('')
  const qc = useQueryClient()
  useEffect(() => {
    if (!newestOrder) return
    const changed = seenOrder.current.startsWith(`${locationId} `) && seenOrder.current !== newestOrder
    seenOrder.current = newestOrder
    if (changed) qc.invalidateQueries({ queryKey: ['order-history', locationId] })
  }, [newestOrder, locationId, qc])
  const noOrderTold = recentOrders?.some(o => o.no_order_vendor === NO_ORDER_BUTTON_VENDOR && stockholmDay(o.created_at) === today) ?? false

  // Det påminnelsen gällde och som fortfarande saknas
  const missing = reminder.vendors.filter(v =>
    !plan.plans.some(p => p.orderedToday && sameVendor(p.vendor, v))
    && !(noOrderTold && sameVendor(v, NO_ORDER_BUTTON_VENDOR)))
  const reminded = plan.plans
    .filter(p => p.usual.length > 0 && !p.orderedToday && missing.some(v => sameVendor(v, p.vendor)))
    .map(p => p.vendor)
  const ready = locationId && employeeId

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-zinc-950">
      {locationId && <AlarmModal locationId={locationId} />}

      {/* Scroll gradient fade (the top one hangs under the header) */}
      <div className="fixed bottom-0 left-0 right-0 h-28 bg-gradient-to-t from-slate-50 dark:from-zinc-950 to-transparent pointer-events-none z-20" />

      <header className="bg-white dark:bg-zinc-900 border-b border-slate-100 dark:border-zinc-800 sticky top-0 z-30">
        <div className="absolute top-full left-0 right-0 h-6 bg-gradient-to-b from-slate-50 dark:from-zinc-950 to-transparent pointer-events-none" />
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center gap-2 sm:gap-3">
          <div className="w-9 h-9 bg-indigo-600 rounded-xl flex items-center justify-center shrink-0">
            <ChefHat size={20} className="text-white" />
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="font-bold text-slate-900 dark:text-zinc-100 leading-tight">Staff Orders</h1>
            {locationId && locationName ? (
              <div className="flex items-center gap-3 text-sm text-indigo-600 dark:text-indigo-400">
                <button onClick={() => setPicker('store')} aria-label={`${t.changeStore}: ${locationName}`} className="min-w-0 min-h-[36px] inline-flex items-center gap-1">
                  <MapPin size={12} className="hidden sm:block shrink-0" /> <span className="truncate">{locationName}</span> <ChevronDown size={12} className="shrink-0" />
                </button>
                {employeeName && (
                  <button onClick={() => setPicker('name')} aria-label={`${t.changeName}: ${employeeName}`} className="shrink-0 max-w-[50%] min-h-[36px] inline-flex items-center gap-1">
                    <User size={12} className="hidden sm:block shrink-0" /> <span className="truncate">{employeeName}</span> <ChevronDown size={12} className="shrink-0" />
                  </button>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-zinc-400">{t.subtitle}</p>
            )}
          </div>
          <LanguagePicker />
          <Link
            to="/admin"
            title="Backoffice"
            className="flex items-center gap-1.5 px-2 sm:px-3 py-2 rounded-xl text-xs font-medium text-slate-500 dark:text-zinc-400 hover:text-indigo-700 dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 transition-colors shrink-0"
          >
            <LayoutDashboard size={14} />
            <span className="hidden sm:inline">Backoffice</span>
          </Link>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-4">
        {/* Senaste beställningar: alltid överst och alltid synliga */}
        {locationId && <LocationOrders locationId={locationId} />}

        {!ready && <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm p-5 space-y-5">
          {!fixedLocation && (
            <LocationSelector selected={locationId} onSelect={handleLocationChange} />
          )}
          <Collapse open={!!locationId} className="!mt-0">
            <div className={fixedLocation ? '' : 'mt-5 border-t border-slate-100 dark:border-zinc-800 pt-5'}>
              <EmployeeSelector
                locationId={locationId}
                selected={employeeId}
                onSelect={setEmployeeId}
              />
            </div>
          </Collapse>
        </div>}

        <AnimatePresence>
          {ready ? (
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
              className="space-y-4"
            >
              {missing.length > 0 && !plan.isLoading && (
                <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-4 py-3 flex items-start gap-3">
                  <Bell size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">
                      {t.reminderMissing(missing)}
                    </p>
                    <p className="text-xs text-amber-800 dark:text-amber-200 mt-0.5">
                      {reminded.length && review.length ? t.reminderInCart : t.reminderAdd}
                    </p>
                    {missing.some(v => sameVendor(v, NO_ORDER_BUTTON_VENDOR)) && (
                      <div className="mt-2">
                        <NoOrderButton locationId={locationId} employeeId={employeeId} locationName={locationName ?? ''} />
                      </div>
                    )}
                  </div>
                </div>
              )}
              {plan.isLoading ? (
                <div className="flex justify-center py-16"><Spinner size={32} /></div>
              ) : (
                <>
                  {aiOn && <OrderToday
                    key={`${locationId} ${today}`}
                    plan={plan}
                    locationId={locationId}
                    employeeId={employeeId}
                    locationName={locationName ?? ''}
                    reminded={reminded}
                    reminderKey={reminder.token ?? search}
                    noOrderTold={noOrderTold}
                    review={review}
                    onReview={handleReview}
                  />}
                  <ReminderOptIn employeeId={employeeId} employeeName={employeeName} />
                  <AllGoods
                    plan={plan}
                    locationId={locationId}
                    employeeId={employeeId}
                    locationName={locationName ?? ''}
                    noOrderTold={noOrderTold}
                    review={review}
                    ai={aiOn}
                  />
                </>
              )}
            </motion.div>
          ) : (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="text-center py-16 text-slate-400 dark:text-zinc-500 text-sm"
            >
              {!locationId ? t.startWithStore : t.startWithName}
            </motion.div>
          )}
        </AnimatePresence>

        <div className="h-24" />
      </main>

      {ready && (
        <>
          <CartBar onOpen={() => setCartOpen(true)} />
          <OrderModal
            open={cartOpen}
            onClose={() => {
              setCartOpen(false)
              // Skickad: upp till rutan, där det står vad som är beställt
              if (!useCartStore.getState().items.length) window.scrollTo({ top: 0 })
            }}
            locationId={locationId}
            employeeId={employeeId}
          />
        </>
      )}

      {/* Store / name picker bottom sheet */}
      <AnimatePresence>
        {picker && (
          <div className="fixed inset-0 z-50 flex items-end justify-center">
            <motion.div
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setPicker(null)}
            />
            <motion.div
              className="relative bg-white dark:bg-zinc-900 rounded-t-3xl p-6 w-full max-w-lg shadow-2xl"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 300 }}
            >
              <div className="flex items-center justify-between mb-5">
                <h2 className="font-semibold text-slate-900 dark:text-zinc-100">{picker === 'store' ? t.changeStore : t.changeName}</h2>
                <button onClick={() => setPicker(null)} aria-label={t.close} className="p-3 -m-1.5 rounded-xl text-slate-400 dark:text-zinc-500 hover:text-slate-600 dark:hover:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">
                  <X size={16} />
                </button>
              </div>
              {picker === 'store' ? (
                <LocationSelector selected={locationId} onSelect={id => { handleLocationChange(id); setPicker(null) }} />
              ) : (
                <EmployeeSelector locationId={locationId} selected={employeeId} onSelect={id => { setEmployeeId(id); setPicker(null) }} />
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  )
}
