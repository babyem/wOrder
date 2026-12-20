import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Plus, Trash2, Pencil, ChevronRight, Link2, GripVertical, Mail, MailCheck, Phone, X, Check, Split, Bell,
  Store, Search, Hash, Clock, Smartphone, MessageSquare, Laptop, ShoppingBag,
} from 'lucide-react'
import {
  DndContext, closestCenter, PointerSensor, useSensor, useSensors, DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { toSlug } from '../../lib/slug'
import { vendorContacts, newContactId, type VendorContact, type ContactType } from '../../lib/vendorContacts'
import type { SplitRule } from '../../lib/vendorSplit'
import { SMS_SHORTCUT_NAME } from '../../lib/smsShortcut'
import { getSmsMode, setSmsMode, macHelperInfo, macHelperPair, type MacHelperInfo, type SmsMode } from '../../lib/smsMode'
import { getQtySensitivity, setQtySensitivity } from '../../lib/qtySensitivity'
import { QTY_SENSITIVITIES, type QtySensitivity } from '../../lib/qtyAnomaly'
import { useProducts } from '../../hooks/useProducts'
import {
  useFlowSettings, useUpdateFlowSettings, useEmployeeContacts, useEmployeeLanguages, useSaveEmployeeContact, useStaffPushCounts,
  useVendorLastSends, useMacHelperStatus, usePairMacHelper, useUnpairMacHelper, macIsOnline, type MacHelperStatus,
} from '../../hooks/useOrderFlow'
import { isChefsVendor } from '../../lib/chefsOrder'
import {
  toE164, SMS_FALLBACK_AVAILABLE, DEFAULT_FLOW_SETTINGS, autoSendRoute, ownTimesText, lateRuleText, AUTO_HOLD_TEXT,
  DEFAULT_REMINDER_TEXTS, AHEAD_REMINDER_TEXTS, NO_ORDER_BUTTON_VENDOR, REMINDER_FIELDS, REMINDER_TEMPLATE_MAX, reminderTemplateProblem, reminderText,
  sendTimeFor, stockholmDay, joinSwedish, type AutoRoute, type FlowSettings, type ReminderLanguage,
} from '../../lib/orderFlow'
import OrderFlowLocations from '../../components/admin/flow/OrderFlowLocations'
import TimesModal from '../../components/admin/flow/TimesModal'
import VendorTimeModal from '../../components/admin/flow/VendorTimeModal'
import {
  useAdminLocations, useAdminEmployees,
  useCreateLocation, useCreateEmployee, useUpdateEmployee, useDeleteEmployee, useDeleteLocation,
} from '../../hooks/useAdminData'
import {
  useVendors, useCreateVendor, useDeleteVendor, useReorderVendors, useUpdateVendor, useRenameVendor,
  useCategories, useCreateCategory, useDeleteCategory, useRenameCategory,
  useUnits, useCreateUnit, useDeleteUnit, useRenameUnit,
} from '../../hooks/useMetadata'
import Modal from '../../components/ui/Modal'
import Collapse from '../../components/ui/Collapse'
import SmoothSwap from '../../components/ui/SmoothSwap'
import Spinner from '../../components/ui/Spinner'
import toast from 'react-hot-toast'
import { confirmDialog } from '../../store/confirmStore'
import type { EmployeeWithLocations } from '../../types'

// ── Shared styles ────────────────────────────────────────────────────────────
// Hög kontrast: brödtext slate-600, hjälptext slate-500, ikoner slate-500, kanter slate-200/300.
// Inget på sidan är ljusare än slate-500 mot vitt.

const cardCls = 'bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-700 shadow-sm'
const rowsCls = 'divide-y divide-slate-200 dark:divide-zinc-800'
const titleCls = 'text-sm font-semibold text-slate-900 dark:text-zinc-100'
const bodyCls = 'text-sm text-slate-600 dark:text-zinc-300'
const hintCls = 'text-xs text-slate-500 dark:text-zinc-400'
const sectionLabelCls = 'text-xs font-semibold text-slate-600 dark:text-zinc-300 px-1 mb-2'
const iconBtnBase = 'w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-xl text-slate-500 dark:text-zinc-400 transition-colors disabled:opacity-40'
const iconBtnCls = `${iconBtnBase} hover:text-indigo-700 dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950`
const iconBtnDangerCls = `${iconBtnBase} hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950`
const primaryBtnCls = 'h-10 px-4 shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-40 transition-colors'
const secondaryBtnCls = 'h-10 px-4 shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-sm font-semibold text-slate-800 dark:text-zinc-100 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors'
const inputCls = 'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-base sm:text-sm text-slate-900 dark:text-zinc-100 placeholder:text-slate-500 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-indigo-500'
const fieldLabelCls = 'block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1.5'
const pillBase = 'inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-full border text-xs transition-colors'
const pillCls = `${pillBase} bg-slate-100 dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200`
const pillOnCls = `${pillBase} bg-indigo-50 dark:bg-indigo-950 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 font-semibold`
const pillOkCls = `${pillBase} bg-emerald-50 dark:bg-emerald-950 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold`
const pillWarnCls = `${pillBase} bg-amber-50 dark:bg-amber-950 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold`
const pillAddCls = `${pillBase} bg-white dark:bg-zinc-900 border-dashed border-slate-400 dark:border-zinc-500 text-slate-700 dark:text-zinc-300 hover:text-indigo-700 dark:hover:text-indigo-300 hover:border-indigo-400 dark:hover:border-indigo-500`
const segWrapCls = 'flex gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-zinc-800'
const segBtnCls = (on: boolean) =>
  `flex-1 min-h-10 py-2 px-1.5 rounded-lg text-[13px] sm:text-sm font-semibold leading-tight transition-colors ${on
    ? 'bg-white dark:bg-zinc-950 text-indigo-700 dark:text-indigo-300 shadow-sm ring-1 ring-indigo-200 dark:ring-indigo-800'
    : 'text-slate-700 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-white/60 dark:hover:bg-zinc-700/60'}`

function Section({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      <h2 className={sectionLabelCls}>{title}</h2>
      {children}
    </section>
  )
}

function EmptyRow({ children }: { children: ReactNode }) {
  return <p className={`${bodyCls} text-center px-4 py-6`}>{children}</p>
}

// ── Kategorier och enheter (taggar) ──────────────────────────────────────────

function MetaTag({ item, onDelete, onRename }: {
  item: { id: string; name: string }
  onDelete: () => void
  onRename?: (name: string) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [val, setVal] = useState(item.name)

  const save = async () => {
    const trimmed = val.trim()
    if (trimmed && trimmed !== item.name && onRename) {
      await onRename(trimmed)
    } else {
      setVal(item.name)
    }
    setEditing(false)
  }

  if (editing) {
    return (
      <span className="flex items-center min-h-[36px] pl-3 pr-1 bg-indigo-50 dark:bg-indigo-950 border border-indigo-300 dark:border-indigo-800 rounded-full">
        <input
          value={val}
          onChange={e => setVal(e.target.value)}
          onBlur={save}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); save() }
            if (e.key === 'Escape') { setVal(item.name); setEditing(false) }
          }}
          className="text-base sm:text-sm bg-transparent outline-none text-indigo-800 dark:text-indigo-200 w-28"
          autoFocus
        />
      </span>
    )
  }

  return (
    <span
      onDoubleClick={() => { setVal(item.name); setEditing(true) }}
      title="Dubbelklicka för att byta namn"
      className="flex items-center gap-1 min-h-[36px] pl-3 pr-1 bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-full text-sm text-slate-800 dark:text-zinc-100 cursor-default select-none"
    >
      {item.name}
      <button
        onClick={onDelete}
        aria-label={`Ta bort ${item.name}`}
        className="w-7 h-7 rounded-full flex items-center justify-center transition-colors text-slate-500 dark:text-zinc-400 hover:bg-red-50 dark:hover:bg-red-950 hover:text-red-600 dark:hover:text-red-400"
      >
        <X size={14} />
      </button>
    </span>
  )
}

interface MetaSectionProps {
  title: string
  items: { id: string; name: string }[] | undefined
  loading: boolean
  onAdd: (name: string) => Promise<void>
  onDelete: (id: string) => void
  onRename: (id: string, name: string) => Promise<void>
  placeholder: string
}

function MetaSection({ title, items, loading, onAdd, onDelete, onRename, placeholder }: MetaSectionProps) {
  const [input, setInput] = useState('')
  const [saving, setSaving] = useState(false)

  const handleAdd = async () => {
    const name = input.trim()
    if (!name) return
    setSaving(true)
    try { await onAdd(name); setInput('') }
    finally { setSaving(false) }
  }

  const askDelete = async (item: { id: string; name: string }) => {
    if (!await confirmDialog({ title: `Ta bort "${item.name}"?`, confirmLabel: 'Ta bort', danger: true })) return
    onDelete(item.id)
  }

  return (
    <Section title={title}>
      <div className={`${cardCls} p-4 space-y-4`}>
        <div className="flex gap-2">
          <input value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleAdd()}
            placeholder={placeholder}
            aria-label={`Ny i ${title.toLowerCase()}`}
            className={inputCls}
          />
          <button onClick={handleAdd} disabled={saving || !input.trim()} className={primaryBtnCls}>
            {saving ? <Spinner size={14} className="border-white border-t-white/30" /> : <Plus size={16} />}
            Lägg till
          </button>
        </div>
        {loading ? <div className="flex justify-center py-4"><Spinner /></div>
          : !items?.length ? <p className={`${bodyCls} text-center py-2`}>Inga än.</p>
          : (
            <div className="flex flex-wrap gap-2">
              {items.map(item => (
                <MetaTag
                  key={item.id}
                  item={item}
                  onDelete={() => { void askDelete(item) }}
                  onRename={name => onRename(item.id, name)}
                />
              ))}
            </div>
          )}
        <p className={hintCls}>Dubbelklicka på ett namn för att byta det.</p>
      </div>
    </Section>
  )
}

// ── Leverantörer ─────────────────────────────────────────────────────────────

