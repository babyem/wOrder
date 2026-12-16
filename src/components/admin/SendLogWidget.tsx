import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Mail, MessageSquare, ScrollText, CheckCircle2, XCircle, ChevronRight, Clock, Bell, Smartphone, Zap, FlaskConical, ShoppingBag } from 'lucide-react'
import Modal from '../ui/Modal'
import Spinner from '../ui/Spinner'
import { useSendLog } from '../../hooks/useSendLog'
import { useReminderLog, useAutoSends, type AutoSendRow } from '../../hooks/useOrderFlow'
import { useAdminLocations } from '../../hooks/useAdminData'
import type { SendLogEntry } from '../../lib/sendLog'
import { groupReminders, reminderStatusText, ROLE_TEXT, STEP_TEXT, type ReminderNotice } from '../../lib/reminderLog'

const TZ = 'Europe/Stockholm'

function stockholmDay(d: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

function stockholmTime(d: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
}

const todayKey = () => stockholmDay(new Date())
const yesterdayKey = () => stockholmDay(new Date(Date.now() - 86_400_000))

// Idag → bara klockslag, igår → "Igår 14:32", äldre → "12/9 14:32".
function formatWhen(iso: string): string {
  const d = new Date(iso)
  const day = stockholmDay(d)
  if (day === todayKey()) return stockholmTime(d)
  if (day === yesterdayKey()) return `Igår ${stockholmTime(d)}`
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, day: 'numeric', month: 'numeric' }).format(d)
  return `${date} ${stockholmTime(d)}`
}

function formatFull(iso: string): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}