// Inline-formulär för en kontaktväg: adress/nummer + valfritt smeknamn.
// Enter sparar, Escape avbryter — inget spar-på-blur med två fält.
function ContactForm({ type, initial, onSave, onCancel }: {
  type: ContactType
  initial?: VendorContact
  onSave: (value: string, label: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(initial?.value ?? '')
  const [label, setLabel] = useState(initial?.label ?? '')
  const submit = () => {
    const v = value.trim()
    if (!v) { onCancel(); return }
    onSave(v, label.trim())
  }
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') submit()
    if (e.key === 'Escape') onCancel()
  }
  const fieldCls = 'h-9 text-base sm:text-sm px-2.5 border border-indigo-300 dark:border-indigo-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 placeholder:text-slate-500 dark:placeholder:text-zinc-500'
  return (
    <span className="flex w-full items-center gap-1.5 flex-wrap rounded-xl bg-indigo-50/60 dark:bg-indigo-950/40 p-1.5">
      <input
        value={value}
        onChange={e => setValue(e.target.value)}
        onKeyDown={keys}
        type={type === 'email' ? 'email' : 'tel'}
        aria-label={type === 'email' ? 'E-postadress' : 'Telefonnummer'}
        placeholder={type === 'email' ? 'order@leverantor.se' : '+46701234567'}
        className={`${fieldCls} flex-1 min-w-[10rem]`}
        autoFocus
      />
      <input
        value={label}
        onChange={e => setLabel(e.target.value)}
        onKeyDown={keys}
        aria-label="Smeknamn"
        placeholder="Smeknamn (valfritt)"
        className={`${fieldCls} w-40`}
      />
      <button onClick={submit} aria-label="Spara" title="Spara" className="w-9 h-9 inline-flex items-center justify-center rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors">
        <Check size={16} />
      </button>
      <button onClick={onCancel} aria-label="Avbryt" title="Avbryt" className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-800 transition-colors">
        <X size={16} />
      </button>
    </span>
  )
}

// Delningsregler: varor i en butiks order som listas under en annan mottagare
// i samma meddelande (t.ex. Easy Asia: Letsgrab ur Woso Triangeln). Logik i src/lib/vendorSplit.js.
function SplitRulesModal({ open, onClose, vendorId, vendorName, rules }: {
  open: boolean; onClose: () => void; vendorId: string; vendorName: string; rules: SplitRule[]
}) {
  const updateVendor = useUpdateVendor()
  const { data: locations } = useAdminLocations()
  const { data: allProducts } = useProducts()
  const [draft, setDraft] = useState<SplitRule[]>(rules)
  const [prevOpen, setPrevOpen] = useState(open)
  if (open !== prevOpen) { setPrevOpen(open); if (open) setDraft(rules) }

  const products = (allProducts ?? []).filter(p => p.vendor === vendorName)
  const productLabel = (id: string) => {
    const p = products.find(x => x.id === id) ?? allProducts?.find(x => x.id === id)
    return p ? (p.vendor_name ? `${p.vendor_name} (${p.name})` : p.name) : 'Okänd produkt'
  }
  const patch = (idx: number, next: Partial<SplitRule>) =>
    setDraft(d => d.map((r, i) => i === idx ? { ...r, ...next } : r))

  const save = async () => {
    const clean = draft
      .map(r => ({ ...r, label: r.label.trim() }))
      .filter(r => r.location && r.label && r.items.length)
    try {
      await updateVendor.mutateAsync({ id: vendorId, split_rules: clean })
      toast.success('Delning sparad')
      onClose()
    } catch {
      toast.error('Kunde inte spara — är migration 038 körd?')
    }
  }

  const fieldCls = 'h-10 text-base sm:text-sm px-2.5 rounded-lg border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500'

  return (
    <Modal open={open} onClose={onClose} title={`Dela upp — ${vendorName}`}>
      <div className="space-y-4">
        <p className={bodyCls}>
          Valda varor från butikens order listas under en egen rubrik överst i samma meddelande. Hälften avrundas uppåt till rubriken.
        </p>
        {draft.map((rule, idx) => (
          <div key={idx} className="rounded-xl border border-slate-300 dark:border-zinc-700 p-3 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <select value={rule.location} onChange={e => patch(idx, { location: e.target.value })} aria-label="Butik" className={fieldCls}>
                <option value="">Butik…</option>
                {(locations ?? []).map(l => <option key={l.id} value={l.name}>{l.name}</option>)}
              </select>
              <span className={bodyCls}>→ rubrik</span>
              <input value={rule.label} onChange={e => patch(idx, { label: e.target.value })} aria-label="Rubrik" placeholder="t.ex. Letsgrab" className={`${fieldCls} w-32`} />
              <button onClick={() => setDraft(d => d.filter((_, i) => i !== idx))} title="Ta bort regel" aria-label="Ta bort regel"
                className={`ml-auto ${iconBtnDangerCls}`}>
                <Trash2 size={16} />
              </button>
            </div>
            <div className="space-y-1.5">
              {rule.items.map(it => (
                <div key={it.product_id} className="flex items-center gap-2 text-sm">
                  <span className="flex-1 min-w-0 truncate text-slate-800 dark:text-zinc-100">{productLabel(it.product_id)}</span>
                  <div className="flex rounded-lg border border-slate-300 dark:border-zinc-600 p-0.5 text-xs">
                    {[{ v: 1, l: 'Allt' }, { v: 0.5, l: 'Hälften' }].map(o => (
                      <button key={o.v}
                        onClick={() => patch(idx, { items: rule.items.map(x => x.product_id === it.product_id ? { ...x, share: o.v } : x) })}
                        aria-pressed={it.share === o.v}
                        className={`h-8 px-2.5 rounded-md font-semibold transition-colors ${it.share === o.v ? 'bg-indigo-600 text-white' : 'text-slate-700 dark:text-zinc-300'}`}>
                        {o.l}
                      </button>
                    ))}
                  </div>
                  <button onClick={() => patch(idx, { items: rule.items.filter(x => x.product_id !== it.product_id) })} title="Ta bort" aria-label="Ta bort produkt"
                    className={`${iconBtnDangerCls} w-9 h-9`}>
                    <X size={14} />
                  </button>
                </div>
              ))}
              <select value="" onChange={e => e.target.value && patch(idx, { items: [...rule.items, { product_id: e.target.value, share: 1 }] })}
                aria-label="Lägg till produkt"
                className={`${fieldCls} w-full text-slate-700 dark:text-zinc-300`}>
                <option value="">+ Lägg till produkt…</option>
                {products.filter(p => !rule.items.some(x => x.product_id === p.id)).map(p => (
                  <option key={p.id} value={p.id}>{p.vendor_name ? `${p.vendor_name} (${p.name})` : p.name}</option>
                ))}
              </select>
            </div>
          </div>
        ))}
        <button onClick={() => setDraft(d => [...d, { location: '', label: '', items: [] }])}
          className="flex items-center gap-1 h-9 text-sm font-semibold text-indigo-700 dark:text-indigo-300 hover:underline">
          <Plus size={16} /> Ny regel
        </button>
        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className={secondaryBtnCls}>Avbryt</button>
          <button onClick={save} disabled={updateVendor.isPending} className={primaryBtnCls}>
            Spara
          </button>
        </div>
      </div>
    </Modal>
  )
}

function SortableVendorRow({ id, name, contacts, hide_unit, split_rules, send_weekday, send_weekend, last_weekday, last_weekend, extra_minutes, flow, route, onDelete }: {
  id: string; name: string; contacts: VendorContact[]; hide_unit?: boolean; split_rules: SplitRule[]
  send_weekday?: string | null; send_weekend?: string | null
  last_weekday?: string | null; last_weekend?: string | null; extra_minutes?: number | null
  flow: FlowSettings; route: AutoRoute; onDelete: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }
  const updateVendor = useUpdateVendor()
  const renameVendor = useRenameVendor()

  const [editName, setEditName] = useState(false)
  const [nameVal, setNameVal] = useState(name)
  const [editing, setEditing] = useState<string | null>(null)   // kontakt-id som redigeras
  const [adding, setAdding] = useState<ContactType | null>(null)
  const [splitOpen, setSplitOpen] = useState(false)
  const [timeOpen, setTimeOpen] = useState(false)
  const times = { id, name, send_weekday, send_weekend, last_weekday, last_weekend, extra_minutes }
  const ownTimes = ownTimesText(times)

  const saveName = () => {
    const trimmed = nameVal.trim()
    if (trimmed && trimmed !== name) renameVendor.mutate({ id, name: trimmed })
    else setNameVal(name)
    setEditName(false)
  }

  const saveContacts = (next: VendorContact[]) => updateVendor.mutate({ id, contacts: next })
  const addContact = (type: ContactType, value: string, label: string) => {
    saveContacts([...contacts, { id: newContactId(), type, value, label: label || undefined }])
    setAdding(null)
  }
  const editContact = (cid: string, value: string, label: string) => {
    saveContacts(contacts.map(c => c.id === cid ? { ...c, value, label: label || undefined } : c))
    setEditing(null)
  }
  const removeContact = async (c: VendorContact) => {
    if (!await confirmDialog({ title: `Ta bort ${c.label || c.value}?`, message: `Kontakten tas bort från ${name}.`, confirmLabel: 'Ta bort', danger: true })) return
    saveContacts(contacts.filter(x => x.id !== c.id))
  }

  return (
    <div ref={setNodeRef} style={style} className="flex items-start gap-1 pl-1 pr-2 sm:pr-3 py-3 bg-white dark:bg-zinc-900">
      <button {...attributes} {...listeners} aria-label={`Dra för att flytta ${name}`}
        className="w-9 h-10 shrink-0 inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100 cursor-grab active:cursor-grabbing touch-none">
        <GripVertical size={18} />
      </button>
      <div className="flex-1 min-w-0 pt-2">
        {editName ? (
          <input
            value={nameVal}
            onChange={e => setNameVal(e.target.value)}
            onBlur={saveName}
            onKeyDown={e => {
              if (e.key === 'Enter') saveName()
              if (e.key === 'Escape') { setNameVal(name); setEditName(false) }
            }}
            aria-label="Leverantörens namn"
            className={`${inputCls} h-9 font-semibold`}
            autoFocus
          />
        ) : (
          <span
            onDoubleClick={() => { setNameVal(name); setEditName(true) }}
            title="Dubbelklicka för att byta namn"
            className={`${titleCls} cursor-default select-none`}
          >{nameVal}</span>
        )}
        {/* Utskicksväg: samma bedömning som automatiskt utskick (autoSendRoute) */}
        <p className={`${hintCls} mt-0.5 truncate`}>
          {route.kind === 'email'
            ? <><MailCheck size={12} className="inline -mt-0.5 mr-1 text-emerald-700 dark:text-emerald-400" />Mailas automatiskt till {route.email}</>
            : route.kind === 'sms'
            ? <><MessageSquare size={12} className="inline -mt-0.5 mr-1 text-emerald-700 dark:text-emerald-400" />SMS från Macen till {route.phone}</>
            : route.kind === 'chefs'
            ? <><ShoppingBag size={12} className="inline -mt-0.5 mr-1 text-emerald-700 dark:text-emerald-400" />Beställs automatiskt på butikens kundnummer</>
            : `För hand · ${AUTO_HOLD_TEXT[route.reason]}`}
        </p>

        {/* Kontaktvägar — klick redigerar, X tar bort */}
        <SmoothSwap id={`${editing}-${adding}-${contacts.length}`}>
        <div className="flex flex-wrap items-center gap-1.5 mt-2">
          {contacts.map(c => editing === c.id ? (
            <ContactForm
              key={c.id}
              type={c.type}
              initial={c}
              onSave={(v, l) => editContact(c.id, v, l)}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <span key={c.id} className={`${pillCls} pr-0.5 max-w-full`}>
              <button
                onClick={() => { setAdding(null); setEditing(c.id) }}
                title={c.label ? `${c.value} — tryck för att ändra` : 'Tryck för att ändra'}
                className="inline-flex items-center gap-1 min-w-0 min-h-[30px] hover:text-indigo-700 dark:hover:text-indigo-300"
              >
                {c.type === 'email' ? <Mail size={13} className="shrink-0" /> : <Phone size={13} className="shrink-0" />}
                {c.label && <span className="font-semibold">{c.label}</span>}
                <span className="truncate">{c.value}</span>
              </button>
              <button
                onClick={() => { void removeContact(c) }}
                aria-label={`Ta bort ${c.value}`}
                title="Ta bort"
                className="w-7 h-7 shrink-0 rounded-full inline-flex items-center justify-center text-slate-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 transition-colors"
              >
                <X size={13} />
              </button>
            </span>
          ))}
          {adding ? (
            <ContactForm type={adding} onSave={(v, l) => addContact(adding, v, l)} onCancel={() => setAdding(null)} />
          ) : (
            <>
              <button onClick={() => { setEditing(null); setAdding('email') }} className={pillAddCls}>
                <Plus size={13} /><Mail size={13} /> E-post
              </button>
              <button onClick={() => { setEditing(null); setAdding('phone') }} className={pillAddCls}>
                <Plus size={13} /><Phone size={13} /> Telefon
              </button>
            </>
          )}
        </div>
        </SmoothSwap>

        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
          <button
            onClick={() => updateVendor.mutate({ id, hide_unit: !hide_unit })}
            aria-pressed={!!hide_unit}
            title={hide_unit ? 'Enheter döljs i meddelanden — tryck för att visa' : 'Tryck för att dölja enheter i meddelanden'}
            className={hide_unit ? pillOnCls : pillCls}
          >
            <Hash size={13} />
            Endast antal: {hide_unit ? 'på' : 'av'}
          </button>
          <button
            onClick={() => setSplitOpen(true)}
            title="Dela upp en butiks varor under en egen rubrik i meddelandet"
            className={split_rules.length ? pillOnCls : pillCls}
          >
            <Split size={13} />
            {split_rules.length ? `Delas: ${split_rules.map(r => r.label).join(', ')}` : 'Dela upp'}
          </button>
          <SplitRulesModal open={splitOpen} onClose={() => setSplitOpen(false)} vendorId={id} vendorName={name} rules={split_rules} />
          {/* Utskickstiden betyder bara något när leverantören skickas automatiskt */}
          {(route.kind !== 'hold' || ownTimes) && (
            <button
              onClick={() => setTimeOpen(true)}
              title="Utskickstid, sista tid och sena ordrar"
              className={ownTimes ? pillOnCls : pillCls}
            >
              <Clock size={13} />
              Skickas: {ownTimes ?? 'vanlig tid'} · sena: {lateRuleText(times)}
            </button>
          )}
          <VendorTimeModal vendor={timeOpen ? times : null} onClose={() => setTimeOpen(false)} settings={flow} />
        </div>
      </div>
      <button onClick={onDelete} aria-label={`Ta bort ${name}`} title="Ta bort leverantör" className={`${iconBtnDangerCls} mt-0.5`}>
        <Trash2 size={17} />
      </button>
    </div>
  )
}

function VendorsTab() {
  const { data: vendors, isLoading } = useVendors()
  const { data: lastSends } = useVendorLastSends()
  const { data: flow } = useFlowSettings()
  const on = { macSms: !!flow?.settings.macSms, chefsAuto: !!flow?.settings.chefsAuto }
  const createVendor = useCreateVendor()
  const deleteVendor = useDeleteVendor()
  const reorderVendors = useReorderVendors()
  const [input, setInput] = useState('')
  const [saving, setSaving] = useState(false)

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const lastByVendor = new Map((lastSends ?? []).map(l => [l.vendor_name, l]))

  const handleAdd = async () => {
    const name = input.trim()
    if (!name) return
    setSaving(true)
    try { await createVendor.mutateAsync(name); toast.success('Leverantören är tillagd'); setInput('') }
    finally { setSaving(false) }
  }

  const handleDelete = async (id: string, name: string) => {
    if (!await confirmDialog({ title: `Ta bort ${name}?`, confirmLabel: 'Ta bort', danger: true })) return
    try { await deleteVendor.mutateAsync(id) }
    catch { toast.error('Kunde inte ta bort — leverantören används kanske') }
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id || !vendors) return
    const ids = vendors.map(v => v.id)
    const newIds = arrayMove(ids, ids.indexOf(active.id as string), ids.indexOf(over.id as string))
    reorderVendors.mutate(newIds)
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleAdd()}
          placeholder="Ny leverantör, t.ex. Menigo"
          aria-label="Ny leverantör"
          className={inputCls}
        />
        <button onClick={handleAdd} disabled={saving || !input.trim()} className={primaryBtnCls}>
          {saving ? <Spinner size={14} className="border-white border-t-white/30" /> : <Plus size={16} />}
          Lägg till
        </button>
      </div>
      <p className={`${hintCls} px-1`}>
        Dra i <GripVertical size={12} className="inline -mt-0.5" /> för att ändra ordning. Tryck på en kontakt för att ändra den.
      </p>
      <div className={`${cardCls} overflow-hidden`}>
        {isLoading ? <div className="flex justify-center py-8"><Spinner /></div>
          : !vendors?.length ? <EmptyRow>Inga leverantörer än.</EmptyRow>
          : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={vendors.map(v => v.id)} strategy={verticalListSortingStrategy}>
                <div className={rowsCls}>
                  {vendors.map(v => (
                    <SortableVendorRow
                      key={v.id}
                      id={v.id}
                      name={v.name}
                      contacts={vendorContacts(v)}
                      hide_unit={v.hide_unit}
                      split_rules={v.split_rules ?? []}
                      send_weekday={v.send_weekday}
                      send_weekend={v.send_weekend}
                      last_weekday={v.last_weekday}
                      last_weekend={v.last_weekend}
                      extra_minutes={v.extra_minutes}
                      flow={flow?.settings ?? DEFAULT_FLOW_SETTINGS}
                      route={shownRoute(autoSendRoute(v, lastByVendor.get(v.name)), on)}
                      onDelete={() => { void handleDelete(v.id, v.name) }}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          )}
      </div>
    </div>
  )
}

// ── Butiker ──────────────────────────────────────────────────────────────────

function LocationsTab() {
  const { data: locations, isLoading } = useAdminLocations()
  const createLocation = useCreateLocation()
  const deleteLocation = useDeleteLocation()
  const [modalOpen, setModalOpen] = useState(false)
  const [locName, setLocName] = useState('')

  const handleCreate = async () => {
    if (!locName.trim()) return
    try { await createLocation.mutateAsync(locName.trim()); toast.success('Butiken är tillagd'); setLocName(''); setModalOpen(false) }
    catch { toast.error('Kunde inte lägga till butiken') }
  }

  const handleDelete = async (id: string, name: string) => {
    if (!await confirmDialog({ title: `Ta bort "${name}"?`, confirmLabel: 'Ta bort', danger: true })) return
    try { await deleteLocation.mutateAsync(id); toast.success('Borttagen') }
    catch { toast.error('Kunde inte ta bort butiken') }
  }

  const copyLink = (name: string) => {
    navigator.clipboard.writeText(`${window.location.origin}/order/${toSlug(name)}`)
    toast.success('Beställningslänken är kopierad')
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <p className={`${bodyCls} flex-1`}>Tryck på en butik för produkter och beställningssida.</p>
        <button onClick={() => setModalOpen(true)} className={primaryBtnCls}><Plus size={16} /> Ny butik</button>
      </div>
      <div className={`${cardCls} overflow-hidden`}>
        <div className={rowsCls}>
          {isLoading ? <div className="flex justify-center py-8"><Spinner /></div>
            : locations?.map(loc => (
              <div key={loc.id} className="flex items-center gap-1 pl-4 pr-2 min-h-[56px] hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors">
                <Link to={`/admin/locations/${loc.id}`} className="group flex items-center gap-3 flex-1 min-w-0 py-3">
                  <Store size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
                  <span className={`${titleCls} truncate group-hover:text-indigo-700 dark:group-hover:text-indigo-300 transition-colors`}>{loc.name}</span>
                </Link>
                <button onClick={() => copyLink(loc.name)} title="Kopiera beställningslänk" aria-label={`Kopiera beställningslänk för ${loc.name}`} className={iconBtnCls}>
                  <Link2 size={17} />
                </button>
                <button onClick={() => { void handleDelete(loc.id, loc.name) }} title="Ta bort" aria-label={`Ta bort ${loc.name}`} className={iconBtnDangerCls}>
                  <Trash2 size={17} />
                </button>
                <Link to={`/admin/locations/${loc.id}`} tabIndex={-1} aria-hidden className={iconBtnCls}>
                  <ChevronRight size={18} />
                </Link>
              </div>
            ))}
          {!isLoading && !locations?.length && <EmptyRow>Inga butiker än.</EmptyRow>}
        </div>
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Ny butik">
        <div className="space-y-4">
          <div>
            <label htmlFor="new-location" className={fieldLabelCls}>Namn</label>
            <input id="new-location" value={locName} onChange={e => setLocName(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleCreate()}
              className={`${inputCls} h-11`} placeholder="t.ex. Woso Hyllie" autoFocus />
          </div>
          <button onClick={handleCreate} disabled={createLocation.isPending} className={`${primaryBtnCls} w-full h-12`}>
            {createLocation.isPending && <Spinner size={18} className="border-white border-t-white/30" />} Lägg till butik
          </button>
        </div>
      </Modal>
    </div>
  )
}

// ── Personal ─────────────────────────────────────────────────────────────────

const REMINDER_LANGUAGES: { value: ReminderLanguage; label: string }[] = [
  { value: 'sv', label: 'Svenska' },
  { value: 'vi', label: 'Vietnamesiska' },
]

function EmployeesTab() {
  const { data: locations } = useAdminLocations()
  const { data: employees, isLoading } = useAdminEmployees()
  const createEmployee = useCreateEmployee()
  const updateEmployee = useUpdateEmployee()
  const deleteEmployee = useDeleteEmployee()
  const saveContact = useSaveEmployeeContact()
  const { data: phones } = useEmployeeContacts()
  const { data: languages } = useEmployeeLanguages()
  const { data: pushCounts } = useStaffPushCounts()

  const [query, setQuery] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingEmp, setEditingEmp] = useState<EmployeeWithLocations | null>(null)
  const [empForm, setEmpForm] = useState({ name: '', location_ids: [] as string[], active: true, phone: '', language: 'sv' as ReminderLanguage })

  const openAdd = () => {
    setEditingEmp(null)
    setEmpForm({ name: '', location_ids: [], active: true, phone: '', language: 'sv' })
    setModalOpen(true)
  }

  const openEdit = (emp: EmployeeWithLocations) => {
    setEditingEmp(emp)
    setEmpForm({
      name: emp.name,
      location_ids: emp.employee_locations.map(el => el.location_id),
      active: emp.active,
      phone: phones?.get(emp.id) ?? '',
      language: languages?.get(emp.id) ?? 'sv',
    })
    setModalOpen(true)
  }

  const handleSave = async () => {
    if (!empForm.name.trim()) { toast.error('Namn saknas'); return }
    if (empForm.location_ids.length === 0) { toast.error('Välj minst en butik'); return }
    if (empForm.phone.trim() && !toE164(empForm.phone)) { toast.error('Telefonnumret ser inte rätt ut, t.ex. 070-123 45 67'); return }
    try {
      let id: string
      if (editingEmp) {
        await updateEmployee.mutateAsync({ id: editingEmp.id, name: empForm.name, location_ids: empForm.location_ids, active: empForm.active })
        id = editingEmp.id
        toast.success('Sparat')
      } else {
        const created = await createEmployee.mutateAsync({ name: empForm.name, location_ids: empForm.location_ids, active: empForm.active })
        id = created.id
        toast.success('Personen är tillagd')
      }
      // Telefon och språk för påminnelserna ligger i employee_contacts (syns inte för beställningssidan)
      if (empForm.phone.trim() !== (phones?.get(id) ?? '') || empForm.language !== (languages?.get(id) ?? 'sv')) {
        await saveContact.mutateAsync({ employeeId: id, phone: empForm.phone, language: empForm.language })
          .catch(() => toast.error('Telefon och språk kunde inte sparas'))
      }
      setModalOpen(false)
    } catch { toast.error('Kunde inte spara') }
  }

  const handleDelete = async (emp: EmployeeWithLocations) => {
    if (!await confirmDialog({ title: `Ta bort ${emp.name}?`, confirmLabel: 'Ta bort', danger: true })) return
    try { await deleteEmployee.mutateAsync(emp.id); toast.success('Borttagen') }
    catch { toast.error('Kunde inte ta bort') }
  }

  const locNames = (emp: EmployeeWithLocations) => emp.employee_locations.map(el => el.location?.name).filter(Boolean) as string[]
  const q = query.trim().toLowerCase()
  const visible = (employees ?? []).filter(e => !q || `${e.name} ${locNames(e).join(' ')}`.toLowerCase().includes(q))
  const active = (employees ?? []).filter(e => e.active)
  const withPush = active.filter(e => (pushCounts?.get(e.id) ?? 0) > 0)
  const withPhone = active.filter(e => phones?.has(e.id))

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <div className="relative flex-1 min-w-0">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-zinc-400 pointer-events-none" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Sök namn eller butik" aria-label="Sök personal"
            className={`${inputCls} pl-9`} />
        </div>
        <button onClick={openAdd} className={primaryBtnCls}><Plus size={16} /> Ny person</button>
      </div>
      <p className={`${hintCls} px-1`}>
        <Phone size={12} className="inline -mt-0.5 mr-1" />
        Telefonnummer: {withPhone.length} av {active.length}
        {' · '}
        <Bell size={12} className="inline -mt-0.5 mr-1" />
        Notiser i mobilen: {withPush.length} av {active.length}
      </p>
      <div className={`${cardCls} overflow-hidden`}>
        <div className={rowsCls}>
          {isLoading ? <div className="flex justify-center py-8"><Spinner /></div>
            : visible.map(emp => {
              const names = locNames(emp)
              const hasPush = (pushCounts?.get(emp.id) ?? 0) > 0
              const phone = phones?.get(emp.id)
              return (
                <div key={emp.id} className="flex items-center gap-3 pl-4 pr-2 py-2.5 min-h-[60px]">
                  <div aria-hidden className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-xs font-semibold ${emp.active ? 'bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300' : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400'}`}>
                    {emp.name.slice(0, 2)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`${titleCls} flex items-center gap-2 flex-wrap`}>
                      {emp.name}
                      {!emp.active && <span className={`${pillCls} min-h-0 py-0.5`}>Inaktiv</span>}
                    </p>
                    <p className={`${bodyCls} truncate`} title={names.join(', ')}>
                      {names.length > 3 ? `${names.length} butiker` : names.join(', ') || '—'}
                    </p>
                    {(hasPush || phone) && (
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        {hasPush && <span title="Påminnelser påslagna i mobilen" className={`${pillOnCls} min-h-0 py-0.5`}><Bell size={12} /> Push</span>}
                        {phone && <span className={`${pillCls} min-h-0 py-0.5`}><Phone size={12} /> {phone}</span>}
                      </div>
                    )}
                  </div>
                  <button onClick={() => openEdit(emp)} aria-label={`Redigera ${emp.name}`} title="Redigera" className={iconBtnCls}><Pencil size={17} /></button>
                  <button onClick={() => { void handleDelete(emp) }} aria-label={`Ta bort ${emp.name}`} title="Ta bort" className={iconBtnDangerCls}><Trash2 size={17} /></button>
                </div>
              )
            })}
          {!isLoading && !employees?.length && <EmptyRow>Ingen personal än.</EmptyRow>}
          {!isLoading && !!employees?.length && !visible.length && <EmptyRow>Ingen träff på "{query}".</EmptyRow>}
        </div>
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editingEmp ? 'Redigera person' : 'Ny person'}>
        <div className="space-y-4">
          <div>
            <label htmlFor="emp-name" className={fieldLabelCls}>Namn</label>
            <input id="emp-name" value={empForm.name} onChange={e => setEmpForm(f => ({ ...f, name: e.target.value }))}
              className={`${inputCls} h-11`} placeholder="Förnamn" autoFocus />
          </div>
          <div>
            <label htmlFor="emp-phone" className={fieldLabelCls}>Telefon (för SMS-påminnelser)</label>
            <input id="emp-phone" type="tel" inputMode="tel" autoComplete="off" value={empForm.phone}
              onChange={e => setEmpForm(f => ({ ...f, phone: e.target.value }))}
              className={`${inputCls} h-11`} placeholder="070-123 45 67" />
          </div>
          <div>
            <p className={fieldLabelCls}>Språk i påminnelser</p>
            <div role="radiogroup" aria-label="Språk i påminnelser" className={segWrapCls}>
              {REMINDER_LANGUAGES.map(l => (
                <button key={l.value} type="button" role="radio" aria-checked={empForm.language === l.value}
                  onClick={() => setEmpForm(f => ({ ...f, language: l.value }))} className={segBtnCls(empForm.language === l.value)}>
                  {l.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className={fieldLabelCls}>Butiker</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto">
              {locations?.map(l => {
                const checked = empForm.location_ids.includes(l.id)
                return (
                  <label key={l.id} className={`flex items-center gap-3 px-3 min-h-[44px] rounded-xl cursor-pointer transition-colors border ${checked ? 'bg-indigo-50 dark:bg-indigo-950 border-indigo-300 dark:border-indigo-800' : 'border-slate-300 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-800'}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={e => setEmpForm(f => ({
                        ...f,
                        location_ids: e.target.checked
                          ? [...f.location_ids, l.id]
                          : f.location_ids.filter(id => id !== l.id),
                      }))}
                      className="w-4 h-4 rounded border-slate-400 dark:border-zinc-600 text-indigo-600 dark:text-indigo-400 focus:ring-indigo-500 accent-indigo-600"
                    />
                    <span className={`text-sm font-medium ${checked ? 'text-indigo-800 dark:text-indigo-200' : 'text-slate-800 dark:text-zinc-100'}`}>{l.name}</span>
                  </label>
                )
              })}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <FlowSwitch on={empForm.active} label="Aktiv" onToggle={() => setEmpForm(f => ({ ...f, active: !f.active }))} />
            <span className={titleCls}>Aktiv</span>
          </div>
          <button onClick={handleSave} disabled={createEmployee.isPending || updateEmployee.isPending} className={`${primaryBtnCls} w-full h-12`}>
            {(createEmployee.isPending || updateEmployee.isPending) && <Spinner size={18} className="border-white border-t-white/30" />}
            {editingEmp ? 'Spara' : 'Lägg till person'}
          </button>
        </div>
      </Modal>
    </div>
  )
}

// ── Beställningsflöde ────────────────────────────────────────────────────────

// "Dagens flöde" på ordertavlan (migration 042) — gäller alla enheter
function FlowSwitch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={`${label}: ${on ? 'på' : 'av'}`}
      onClick={onToggle}
      disabled={disabled}
      className={`relative w-12 h-8 rounded-full transition-colors disabled:opacity-50 shrink-0 ${on ? 'bg-indigo-600' : 'bg-slate-400 dark:bg-zinc-600'}`}
    >
      <span className={`absolute top-1 w-6 h-6 rounded-full bg-white shadow transition-all ${on ? 'left-5' : 'left-1'}`} />
    </button>
  )
}

// Kort text alltid synlig, hela förklaringen bakom "Mer"
function MoreText({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <p className={bodyCls}>
        {summary}{' '}
        <button onClick={() => setOpen(o => !o)} aria-expanded={open}
          className="font-semibold text-indigo-700 dark:text-indigo-300 hover:underline">
          {open ? 'Mindre' : 'Mer'}
        </button>
      </p>
      <Collapse open={open}><div className={`${bodyCls} pt-1 space-y-2`}>{children}</div></Collapse>
    </>
  )
}

/** SMS-vägen gäller bara när SMS via Macen är påslaget; annars skickas leverantören för hand. */
function shownRoute(route: AutoRoute, on: { macSms: boolean; chefsAuto: boolean }): AutoRoute {
  if (route.kind === 'sms' && !on.macSms) return { kind: 'hold', reason: 'sms' }
  if (route.kind === 'chefs' && !on.chefsAuto) return { kind: 'hold', reason: 'special' }
  return route
}

/** "20:31" i dag, annars "2026-12-13 20:31" */
function seenText(iso: string): string {
  const d = new Date(iso)
  const day = d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
  const time = d.toLocaleTimeString('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit' })
  return day === new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }) ? time : `${day} ${time}`
}

/** Macens läge i en mening, till brytaren och Min enhet */
function macStatusText(status: MacHelperStatus | null | undefined): string {
  if (!status?.paired) return 'Ingen Mac är kopplad.'
  if (macIsOnline(status)) return `Macen är på (hördes av ${seenText(status.lastSeen!)}).`
  return status.lastSeen ? `Macen är av sedan ${seenText(status.lastSeen)}.` : 'Macen är kopplad men har inte hörts av än.'
}

function SwitchRow({ title, on, disabled, onToggle, children }: {
  title: string; on: boolean; disabled?: boolean; onToggle: () => void; children: ReactNode
}) {
  return (
    <div className="px-4 sm:px-5 py-4 flex items-start gap-4">
      <div className="flex-1 min-w-0 space-y-1">
        <p className={titleCls}>{title}</p>
        {children}
      </div>
      <FlowSwitch on={on} label={title} disabled={disabled} onToggle={onToggle} />
    </div>
  )
}

// Ett steg i dagen (påminnelse, kontroll, utskick): klockslag vardag och helg, och brytaren om steget har en
function StepCard({ step, title, times, on, disabled, onToggle, children }: {
  step: string; title: string; times: [string, string]; on?: boolean; disabled?: boolean; onToggle?: () => void; children: ReactNode
}) {
  const off = onToggle && !on
  return (
    <div className="px-4 sm:px-5 py-4 space-y-2 min-w-0">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <p className={hintCls}>{step}</p>
          <p className={titleCls}>{title}</p>
        </div>
        {onToggle && <FlowSwitch on={!!on} label={title} disabled={disabled} onToggle={onToggle} />}
      </div>
      <p className={`tabular-nums ${off ? 'text-slate-500 dark:text-zinc-400' : 'text-slate-900 dark:text-zinc-100'}`}>
        <span className="text-2xl font-semibold">{times[0]}</span>
        <span className={`${hintCls} ml-2`}>vardag · helg </span>
        <span className="text-sm font-semibold">{times[1]}</span>
      </p>
      {children}
    </div>
  )
}

// Texten i påminnelserna till personalen, en per språk. Fälten ({namn} …) fylls i när den skickas.
function ReminderTextEditor({ settings }: { settings: FlowSettings }) {
  const update = useUpdateFlowSettings()
  const { data: vendors } = useVendors()
  const { data: locations } = useAdminLocations()
  const { data: employees } = useAdminEmployees()
  const { data: languages } = useEmployeeLanguages()
  const [language, setLanguage] = useState<ReminderLanguage>('sv')
  // Det som är skrivet men inte sparat, per språk
  const [drafts, setDrafts] = useState<Partial<Record<ReminderLanguage, string>>>({})
  const field = useRef<HTMLTextAreaElement>(null)

  const savedText = (l: ReminderLanguage) => settings.reminderTexts[l] ?? DEFAULT_REMINDER_TEXTS[l]
  const unsaved = (l: ReminderLanguage) => drafts[l] !== undefined && drafts[l].trim() !== savedText(l)
  const text = drafts[language] ?? savedText(language)
  const problem = reminderTemplateProblem(text)
  const setText = (value: string) => setDrafts(d => ({ ...d, [language]: value }))

  // Fältet hamnar där markören står, med mellanslag mot ordet före
  const insert = (token: string) => {
    const el = field.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    const before = text.slice(0, start)
    const added = /[^\s("]$/.test(before) ? ` ${token}` : token
    setText(before + added + text.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + added.length, start + added.length)
    })
  }

  const save = () => {
    const value = text.trim()
    update.mutate({ reminderTexts: { ...settings.reminderTexts, [language]: value === DEFAULT_REMINDER_TEXTS[language] ? null : value } }, {
      onSuccess: () => {
        setDrafts(d => ({ ...d, [language]: undefined }))
        toast.success('Texten är sparad')
      },
      onError: err => toast.error(err instanceof Error ? err.message : 'Kunde inte spara'),
    })
  }

  // Två exempel: ett med tid och "Ingen beställning", ett utan (tiden har gått, flera leverantörer)
  const noOrderVendor = vendors?.find(v => v.name === NO_ORDER_BUTTON_VENDOR) ?? { name: NO_ORDER_BUTTON_VENDOR }
  const others = (vendors ?? []).filter(v => v.name !== NO_ORDER_BUTTON_VENDOR).slice(0, 2).map(v => v.name)
  const example = {
    kind: 'remind' as const, recipient: 'Anna', locationName: locations?.[0]?.name ?? 'Butiken', language,
    texts: { ...settings.reminderTexts, [language]: text },
  }
  const examples = [
    { title: `${NO_ORDER_BUTTON_VENDOR}, före utskickstiden`, body: reminderText({ ...example, vendors: [noOrderVendor.name], deadline: sendTimeFor(settings, noOrderVendor, stockholmDay(new Date())) }) },
    { title: 'Andra leverantörer, när tiden har gått', body: reminderText({ ...example, vendors: others.length ? others : ['Tingstad'], deadline: null }) },
  ]
  const active = (employees ?? []).filter(e => e.active)
  const readers = active.filter(e => (languages?.get(e.id) ?? 'sv') === language)

  return (
    <div className={`${cardCls} px-4 sm:px-5 py-4 space-y-4`}>
      <div className="space-y-2">
        <div role="radiogroup" aria-label="Språk" className={segWrapCls}>
          {REMINDER_LANGUAGES.map(l => (
            <button key={l.value} role="radio" aria-checked={language === l.value} onClick={() => setLanguage(l.value)} className={segBtnCls(language === l.value)}>
              {l.label}{unsaved(l.value) && ' (ej sparad)'}
            </button>
          ))}
        </div>
        {employees && languages && (
          <p className={hintCls}>
            {readers.length
              ? `${readers.length} av ${active.length} får den här texten.`
              : 'Ingen får den här texten än.'} Språket väljs per person under Personal.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <p className={fieldLabelCls}>Tryck för att lägga in ett fält</p>
        <div className="flex flex-wrap gap-1.5">
          {REMINDER_FIELDS.map(f => (
            <button key={f.field} onClick={() => insert(f.field)} className={`${pillAddCls} [@media(hover:none)]:min-h-[44px]`}>
              <Plus size={13} /> {f.label}
            </button>
          ))}
        </div>
        <textarea ref={field} value={text} onChange={e => setText(e.target.value)} rows={4} aria-label="Påminnelsens text"
          aria-invalid={!!problem} aria-describedby="reminder-text-status"
          className={`${inputCls} h-auto py-2 resize-none`} />
        <p id="reminder-text-status" className={problem ? 'text-xs font-semibold text-red-700 dark:text-red-400' : hintCls}>
          {problem ?? `${text.trim().length} av ${REMINDER_TEMPLATE_MAX} tecken. Länken till beställningen läggs till sist.`}
        </p>
        <MoreText summary="Fälten fylls i när påminnelsen skickas.">
          <p><b>{'{när}'}</b> blir {language === 'vi' ? '"trước 13:30"' : '"före 13:30"'}, leverantörens utskickstid. Har den gått blir det {language === 'vi' ? '"ngay"' : '"nu"'}.</p>
          <p><b>{'{ingen}'}</b> blir {language === 'vi' ? 'hoặc bấm' : 'eller tryck'} &quot;Ingen beställning&quot;, men bara för {NO_ORDER_BUTTON_VENDOR}, som är ensam om den knappen på beställningssidan.</p>
          <p>Texten används i SMS:et, i notisen och i Påminn på tavlan, både vid påminnelsen och vid kontrollen.</p>
        </MoreText>
      </div>

      <div className="space-y-2">
        <p className={fieldLabelCls}>Så här blir den</p>
        {examples.map(x => (
          <div key={x.title} className="space-y-1">
            <p className={hintCls}>{x.title}</p>
            <p className="w-fit max-w-full rounded-2xl rounded-bl-md bg-slate-100 dark:bg-zinc-800 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100 whitespace-pre-wrap break-words">{x.body}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <button onClick={save} disabled={!unsaved(language) || !!problem || update.isPending} className={`${primaryBtnCls} h-11`}>
          {update.isPending && <Spinner size={16} className="border-white border-t-white/30" />}
          Spara texten
        </button>
        {text.trim() !== DEFAULT_REMINDER_TEXTS[language] && (
          <button onClick={() => setText(DEFAULT_REMINDER_TEXTS[language])} className={`${secondaryBtnCls} h-11`}>Standardtext</button>
        )}
      </div>
    </div>
  )
}

function OrderFlowTab() {
  const { data, isLoading } = useFlowSettings()
  const update = useUpdateFlowSettings()
  const { data: employees } = useAdminEmployees()
  const { data: pushCounts } = useStaffPushCounts()
  const { data: phones } = useEmployeeContacts()
  const { data: vendors } = useVendors()
  const { data: lastSends } = useVendorLastSends()
  const { data: macStatus } = useMacHelperStatus()
  const { data: locations } = useAdminLocations()
  const { data: products } = useProducts()
  const [editingTimes, setEditingTimes] = useState(false)
  const [timeVendorId, setTimeVendorId] = useState<string | null>(null)
  const [showMore, setShowMore] = useState(false)
  const updateVendor = useUpdateVendor()
  if (isLoading) return <div className="flex justify-center py-8"><Spinner /></div>
  if (!data?.available) return <div className={cardCls}><EmptyRow>Beställningsflödet är inte aktiverat i databasen.</EmptyRow></div>
  const on = data.settings.boardOverview
  const { weekday, weekend, remindersEnabled, remindDayBefore, smsFallback, autoSend, dryRun, macSms, chefsAuto } = data.settings
  const onError = (err: unknown) => toast.error(err instanceof Error ? err.message : 'Kunde inte spara')
  const toggle = () => update.mutate({ boardOverview: !on }, { onError })

  const toggleReminders = async () => {
    if (!remindersEnabled) {
      const ok = await confirmDialog({
        title: 'Slå på påminnelser?',
        message: `Den som beställer får ${macSms ? 'ett SMS från Macen' : 'en notis'} ${weekday.remind} (helg ${weekend.remind}) när en order saknas från ${remindNames || 'en vald leverantör'}. ${weekday.check} (helg ${weekend.check}) påminns ansvarig om det som fortfarande saknas, och reserven om ansvarig är ledig.${macSms && withPhone.length < active.length ? ` Telefonnummer saknas för ${active.length - withPhone.length} av ${active.length} i personalen.` : ''}`,
        confirmLabel: 'Slå på',
      })
      if (!ok) return
    }
    update.mutate({ remindersEnabled: !remindersEnabled }, { onError })
  }

  const toggleAutoSend = async () => {
    if (!autoSend && !dryRun) {
      const ok = await confirmDialog({
        title: 'Slå på automatiskt utskick?',
        message: `Öppna ordrar utan flagga skickas till leverantörerna ${weekday.send} (helg ${weekend.send}), ett meddelande per leverantör.${ownNote} Ordrar som kommer senare samma dag följer leverantörens inställning för sena ordrar.`,
        confirmLabel: 'Slå på',
      })
      if (!ok) return
    }
    update.mutate({ autoSend: !autoSend }, { onError })
  }

  const toggleDryRun = async () => {
    if (dryRun) {
      const ok = await confirmDialog({
        title: 'Stäng av torrkörningen?',
        message: `Från nästa utskick mailas ordrarna på riktigt till leverantörerna${autoSend ? `, ${weekday.send} (helg ${weekend.send})` : ' när automatiskt utskick är på'}. Kolla gärna Logg först: där står vad torrkörningen skulle ha skickat.${ownNote}`,
        confirmLabel: 'Skicka på riktigt',
        danger: true,
      })
      if (!ok) return
    }
    update.mutate({ dryRun: !dryRun }, { onError })
  }

  const toggleMacSms = async () => {
    if (!macSms) {
      const ok = await confirmDialog({
        title: 'Slå på SMS via Macen?',
        message: `Leverantörer som senast fick sin order via SMS får den från Macen via Meddelanden vid utskickstiden${dryRun ? ' (i torrkörning skickas inget)' : ''}. Personalens påminnelser går samma väg. Är Macen av skickas inget SMS och notisen säger det.`,
        confirmLabel: 'Slå på',
      })
      if (!ok) return
    }
    update.mutate({ macSms: !macSms }, { onError })
  }

  const toggleChefs = async () => {
    if (!chefsAuto) {
      const ok = await confirmDialog({
        title: 'Beställa automatiskt från Chefs Culinar?',
        message: `Öppna Chefs Culinar-ordrar läggs direkt hos dem vid utskickstiden, på butikens kundnummer${dryRun ? ' (i torrkörning läggs inget)' : '. Det är en riktig beställning'}.`,
        confirmLabel: 'Slå på',
      })
      if (!ok) return
    }
    update.mutate({ chefsAuto: !chefsAuto }, { onError })
  }

  // Vilka leverantörer som kan mailas automatiskt: samma bedömning som utskicket gör
  const lastByVendor = new Map((lastSends ?? []).map(l => [l.vendor_name, l]))
  const allRoutes = (vendors ?? []).map(v => ({ vendor: v, name: v.name, route: autoSendRoute(v, lastByVendor.get(v.name)) }))
  const routes = allRoutes.map(r => ({ ...r, route: shownRoute(r.route, { macSms, chefsAuto }) }))
  const autoVendors = routes.filter(r => r.route.kind === 'email')
  const smsVendors = routes.filter(r => r.route.kind === 'sms')
  const chefsVendors = routes.filter(r => r.route.kind === 'chefs')
  const manualVendors = routes.filter(r => r.route.kind === 'hold')
  // Egen utskickstid kan väljas för allt som skickas automatiskt (och visas om den redan är vald)
  const timed = routes.filter(r => r.route.kind !== 'hold' || ownTimesText(r.vendor))
  const timeVendor = timed.find(r => r.vendor.id === timeVendorId)?.vendor ?? null
  const ownNote = timed.some(r => ownTimesText(r.vendor)) ? ' Leverantörer med egen utskickstid skickas på sin tid.' : ''
  // Leverantörerna som skulle få SMS om brytaren slogs på
  const smsCandidates = allRoutes.filter(r => r.route.kind === 'sms')
  const macOnline = macIsOnline(macStatus)
  // Chefs Culinar: butiker med kundnummer, och varor som stoppar en automatisk beställning
  const chefsStores = (locations ?? []).filter(l => l.chefsculinar_customer_id).map(l => l.name)
  const noArticle = (products ?? []).filter(p => p.active && isChefsVendor(p.vendor ?? '') && !p.chefsculinar_id).map(p => p.name)

  // Leverantörerna som påminner personalen (ReminderVendors)
  const remindNames = joinSwedish((vendors ?? []).filter(v => v.remind_staff).map(v => v.name))

  const active = (employees ?? []).filter(e => e.active)
  const withPush = active.filter(e => (pushCounts?.get(e.id) ?? 0) > 0)
  const withPhone = active.filter(e => phones?.has(e.id))

  const status: { label: string; on: boolean; warn?: boolean }[] = [
    { label: 'Dagsöversikt', on },
    { label: 'Påminnelser', on: remindersEnabled },
    ...(SMS_FALLBACK_AVAILABLE ? [{ label: 'SMS-reserv', on: smsFallback }] : []),
    { label: 'Auto-utskick', on: autoSend },
    { label: 'SMS via Macen', on: macSms, warn: macSms && !macOnline },
    { label: 'Chefs Culinar', on: chefsAuto },
    { label: 'Torrkörning', on: dryRun, warn: true },
  ]

  return (
    <div className="space-y-5">
      <div className={`${cardCls} px-4 py-3 flex flex-wrap gap-1.5`} aria-label="Läge just nu">
        {status.map(s => (
          <span key={s.label} className={s.on ? (s.warn ? pillWarnCls : pillOkCls) : pillCls}>
            {s.on && <Check size={13} />}
            {s.label} {s.on ? 'på' : 'av'}
          </span>
        ))}
      </div>

      <Section title="1 · Dagen · svensk tid">
        <div className={`${cardCls} ${rowsCls} overflow-hidden`}>
          <div className="grid sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-zinc-800">
          <StepCard step="1 · Påminnelse" times={[weekday.remind, weekend.remind]} title="Påminnelser till personalen" on={remindersEnabled} disabled={update.isPending} onToggle={toggleReminders}>
            <MoreText summary={<><Bell size={13} className="inline -mt-0.5 mr-1" />{macSms && `Telefonnummer: ${withPhone.length} av ${active.length} · `}Notiser i mobilen: {withPush.length} av {active.length}.</>}>
              <p>
                Vid påminnelsetiden påminns den som beställer i dag, och vid kontrollen ansvarig, när en väntad
                order saknas. Reserven påminns bara när ansvarig är ledig enligt schemat. {remindNames ? `Gäller ${remindNames}.` : 'Ingen leverantör är vald än.'} Välj
                leverantörer under Leverantörer.
              </p>
              <p>
                {macSms
                  ? 'Är Macen på går påminnelsen som SMS från den, som iMessage om ni redan har en iMessage-tråd. Är Macen av, eller saknas numret, går den som notis i mobilen till den som har slagit på det på beställningssidan.'
                  : 'Den går som notis i mobilen till den som har slagit på det på beställningssidan. Slå på SMS via Macen för att skicka SMS i stället.'}
                {' '}Går det inte att nå någon får du en notis om vem.
              </p>
              {macSms && withPhone.length < active.length && (
                <p>Nummer saknas: {active.filter(e => !phones?.has(e.id)).map(e => e.name).join(', ')}. Lägg in dem under Personal.</p>
              )}
              {withPush.length > 0 && <p>Notiser påslagna: {withPush.map(e => e.name).join(', ')}.</p>}
            </MoreText>
          </StepCard>
          <StepCard step="2 · Kontroll" times={[weekday.check, weekend.check]} title="Följer påminnelsen">
            <p className={bodyCls}>Saknas ordern fortfarande påminns ansvarig, och reserven om ansvarig är ledig.</p>
          </StepCard>
          <StepCard step="3 · Utskick" times={[weekday.send, weekend.send]} title="Automatiskt utskick" on={autoSend} disabled={update.isPending} onToggle={toggleAutoSend}>
            <MoreText summary={vendors
              ? `Mailas: ${autoVendors.length}${macSms ? ` · SMS från Macen: ${smsVendors.length}` : ''}${chefsVendors.length ? ` · beställs: ${chefsVendors.length}` : ''} · för hand: ${manualVendors.length}.`
              : 'Skickar öppna ordrar vid utskickstiden.'}>
              {vendors && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {autoVendors.length
                      ? autoVendors.map(r => (
                        <span key={r.name} className={pillOkCls}><Mail size={13} />{r.route.kind === 'email' ? `${r.name} (${r.route.email})` : r.name}</span>
                      ))
                      : <span className={pillCls}>Ingen leverantör mailas än</span>}
                  </div>
                  {smsVendors.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {smsVendors.map(r => (
                        <span key={r.name} className={pillOkCls}><MessageSquare size={13} />{r.route.kind === 'sms' ? `${r.name} (${r.route.phone})` : r.name}</span>
                      ))}
                    </div>
                  )}
                  {chefsVendors.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {chefsVendors.map(r => <span key={r.name} className={pillOkCls}><ShoppingBag size={13} />{r.name}</span>)}
                    </div>
                  )}
                  {manualVendors.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {manualVendors.map(r => (
                        <span key={r.name} className={pillCls}>{r.name} · {r.route.kind === 'hold' ? AUTO_HOLD_TEXT[r.route.reason] : ''}</span>
                      ))}
                    </div>
                  )}
                </>
              )}
              <p>
                Vid utskickstiden skickas öppna ordrar till leverantören, med samma adress som senast. Har flera butiker
                beställt från samma leverantör går det ett meddelande med en del per butik, som Express.
                Dubbletter och ovanliga antal hålls kvar tills du har valt. När leverantören är skickad blir den klar på
                kortet, och kortet blir klart när alla leverantörer är det. Efteråt får backoffice en notis.
              </p>
              <p>
                En order som kommer efter utskicket följer leverantörens inställning under Leverantörer:
                samlat vid leverantörens sista tid, för sig efter ett antal minuter, eller med nästa dags utskick. Har
                butiken redan fått någon av varorna skickad i dag hålls den kvar tills du har valt.
              </p>
            </MoreText>
          </StepCard>
          </div>
          <div className="px-4 sm:px-5 py-3">
            <button onClick={() => setEditingTimes(true)} className={secondaryBtnCls}>
              <Clock size={16} /> Ändra tider
            </button>
          </div>
          <SwitchRow title="Påminn dagen före" on={remindDayBefore} disabled={update.isPending}
            onToggle={() => update.mutate({ remindDayBefore: !remindDayBefore }, { onError })}>
            <MoreText summary={remindersEnabled ? 'När ansvarig är ledig i morgon.' : 'Kräver Påminnelser till personalen.'}>
              <p>
                Ska en beställning göras i morgon men ansvarig är ledig då enligt schemat, får hen ett meddelande i dag
                {' '}{weekday.remind} (helg {weekend.remind}): "{AHEAD_REMINDER_TEXTS.sv.replace('{namn}', 'Michelle').replace('{leverantör}', 'Easy Asia')}"
              </p>
              <p>
                Gäller samma leverantörer som påminnelserna, och bara när ansvarig jobbar i dag och leverantören inte
                redan beställs i dag. Läggs ordern i dag räknas den som morgondagens, och reserven påminns inte i morgon.
              </p>
            </MoreText>
          </SwitchRow>
          <div>
            <button onClick={() => setShowMore(m => !m)} aria-expanded={showMore}
              className="w-full min-h-[52px] px-4 sm:px-5 py-2 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-zinc-800/60 transition-colors">
              <span className="flex-1 min-w-0">
                <span className={`${titleCls} block`}>{showMore ? 'Visa mindre' : 'Visa mer'}</span>
                <span className={`${hintCls} block truncate`}>Torrkörning, SMS-väg, Chefs Culinar, dagsöversikt, påminnelsens text</span>
              </span>
              <ChevronRight size={16} className={`shrink-0 text-slate-500 dark:text-zinc-400 transition-transform ${showMore ? 'rotate-90' : ''}`} />
            </button>
            <Collapse open={showMore}>
              <div className={`${rowsCls} border-t border-slate-200 dark:border-zinc-800`}>
          <SwitchRow title="Torrkörning" on={dryRun} disabled={update.isPending} onToggle={toggleDryRun}>
            <p className={bodyCls}>
              {dryRun
                ? 'På: inget skickas. Det som skulle ha skickats visas på korten och i Logg, med mottagare och text.'
                : 'Av: ordrarna skickas på riktigt vid utskickstiden.'}
            </p>
          </SwitchRow>
          <SwitchRow title="SMS via Macen" on={macSms} disabled={update.isPending} onToggle={() => { void toggleMacSms() }}>
            <MoreText summary={<><Laptop size={13} className="inline -mt-0.5 mr-1" />{macStatusText(macStatus)}</>}>
              <p>
                Leverantörer som senast fick sin order via SMS
                {smsCandidates.length > 0 && <> ({smsCandidates.map(r => r.name).join(', ')})</>} får den från Macen,
                via Meddelanden, ett SMS per leverantör. Är Macen av eller i viloläge vid utskickstiden skickas inget
                SMS: notisen säger det och ordern ligger kvar för hand.
              </p>
              <p>Personalens påminnelser går samma väg, till numret under Personal.</p>
              <p>Macen kopplas under Min enhet, på Macen, med SMS-utskick Mac-hjälpare.</p>
            </MoreText>
          </SwitchRow>
          <SwitchRow title="Chefs Culinar automatiskt" on={chefsAuto} disabled={update.isPending} onToggle={() => { void toggleChefs() }}>
            <MoreText summary={<><ShoppingBag size={13} className="inline -mt-0.5 mr-1" />{chefsStores.length
              ? `Beställs åt ${chefsStores.join(', ')}.`
              : 'Ingen butik har kundnummer hos Chefs Culinar.'}</>}>
              <p>
                Vid utskickstiden läggs ordern direkt hos Chefs Culinar, som när du trycker på Skicka till ChefsCulinar.
                Butiker med samma kundnummer blir en beställning. Svarar de inte tydligt läggs ordern aldrig om av sig
                själv: kortet och notisen säger att du ska kolla hos dem först.
              </p>
              {noArticle.length > 0 && (
                <p>Saknar artikelnummer: {noArticle.join(', ')}. En order med en sådan vara hålls kvar för hand.</p>
              )}
            </MoreText>
          </SwitchRow>
          {SMS_FALLBACK_AVAILABLE && (
            <SwitchRow title="SMS som reserv" on={smsFallback} disabled={update.isPending}
              onToggle={() => update.mutate({ smsFallback: !smsFallback }, { onError })}>
              <MoreText summary={<><Phone size={13} className="inline -mt-0.5 mr-1" />{withPhone.length
                ? `Telefonnummer finns för ${withPhone.length} av ${active.length}.`
                : 'Inga telefonnummer inlagda än.'}</>}>
                <p>
                  SMS via 46elks till den som saknar notiser i mobilen, eller inte har öppnat notisen inom 30 minuter och
                  fortfarande inte beställt. Telefonnumret läggs in under Personal.
                </p>
              </MoreText>
            </SwitchRow>
          )}
          <SwitchRow title="Dagsöversikt på Orders" on={on} disabled={update.isPending} onToggle={toggle}>
            <MoreText summary="Vem beställer, vad saknas, dubbletter.">
              <p>Dagens flöde, vem som beställer, leverantörer som saknas, dubbletter och kolumner sorterade efter behov. Av = tavlan ser ut som förut.</p>
            </MoreText>
          </SwitchRow>
                <div className="px-4 sm:px-5 py-4 space-y-2">
                  <p className={titleCls}>Påminnelsens text</p>
                  <ReminderTextEditor settings={data.settings} />
                </div>
              </div>
            </Collapse>
          </div>
        </div>
      </Section>

      <Section title="2 · Leverantörer">
        <p className={`${hintCls} px-1 -mt-1 mb-2`}>
          Gäller alla butiker. Vanlig utskickstid är {weekday.send} (helg {weekend.send}). Tryck på Ändra för egen tid,
          sista tid för dagen och vad som händer med ordrar som kommer efter utskicket.
        </p>
        <div className={`${cardCls} ${rowsCls} overflow-hidden`}>
          {routes.map(r => {
            const own = ownTimesText(r.vendor)
            const canTime = r.route.kind !== 'hold' || !!own
            // Visa det nya läget medan det sparas
            const saving = updateVendor.isPending && updateVendor.variables?.id === r.vendor.id
            const remind = saving ? !!updateVendor.variables?.remind_staff : !!r.vendor.remind_staff
            return (
              <div key={r.vendor.id} className="px-4 sm:px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex-1 min-w-[8rem]">
                  <p className={`${titleCls} truncate`}>{r.name}</p>
                  <p className={hintCls}>
                    {r.route.kind === 'email' ? 'Mailas' : r.route.kind === 'sms' ? 'SMS från Macen' : r.route.kind === 'chefs' ? 'Beställs direkt' : 'Skickas för hand'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={hintCls}>Påminn personalen</span>
                  <FlowSwitch on={remind} label={`Påminn personalen om ${r.name}`} disabled={updateVendor.isPending}
                    onToggle={() => updateVendor.mutate({ id: r.vendor.id, remind_staff: !remind }, { onError })} />
                </div>
                <div className="w-full sm:w-72 flex items-center gap-3">
                  <div className="flex-1 min-w-0 text-sm tabular-nums">
                    {canTime ? (
                      <>
                        <p className={own ? 'font-semibold text-slate-900 dark:text-zinc-100' : bodyCls}>
                          Utskick {own ?? `${weekday.send} · helg ${weekend.send}`}
                        </p>
                        <p className={hintCls}>Sena ordrar: {lateRuleText(r.vendor)}</p>
                      </>
                    ) : (
                      <p className={hintCls}>Ingen utskickstid. Skickas från tavlan.</p>
                    )}
                  </div>
                  {canTime && (
                    <button onClick={() => setTimeVendorId(r.vendor.id)} aria-label={`Ändra tider för ${r.name}`} className={secondaryBtnCls}>Ändra</button>
                  )}
                </div>
              </div>
            )
          })}
          {routes.length === 0 && <EmptyRow>Inga leverantörer än.</EmptyRow>}
        </div>
        {vendors && (!remindNames || !remindersEnabled) && (
          <p role="status" className="mt-2 rounded-lg bg-amber-50 dark:bg-amber-950/50 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            {remindersEnabled
              ? 'Ingen leverantör påminner personalen, så inga automatiska påminnelser skickas.'
              : 'Påminnelser till personalen är avstängt, så inget skickas automatiskt.'}
          </p>
        )}
      </Section>

      <Section title="3 · Butiker">
        <p className={`${hintCls} px-1 -mt-1 mb-2`}>
          Vem som beställer, vilka dagar varje leverantör väntas och avvikande dagar. Tryck på en butik.
        </p>
        <div className={`${cardCls} overflow-hidden`}>
          <OrderFlowLocations settings={data.settings} />
        </div>
      </Section>

      <TimesModal open={editingTimes} onClose={() => setEditingTimes(false)} settings={data.settings} />
      <VendorTimeModal vendor={timeVendor} onClose={() => setTimeVendorId(null)} settings={data.settings} />
    </div>
  )
}

// ── Min enhet ────────────────────────────────────────────────────────────────

// Per enhet: hur SMS-knappen skickar (smsMode.ts). Genvägen måste vara installerad
// på enheten, Mac-hjälparen måste köras på datorn (scripts/mac-sms-helper).
const SMS_MODES: { mode: SmsMode; label: string; help: ReactNode }[] = [
  { mode: 'messages', label: 'Meddelanden', help: <>Öppnar Meddelanden med texten ifylld och frågar &quot;Skickat?&quot;. Fungerar överallt.</> },
  { mode: 'shortcut', label: 'Genväg', help: <>Kör genvägen <span className="font-semibold text-slate-900 dark:text-zinc-100">{SMS_SHORTCUT_NAME}</span>, som skickar SMS:et och bekräftar till wOrder. Genvägar blinkar förbi. För iPhone.</> },
  { mode: 'mac', label: 'Mac-hjälpare', help: <>Skickar helt i bakgrunden via Meddelanden på den här Macen. Kräver att Mac-hjälparen är installerad.</> },
]

function SmsModeSection() {
  const [mode, setMode] = useState(getSmsMode)
  const [helper, setHelper] = useState<'idle' | 'checking' | 'ok' | 'missing'>('idle')
  const [info, setInfo] = useState<MacHelperInfo | null>(null)

  const check = async () => {
    setHelper('checking')
    const i = await macHelperInfo()
    setInfo(i)
    setHelper(i ? 'ok' : 'missing')
  }

  useEffect(() => {
    if (getSmsMode() === 'mac') void check()
  }, [])

  const choose = (m: SmsMode) => {
    setSmsMode(m)
    setMode(m)
    if (m === 'mac') void check()
  }

  return (
    <Section title="SMS-utskick">
      <div className={`${cardCls} p-4 space-y-3`}>
        <div role="radiogroup" aria-label="SMS-utskick" className={segWrapCls}>
          {SMS_MODES.map(o => (
            <button key={o.mode} role="radio" aria-checked={mode === o.mode} onClick={() => choose(o.mode)} className={segBtnCls(mode === o.mode)}>
              {o.label}
            </button>
          ))}
        </div>
        <p className={bodyCls}>{SMS_MODES.find(o => o.mode === mode)?.help}</p>
        <Collapse open={mode === 'mac'} className="!mt-0">
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button onClick={() => { void check() }} disabled={helper === 'checking'} className={secondaryBtnCls}>
              Testa anslutning
            </button>
            {helper === 'checking' && <Spinner size={16} />}
            {helper === 'ok' && <span className="flex items-center gap-1 text-sm font-medium text-emerald-700 dark:text-emerald-400"><Check size={15} /> Mac-hjälparen svarar</span>}
            {helper === 'missing' && <span className="text-sm font-medium text-red-600 dark:text-red-400">Ingen Mac-hjälpare hittades på den här datorn</span>}
          </div>
        </Collapse>
        <Collapse open={mode === 'mac' && helper === 'ok' && !!info} className="!mt-0">
          {info && <div className="pt-3"><MacPairing info={info} onPaired={() => { void check() }} /></div>}
        </Collapse>
      </div>
    </Section>
  )
}

// Automatiskt utskick: Macen hämtar SMS-kön (rpc mac_sms_poll). Kopplingen ger Macen en egen nyckel.
function MacPairing({ info, onPaired }: { info: MacHelperInfo; onPaired: () => void }) {
  const { data: status } = useMacHelperStatus()
  const pair = usePairMacHelper()
  const unpair = useUnpairMacHelper()
  const [busy, setBusy] = useState(false)
  // Kopplad här = hjälparen har en nyckel och databasen har en. Har en annan Mac kopplats sedan
  // dess svarar databasen "Fel nyckel" och den här Macen syns som av.
  const pairedHere = info.paired && !!status?.paired

  const doPair = async () => {
    if (status?.paired && !info.paired) {
      const ok = await confirmDialog({
        title: 'Koppla den här Macen i stället?',
        message: 'En annan Mac är kopplad. Bara en Mac i taget kan skicka SMS:en.',
        confirmLabel: 'Koppla den här',
      })
      if (!ok) return
    }
    setBusy(true)
    try {
      const hash = await macHelperPair(import.meta.env.VITE_SUPABASE_URL as string, import.meta.env.VITE_SUPABASE_ANON_KEY as string)
      await pair.mutateAsync(hash)
      toast.success('Macen är kopplad')
      onPaired()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kunde inte koppla Macen')
    } finally {
      setBusy(false)
    }
  }

  const doUnpair = async () => {
    const ok = await confirmDialog({
      title: 'Koppla bort Macen?',
      message: 'Då skickas inga SMS automatiskt förrän en Mac kopplas igen.',
      confirmLabel: 'Koppla bort',
      danger: true,
    })
    if (!ok) return
    try { await unpair.mutateAsync(); toast.success('Macen är bortkopplad') }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Kunde inte koppla bort') }
  }

  return (
    <div className="border-t border-slate-200 dark:border-zinc-700 pt-3 space-y-2">
      <p className={titleCls}>Automatiskt utskick</p>
      {info.version < 3 ? (
        <p className={bodyCls}>
          Mac-hjälparen behöver uppdateras för att kunna skicka SMS:en vid utskickstiden. Kör
          <code className="mx-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-slate-900 dark:text-zinc-100">bash scripts/mac-sms-helper/install.sh</code>
          i wOrder-mappen och tryck sedan Testa anslutning.
        </p>
      ) : (
        <>
          <p className={bodyCls}>
            {pairedHere
              ? <><Laptop size={13} className="inline -mt-0.5 mr-1" />Den här Macen är kopplad. {macStatusText(status)}</>
              : status?.paired
              ? 'En annan Mac är kopplad. Koppla den här om det är den som ska skicka SMS:en.'
              : 'Koppla Macen så att den kan skicka SMS till leverantörerna vid utskickstiden (Beställningsflöde → SMS via Macen). Den behöver vara på och inloggad då.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => { void doPair() }} disabled={busy} className={pairedHere ? secondaryBtnCls : primaryBtnCls}>
              {busy ? <Spinner size={14} /> : <Laptop size={16} />}
              {pairedHere ? 'Koppla om' : 'Koppla den här Macen'}
            </button>
            {status?.paired && (
              <button onClick={() => { void doUnpair() }} disabled={unpair.isPending} className={secondaryBtnCls}>
                Koppla bort
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// "Ovanligt antal" på ordertavlan — hur stor avvikelse från historiken som krävs
function QtyAlertSection() {
  const [value, setValue] = useState(getQtySensitivity)
  const choose = (v: QtySensitivity) => {
    setQtySensitivity(v)
    setValue(v)
  }
  return (
    <Section title="Ovanligt antal">
      <div className={`${cardCls} p-4 space-y-3`}>
        <div role="radiogroup" aria-label="Känslighet för ovanligt antal" className={segWrapCls}>
          {QTY_SENSITIVITIES.map(o => (
            <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => choose(o.value)} className={segBtnCls(value === o.value)}>
              {o.label}
            </button>
          ))}
        </div>
        <p className={bodyCls}>{QTY_SENSITIVITIES.find(o => o.value === value)?.help}</p>
        <p className={hintCls}>
          Jämför varje rad med butikens 8 senaste ordrar av samma vara. Hänsyn tas till hur mycket varan brukar svänga,
          hur länge sedan förra ordern var, om hela ordern är större än vanligt och om andra butiker ökar samma dag.
        </p>
      </div>
    </Section>
  )
}

function DeviceTab() {
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 px-4 py-3 rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50 dark:bg-indigo-950/60">
        <Smartphone size={18} className="shrink-0 text-indigo-700 dark:text-indigo-300" />
        <p className="text-sm text-indigo-900 dark:text-indigo-200">Sparas bara på den här mobilen eller datorn.</p>
      </div>
      <SmsModeSection />
      <QtyAlertSection />
    </div>
  )
}

// ── Produktval ───────────────────────────────────────────────────────────────

function ProductOptionsTab() {
  const { data: categories, isLoading: loadingCats } = useCategories()
  const { data: units, isLoading: loadingUnits } = useUnits()
  const createCategory = useCreateCategory()
  const deleteCategory = useDeleteCategory()
  const renameCategory = useRenameCategory()
  const createUnit = useCreateUnit()
  const deleteUnit = useDeleteUnit()
  const renameUnit = useRenameUnit()

  const handleDeleteMeta = async (fn: (id: string) => Promise<unknown>, id: string) => {
    try { await fn(id) }
    catch { toast.error('Kunde inte ta bort — används kanske') }
  }

  return (
    <div className="space-y-5">
      <MetaSection title="Kategorier" items={categories} loading={loadingCats}
        placeholder="t.ex. Torrvaror"
        onAdd={async name => { await createCategory.mutateAsync(name); toast.success('Kategorin är tillagd') }}
        onDelete={id => handleDeleteMeta(deleteCategory.mutateAsync, id)}
        onRename={async (id, name) => { await renameCategory.mutateAsync({ id, name }); toast.success('Namnet är bytt') }} />
      <MetaSection title="Enheter" items={units} loading={loadingUnits}
        placeholder="t.ex. liter"
        onAdd={async name => { await createUnit.mutateAsync(name); toast.success('Enheten är tillagd') }}
        onDelete={id => handleDeleteMeta(deleteUnit.mutateAsync, id)}
        onRename={async (id, name) => { await renameUnit.mutateAsync({ id, name }); toast.success('Namnet är bytt') }} />
    </div>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────

const TABS = [
  { key: 'butiker', label: 'Butiker' },
  { key: 'personal', label: 'Personal' },
  { key: 'leverantorer', label: 'Leverantörer' },
  { key: 'flode', label: 'Beställningsflöde' },
  { key: 'produktval', label: 'Produktval' },
  { key: 'enhet', label: 'Min enhet' },
] as const
type TabKey = typeof TABS[number]['key']

export default function SettingsPage() {
  const [params, setParams] = useSearchParams()
  const { data: locations } = useAdminLocations()
  const { data: employees } = useAdminEmployees()
  const { data: vendors } = useVendors()
  const { data: flow } = useFlowSettings()
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({})

  // Fliken Beställningsflöde döljs bara när databasen saknar flödet (inte medan den laddar)
  const tabs = TABS.filter(t => t.key !== 'flode' || flow?.available !== false)
  const requested = params.get('flik')
  const active: TabKey = tabs.find(t => t.key === requested)?.key ?? 'butiker'
  const counts: Partial<Record<TabKey, number | undefined>> = {
    butiker: locations?.length,
    personal: employees?.length,
    leverantorer: vendors?.length,
  }

  const select = (key: TabKey) => setParams({ flik: key }, { replace: true })

  // På mobilen ligger flikarna i en rad som scrollar i sidled: håll den valda synlig
  useEffect(() => {
    tabRefs.current[active]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  return (
    <div className="space-y-4 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-zinc-100">Inställningar</h1>
        <p className={`${bodyCls} mt-1`}>Butiker, personal, leverantörer och beställningsflöde</p>
      </div>

      <div role="tablist" aria-label="Inställningar" className="flex gap-1 p-1 rounded-2xl bg-slate-200/70 dark:bg-zinc-800 overflow-x-auto no-scrollbar">
        {tabs.map(t => {
          const on = t.key === active
          const count = counts[t.key]
          return (
            <button
              key={t.key}
              ref={el => { tabRefs.current[t.key] = el }}
              role="tab"
              id={`settings-tab-${t.key}`}
              aria-selected={on}
              aria-controls="settings-panel"
              onClick={() => select(t.key)}
              className={`shrink-0 h-10 px-3.5 rounded-xl text-sm font-semibold whitespace-nowrap transition-colors ${on
                ? 'bg-white dark:bg-zinc-950 text-indigo-700 dark:text-indigo-300 shadow-sm ring-1 ring-indigo-200 dark:ring-indigo-800'
                : 'text-slate-700 dark:text-zinc-300 hover:bg-white/60 dark:hover:bg-zinc-700/60'}`}
            >
              {t.label}
              {count != null && <span className="ml-1.5 text-xs font-medium text-slate-500 dark:text-zinc-400 tabular-nums">{count}</span>}
            </button>
          )
        })}
      </div>

      <div role="tabpanel" id="settings-panel" aria-labelledby={`settings-tab-${active}`}>
        {active === 'butiker' && <LocationsTab />}
        {active === 'personal' && <EmployeesTab />}
        {active === 'leverantorer' && <VendorsTab />}
        {active === 'flode' && <OrderFlowTab />}
        {active === 'produktval' && <ProductOptionsTab />}
        {active === 'enhet' && <DeviceTab />}
      </div>
    </div>
  )
}