// Rubrik per dag i historiken: "Idag", "Igår", annars "ons 24 sep".
function dayHeading(day: string): string {
  if (day === todayKey()) return 'Idag'
  if (day === yesterdayKey()) return 'Igår'
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${day}T12:00:00`))
}

const VIA: Record<SendLogEntry['channel'], { icon: typeof Mail; to: string; tone: string }> = {
  email: { icon: Mail, to: 'Mail till', tone: 'text-indigo-500 dark:text-indigo-400' },
  sms: { icon: MessageSquare, to: 'SMS till', tone: 'text-emerald-500 dark:text-emerald-400' },
  chefs: { icon: ShoppingBag, to: 'Beställt på kundnummer', tone: 'text-blue-500 dark:text-blue-400' },
}

function recipient(e: SendLogEntry): string {
  return e.contact_label || e.contact_value
}

// Utskick till leverantörer och påminnelser till personalen i samma lista, nyast först.
type LogItem = { kind: 'send'; at: string; e: SendLogEntry } | { kind: 'reminder'; at: string; n: ReminderNotice }

/**
 * Torrkörningens rader (order_auto_sends): det som skulle ha skickats, visat som ett utskick. Flera
 * ordrar till samma leverantör blir ett meddelande, så raderna med samma text visas som ett.
 */
function dryEntries(rows: AutoSendRow[], locationName: (id: string) => string): SendLogEntry[] {
  const byMessage = new Map<string, SendLogEntry>()
  for (const r of rows) {
    if (r.status !== 'dry') continue
    const where = r.location_id ? locationName(r.location_id) : ''
    const key = `${r.day}|${r.vendor}|${r.contact_value ?? ''}|${r.body ?? r.id}`
    const entry = byMessage.get(key)
    if (entry) {
      if (where && !entry.location_names.includes(where)) entry.location_names.push(where)
      entry.order_ids.push(r.order_id)
      continue
    }
    byMessage.set(key, {
      id: `dry-${r.id}`,
      sent_at: r.created_at,
      vendor_name: r.vendor,
      location_names: where ? [where] : [],
      channel: r.channel ?? 'email',
      contact_value: r.contact_value ?? '',
      contact_label: null,
      order_ids: [r.order_id],
      subject: r.channel === 'sms' ? null : r.subject,
      body: r.body,
      status: 'dry' as const,
      error: null,
      auto: true,
    })
  }
  return [...byMessage.values()]
}

const sendNote = (e: SendLogEntry) => (e.status === 'dry' ? ' · torrkörning, inte skickat' : e.auto ? ' · automatiskt' : '')

function mergeLog(sends: SendLogEntry[], reminders: ReminderNotice[]): LogItem[] {
  return [
    ...sends.map(e => ({ kind: 'send' as const, at: e.sent_at, e })),
    ...reminders.map(n => ({ kind: 'reminder' as const, at: n.sent_at, n })),
  ].sort((a, b) => b.at.localeCompare(a.at))
}

const itemKey = (item: LogItem) => (item.kind === 'send' ? item.e.id : `r-${item.n.token}`)

function useLocationNames(): (id: string) => string {
  const { data } = useAdminLocations()
  return id => data?.find(l => l.id === id)?.name ?? ''
}

function StatusIcons({ e, size = 11 }: { e: SendLogEntry; size?: number }) {
  const { icon: Icon, tone } = VIA[e.channel]
  return (
    <>
      {e.auto && <Zap size={size} className="shrink-0 text-indigo-500 dark:text-indigo-400" aria-label="Automatiskt utskick" />}
      <Icon size={size} className={`shrink-0 ${tone}`} />
      {e.status === 'dry'
        ? <FlaskConical size={size} className="shrink-0 text-slate-400 dark:text-zinc-500" aria-label="Torrkörning: inte skickat" />
        : e.status === 'failed'
        ? <XCircle size={size} className="shrink-0 text-red-500 dark:text-red-400" aria-label="Misslyckades" />
        : e.status === 'pending'
          ? <Clock size={size} className="shrink-0 text-slate-400 dark:text-zinc-500" aria-label="Inte bekräftat" />
          : <CheckCircle2 size={size} className="shrink-0 text-emerald-500 dark:text-emerald-400" aria-label="Skickat" />}
    </>
  )
}

/** Påminnelsen nådde ingen. Ett SMS som väntar på Macen räknas inte dit. */
const notDelivered = (n: ReminderNotice) => n.status === 'failed' || n.status === 'no_contact'

function ReminderIcons({ n, size = 11 }: { n: ReminderNotice; size?: number }) {
  const Via = n.channel === 'sms' ? MessageSquare : Smartphone
  const bad = notDelivered(n)
  // Ett skickat SMS är klart; en push är klar när den har öppnats
  const done = n.status === 'sent' && (n.channel === 'sms' || !!n.opened_at)
  return (
    <>
      <Bell size={size} className="shrink-0 text-amber-500 dark:text-amber-400" aria-label="Påminnelse" />
      {n.channel !== 'none' && <Via size={size} className="shrink-0 text-slate-400 dark:text-zinc-500" />}
      {bad
        ? <XCircle size={size} className="shrink-0 text-red-500 dark:text-red-400" aria-label={reminderStatusText(n)} />
        : done
          ? <CheckCircle2 size={size} className="shrink-0 text-emerald-500 dark:text-emerald-400" aria-label={n.channel === 'sms' ? 'Skickat' : 'Öppnad'} />
          : <Clock size={size} className="shrink-0 text-slate-400 dark:text-zinc-500" aria-label={n.status === 'queued' ? 'Väntar på Macen' : 'Inte öppnad än'} />}
    </>
  )
}

const reminderTitle = (n: ReminderNotice) => `${STEP_TEXT[n.step]} · ${n.vendors.join(', ')}`

// Senaste utskicken till leverantörer — "12:40 ✉ ✓ / Martin & Servera" — och påminnelser till
// personalen. Widgeten visar bara idag och igår; klick på rubriken öppnar hela historiken,
// klick på en rad meddelandet.
export function SendLogWidget() {
  const { data, isLoading, isError } = useSendLog({ sinceHours: 48 })
  const { data: reminderRows } = useReminderLog({ sinceHours: 48 })
  const { data: autoRows } = useAutoSends({ sinceHours: 48 })
  const locationName = useLocationNames()
  const [selected, setSelected] = useState<SendLogEntry | null>(null)
  const [selectedReminder, setSelectedReminder] = useState<ReminderNotice | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)

  const isRecent = (iso: string) => {
    const day = stockholmDay(new Date(iso))
    return day === todayKey() || day === yesterdayKey()
  }
  const recent = mergeLog(
    [...(data ?? []), ...dryEntries(autoRows ?? [], locationName)].filter(e => isRecent(e.sent_at)),
    groupReminders(reminderRows ?? []).filter(n => isRecent(n.sent_at)),
  )

  return (
    <div className="mx-1 mt-3 mb-2 rounded-xl bg-slate-50 dark:bg-zinc-800 border border-slate-100 dark:border-zinc-800 p-3">
      <button
        onClick={() => setHistoryOpen(true)}
        title="Visa hela loggen"
        className="w-full flex items-center gap-1.5 mb-2 -mx-1 px-1 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-700/60 transition-colors"
      >
        <ScrollText size={13} className="text-indigo-500 dark:text-indigo-400" />
        <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Logg</span>
        <ChevronRight size={12} className="ml-auto text-slate-300 dark:text-zinc-600" />
      </button>

      {isLoading && (
        <div className="space-y-1.5">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-3 bg-slate-200 dark:bg-zinc-700 rounded animate-pulse" style={{ width: `${55 + i * 12}%` }} />
          ))}
        </div>
      )}

      {isError && <p className="text-xs text-red-400">Kunde inte hämta loggen</p>}

      {data && recent.length === 0 && (
        <p className="text-xs text-slate-400 dark:text-zinc-500">Inga utskick idag eller igår</p>
      )}

      {recent.length > 0 && (
        <ul className="space-y-0.5 -mx-1">
          {recent.map(item => {
            if (item.kind === 'reminder') {
              const n = item.n
              const bad = notDelivered(n)
              const where = locationName(n.location_id)
              return (
                <li key={itemKey(item)}>
                  <button
                    onClick={() => setSelectedReminder(n)}
                    title={`${where ? `${where} · ` : ''}${n.recipient} · ${reminderStatusText(n)}`}
                    className="w-full text-left text-xs leading-tight px-1 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-700/60 transition-colors"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="tabular-nums text-slate-400 dark:text-zinc-500">{formatWhen(n.sent_at)}</span>
                      <ReminderIcons n={n} />
                    </div>
                    <div className={`truncate font-medium ${bad ? 'text-red-500 dark:text-red-400' : 'text-slate-700 dark:text-zinc-200'}`}>
                      {reminderTitle(n)}
                    </div>
                  </button>
                </li>
              )
            }
            const e = item.e
            const failed = e.status === 'failed'
            const where = e.location_names.join(', ')
            return (
              <li key={itemKey(item)}>
                <button
                  onClick={() => setSelected(e)}
                  title={`${where ? `${where} · ` : ''}${VIA[e.channel].to} ${recipient(e)}${sendNote(e)}${failed && e.error ? ` · ${e.error}` : ''}`}
                  className="w-full text-left text-xs leading-tight px-1 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-700/60 transition-colors"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="tabular-nums text-slate-400 dark:text-zinc-500">{formatWhen(e.sent_at)}</span>
                    <StatusIcons e={e} />
                  </div>
                  <div className={`truncate font-medium ${failed ? 'text-red-500 dark:text-red-400' : 'text-slate-700 dark:text-zinc-200'}`}>
                    {e.vendor_name}
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {/* Portal: i mobilmenyn ligger widgeten inuti en transformerad drawer, där skulle
          en fixed modal annars fastna innanför drawerns 256px. */}
      {createPortal(
        <>
          <SendLogHistoryModal
            open={historyOpen}
            onClose={() => setHistoryOpen(false)}
            onSelect={setSelected}
            onSelectReminder={setSelectedReminder}
          />
          <SendLogDetailModal entry={selected} onClose={() => setSelected(null)} />
          <ReminderDetailModal notice={selectedReminder} onClose={() => setSelectedReminder(null)} />
        </>,
        document.body,
      )}
    </div>
  )
}

// Hela historiken, grupperad per dag. Hämtas först när modalen öppnas.
function SendLogHistoryModal({ open, onClose, onSelect, onSelectReminder }: {
  open: boolean
  onClose: () => void
  onSelect: (e: SendLogEntry) => void
  onSelectReminder: (n: ReminderNotice) => void
}) {
  const { data, isLoading, isError } = useSendLog({ limit: 300, enabled: open })
  const { data: reminderRows } = useReminderLog({ limit: 300, enabled: open })
  const { data: autoRows } = useAutoSends({ sinceHours: 30 * 24, enabled: open })
  const locationName = useLocationNames()

  const items = mergeLog([...(data ?? []), ...dryEntries(autoRows ?? [], locationName)], groupReminders(reminderRows ?? []))
  const groups: { day: string; items: LogItem[] }[] = []
  for (const item of items) {
    const day = stockholmDay(new Date(item.at))
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.items.push(item)
    else groups.push({ day, items: [item] })
  }

  return (
    <Modal open={open} onClose={onClose} title="Logg" maxWidth="max-w-md">
      <div className="-m-6 max-h-[70vh] overflow-auto">
        {isLoading && <div className="flex justify-center py-8"><Spinner size={24} /></div>}
        {isError && <p className="p-6 text-sm text-red-500">Kunde inte hämta loggen</p>}
        {data && items.length === 0 && <p className="p-6 text-sm text-slate-400 dark:text-zinc-500">Inga utskick ännu</p>}
        {groups.map(g => (
          <div key={g.day}>
            <div className="sticky top-0 bg-slate-50 dark:bg-zinc-800 px-6 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400 border-y border-slate-100 dark:border-zinc-800">
              {dayHeading(g.day)}
            </div>
            <ul>
              {g.items.map(item => {
                if (item.kind === 'reminder') {
                  const n = item.n
                  const bad = notDelivered(n)
                  const where = locationName(n.location_id)
                  return (
                    <li key={itemKey(item)}>
                      <button
                        onClick={() => onSelectReminder(n)}
                        className="w-full text-left flex items-center gap-3 px-6 py-2 hover:bg-slate-50 dark:hover:bg-zinc-800/60 transition-colors"
                      >
                        <span className="tabular-nums text-xs text-slate-400 dark:text-zinc-500 w-10 shrink-0">{stockholmTime(new Date(n.sent_at))}</span>
                        <span className="flex items-center gap-1 shrink-0"><ReminderIcons n={n} size={12} /></span>
                        <span className="min-w-0 flex-1">
                          <span className={`block text-sm font-medium truncate ${bad ? 'text-red-600 dark:text-red-400' : 'text-slate-800 dark:text-zinc-100'}`}>
                            {reminderTitle(n)}
                          </span>
                          <span className="block text-xs text-slate-400 dark:text-zinc-500 truncate">
                            {where ? `${where} · ` : ''}{n.recipient} · {reminderStatusText(n)}
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                }
                const e = item.e
                const failed = e.status === 'failed'
                const where = e.location_names.join(', ')
                return (
                  <li key={itemKey(item)}>
                    <button
                      onClick={() => onSelect(e)}
                      className="w-full text-left flex items-center gap-3 px-6 py-2 hover:bg-slate-50 dark:hover:bg-zinc-800/60 transition-colors"
                    >
                      <span className="tabular-nums text-xs text-slate-400 dark:text-zinc-500 w-10 shrink-0">{stockholmTime(new Date(e.sent_at))}</span>
                      <span className="flex items-center gap-1 shrink-0"><StatusIcons e={e} size={12} /></span>
                      <span className="min-w-0 flex-1">
                        <span className={`block text-sm font-medium truncate ${failed ? 'text-red-600 dark:text-red-400' : 'text-slate-800 dark:text-zinc-100'}`}>
                          {e.vendor_name}
                        </span>
                        <span className="block text-xs text-slate-400 dark:text-zinc-500 truncate">
                          {where ? `${where} · ` : ''}{recipient(e)}{sendNote(e)}{failed && e.error ? ` · ${e.error}` : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </Modal>
  )
}

function SendLogDetailModal({ entry, onClose }: { entry: SendLogEntry | null; onClose: () => void }) {
  return (
    <Modal open={entry !== null} onClose={onClose} title={entry?.vendor_name ?? ''}>
      {entry && (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
            <dt className="text-slate-400 dark:text-zinc-500">{entry.status === 'sent' ? 'Skickat' : entry.status === 'dry' ? 'Torrkörning' : 'Försök'}</dt>
            <dd className="text-slate-700 dark:text-zinc-200">{formatFull(entry.sent_at)}{entry.auto && entry.status !== 'dry' ? ' · automatiskt utskick' : ''}</dd>
            <dt className="text-slate-400 dark:text-zinc-500">Status</dt>
            <dd className={`flex items-center gap-1 font-medium ${entry.status === 'failed' ? 'text-red-600 dark:text-red-400' : entry.status === 'pending' || entry.status === 'dry' ? 'text-slate-500 dark:text-zinc-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
              {entry.status === 'dry'
                ? <><FlaskConical size={12} /> Skickades inte (torrkörning). Så här hade mailet sett ut.</>
                : entry.status === 'failed'
                ? <><XCircle size={12} /> Misslyckades</>
                : entry.status === 'pending'
                  ? <><Clock size={12} /> {entry.channel === 'chefs' ? 'Inget svar än' : 'Inte bekräftat av genvägen'}</>
                  : <><CheckCircle2 size={12} /> Skickat</>}
            </dd>
            {entry.error && (
              <>
                <dt className="text-slate-400 dark:text-zinc-500">Fel</dt>
                <dd className="text-red-600 dark:text-red-400 break-words">{entry.error}</dd>
              </>
            )}
            {entry.location_names.length > 0 && (
              <>
                <dt className="text-slate-400 dark:text-zinc-500">Restaurang</dt>
                <dd className="text-slate-700 dark:text-zinc-200">{entry.location_names.join(', ')}</dd>
              </>
            )}
            <dt className="text-slate-400 dark:text-zinc-500">{VIA[entry.channel].to}</dt>
            <dd className="text-slate-700 dark:text-zinc-200">
              {entry.contact_label
                ? <>{entry.contact_label} <span className="text-slate-400 dark:text-zinc-500">· {entry.contact_value}</span></>
                : entry.contact_value}
            </dd>
            {entry.subject && (
              <>
                <dt className="text-slate-400 dark:text-zinc-500">Ämne</dt>
                <dd className="text-slate-700 dark:text-zinc-200">{entry.subject}</dd>
              </>
            )}
          </dl>
          {entry.body
            ? <pre className="whitespace-pre-wrap font-sans text-sm text-slate-800 dark:text-zinc-100 bg-slate-50 dark:bg-zinc-800 rounded-xl p-3 max-h-[60vh] overflow-auto">{entry.body}</pre>
            : <p className="text-xs text-slate-400 dark:text-zinc-500 italic">Meddelandet sparades inte för det här utskicket.</p>}
        </div>
      )}
    </Modal>
  )
}

const SMS_STATUS_TEXT: Record<NonNullable<ReminderNotice['sms_status']>, string> = {
  sent: 'Skickat',
  failed: 'Misslyckades',
  no_phone: 'Telefonnummer saknas',
  skipped: 'Inte skickat',
  queued: 'Väntar på Macen',
}

function ReminderDetailModal({ notice, onClose }: { notice: ReminderNotice | null; onClose: () => void }) {
  const locationName = useLocationNames()
  const n = notice
  return (
    <Modal open={n !== null} onClose={onClose} title={n ? reminderTitle(n) : ''}>
      {n && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
          <dt className="text-slate-400 dark:text-zinc-500">Skickad</dt>
          <dd className="text-slate-700 dark:text-zinc-200">{formatFull(n.sent_at)}</dd>
          <dt className="text-slate-400 dark:text-zinc-500">Restaurang</dt>
          <dd className="text-slate-700 dark:text-zinc-200">{locationName(n.location_id) || '—'}</dd>
          <dt className="text-slate-400 dark:text-zinc-500">Leverantör</dt>
          <dd className="text-slate-700 dark:text-zinc-200">{n.vendors.join(', ')}</dd>
          <dt className="text-slate-400 dark:text-zinc-500">Till</dt>
          <dd className="text-slate-700 dark:text-zinc-200">{n.recipient} <span className="text-slate-400 dark:text-zinc-500">· {ROLE_TEXT[n.role]}</span></dd>
          <dt className="text-slate-400 dark:text-zinc-500">Status</dt>
          <dd className={`font-medium ${n.status === 'sent' ? 'text-emerald-600 dark:text-emerald-400' : n.status === 'queued' ? 'text-slate-700 dark:text-zinc-200' : 'text-red-600 dark:text-red-400'}`}>
            {reminderStatusText(n)}
          </dd>
          {n.error && (
            <>
              <dt className="text-slate-400 dark:text-zinc-500">Fel</dt>
              <dd className="text-red-600 dark:text-red-400 break-words">{n.error}</dd>
            </>
          )}
          {n.channel === 'push' && (
            <>
              <dt className="text-slate-400 dark:text-zinc-500">Öppnad</dt>
              <dd className="text-slate-700 dark:text-zinc-200">{n.opened_at ? formatFull(n.opened_at) : 'Inte än'}</dd>
            </>
          )}
          {n.sms_status && (n.sms_status !== 'skipped' || n.sms_error) && (
            <>
              <dt className="text-slate-400 dark:text-zinc-500">SMS</dt>
              <dd className={n.sms_status === 'sent' || n.sms_status === 'queued' ? 'text-slate-700 dark:text-zinc-200' : 'text-amber-700 dark:text-amber-300'}>
                {SMS_STATUS_TEXT[n.sms_status]}{n.sms_at && n.sms_status === 'sent' ? ` · ${formatFull(n.sms_at)}` : ''}
                {n.sms_error ? ` · ${n.sms_error}` : ''}
              </dd>
            </>
          )}
        </dl>
      )}
    </Modal>
  )
}
