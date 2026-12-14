import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Trash2, MapPin, Users, Pencil, Tag, Layers, Ruler, ChevronRight, Link2, GripVertical, Mail, Phone, X, Check, Split, MessageSquare, AlertTriangle, Workflow, Bell } from 'lucide-react'
import {
  DndContext, closestCenter, PointerSensor, useSensor, useSensors, DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { toSlug } from '../../lib/slug'
import { vendorContacts, newContactId, type VendorContact, type ContactType } from '../../lib/vendorContacts'
import type { SplitRule } from '../../lib/vendorSplit'
import { SMS_SHORTCUT_NAME } from '../../lib/smsShortcut'
import { getSmsMode, setSmsMode, macHelperHealth, type SmsMode } from '../../lib/smsMode'
import { getQtySensitivity, setQtySensitivity } from '../../lib/qtySensitivity'
import { QTY_SENSITIVITIES, type QtySensitivity } from '../../lib/qtyAnomaly'
import { useProducts } from '../../hooks/useProducts'
import {
  useFlowSettings, useUpdateFlowSettings, useEmployeeContacts, useSaveEmployeePhone, useStaffPushCounts,
  useVendorLastSends,
} from '../../hooks/useOrderFlow'
import { toE164, SMS_FALLBACK_AVAILABLE, autoSendRoute, AUTO_HOLD_TEXT } from '../../lib/orderFlow'
import OrderFlowLocations from '../../components/admin/flow/OrderFlowLocations'
import TimesModal from '../../components/admin/flow/TimesModal'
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
import Spinner from '../../components/ui/Spinner'
import toast from 'react-hot-toast'
import { confirmDialog } from '../../store/confirmStore'
import type { EmployeeWithLocations } from '../../types'

// ── Reusable tag-list section ────────────────────────────────────────────────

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
      <span className="flex items-center pl-2 pr-1 py-1 bg-indigo-50 dark:bg-indigo-950 border border-indigo-200 dark:border-indigo-900 rounded-xl">
        <input
          value={val}
          onChange={e => setVal(e.target.value)}
          onBlur={save}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); save() }
            if (e.key === 'Escape') { setVal(item.name); setEditing(false) }
          }}
          className="text-sm bg-transparent outline-none text-indigo-700 dark:text-indigo-300 w-24"
          autoFocus
        />
      </span>
    )
  }

  return (
    <span
      onDoubleClick={() => { setVal(item.name); setEditing(true) }}
      title="Double-click to rename"
      className="flex items-center gap-1.5 pl-3 pr-2 py-1.5 bg-slate-100 dark:bg-zinc-800 rounded-xl text-sm text-slate-700 dark:text-zinc-200 cursor-default select-none"
    >
      {item.name}
      <button
        onClick={onDelete}
        className="w-4 h-4 rounded-full hover:bg-slate-300 dark:hover:bg-zinc-700 flex items-center justify-center transition-colors text-slate-400 dark:text-zinc-500 hover:text-red-500 dark:hover:text-red-400"
      >
        <Trash2 size={11} />
      </button>
    </span>
  )
}

interface MetaSectionProps {
  icon: React.ReactNode
  title: string
  items: { id: string; name: string }[] | undefined
  loading: boolean
  onAdd: (name: string) => Promise<void>
  onDelete: (id: string) => void
  onRename: (id: string, name: string) => Promise<void>
  placeholder: string
}

function MetaSection({ icon, title, items, loading, onAdd, onDelete, onRename, placeholder }: MetaSectionProps) {
  const [input, setInput] = useState('')
  const [saving, setSaving] = useState(false)

  const handleAdd = async () => {
    const name = input.trim()
    if (!name) return
    setSaving(true)
    try { await onAdd(name); setInput('') }
    finally { setSaving(false) }
  }

  return (
    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-slate-50 dark:border-zinc-800">
        <span className="text-slate-400 dark:text-zinc-500">{icon}</span>
        <h2 className="font-semibold text-slate-900 dark:text-zinc-100">{title}</h2>
      </div>
      <div className="p-4 border-b border-slate-50 dark:border-zinc-800">
        <div className="flex gap-2">
          <input value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleAdd()}
            placeholder={placeholder}
            className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button onClick={handleAdd} disabled={saving || !input.trim()}
            className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-medium hover:bg-indigo-700 disabled:opacity-40 transition-colors flex items-center gap-1.5">
            {saving ? <Spinner size={14} className="border-white border-t-white/30" /> : <Plus size={15} />}
            Add
          </button>
        </div>
      </div>
      <div className="p-4">
        {loading ? <div className="flex justify-center py-4"><Spinner /></div>
          : !items?.length ? <p className="text-slate-400 dark:text-zinc-500 text-sm text-center py-2">None yet.</p>
          : (
            <div className="flex flex-wrap gap-2">
              {items.map(item => (
                <MetaTag
                  key={item.id}
                  item={item}
                  onDelete={() => onDelete(item.id)}
                  onRename={name => onRename(item.id, name)}
                />
              ))}
            </div>
          )}
      </div>
    </div>
  )
}

// ── Vendor section (with reorder support) ────────────────────────────────────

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
  const inputCls = 'text-xs px-2 py-0.5 border border-indigo-300 dark:border-indigo-800 rounded-lg focus:outline-none focus:ring-1 focus:ring-indigo-400 bg-white dark:bg-zinc-900'
  return (
    <span className="flex items-center gap-1 flex-wrap">
      <input
        value={value}
        onChange={e => setValue(e.target.value)}
        onKeyDown={keys}
        type={type === 'email' ? 'email' : 'tel'}
        placeholder={type === 'email' ? 'vendor@email.com' : '+46701234567'}
        className={`${inputCls} ${type === 'email' ? 'w-44' : 'w-36'}`}
        autoFocus
      />
      <input
        value={label}
        onChange={e => setLabel(e.target.value)}
        onKeyDown={keys}
        placeholder="Smeknamn (valfritt)"
        className={`${inputCls} w-36`}
      />
      <button onClick={submit} title="Spara" className="p-1 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950 transition-colors">
        <Check size={12} />
      </button>
      <button onClick={onCancel} title="Avbryt" className="p-1 rounded-lg text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">
        <X size={12} />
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

  const fieldCls = 'text-sm px-2 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 focus:outline-none focus:ring-2 focus:ring-indigo-500'

  return (
    <Modal open={open} onClose={onClose} title={`Dela upp — ${vendorName}`}>
      <div className="space-y-4">
        <p className="text-xs text-slate-500 dark:text-zinc-400">
          Valda varor från butikens order listas under en egen rubrik överst i samma meddelande. Hälften avrundas uppåt till rubriken.
        </p>
        {draft.map((rule, idx) => (
          <div key={idx} className="rounded-xl border border-slate-200 dark:border-zinc-800 p-3 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <select value={rule.location} onChange={e => patch(idx, { location: e.target.value })} className={fieldCls}>
                <option value="">Butik…</option>
                {(locations ?? []).map(l => <option key={l.id} value={l.name}>{l.name}</option>)}
              </select>
              <span className="text-xs text-slate-400 dark:text-zinc-500">→ rubrik</span>
              <input value={rule.label} onChange={e => patch(idx, { label: e.target.value })} placeholder="t.ex. Letsgrab" className={`${fieldCls} w-32`} />
              <button onClick={() => setDraft(d => d.filter((_, i) => i !== idx))} title="Ta bort regel"
                className="ml-auto p-1 rounded-lg text-slate-300 dark:text-zinc-600 hover:text-red-500 dark:hover:text-red-400 transition-colors">
                <Trash2 size={14} />
              </button>
            </div>
            <div className="space-y-1">
              {rule.items.map(it => (
                <div key={it.product_id} className="flex items-center gap-2 text-sm">
                  <span className="flex-1 min-w-0 truncate text-slate-700 dark:text-zinc-200">{productLabel(it.product_id)}</span>
                  <div className="flex rounded-lg border border-slate-200 dark:border-zinc-800 p-0.5 text-xs">
                    {[{ v: 1, l: 'Allt' }, { v: 0.5, l: 'Hälften' }].map(o => (
                      <button key={o.v}
                        onClick={() => patch(idx, { items: rule.items.map(x => x.product_id === it.product_id ? { ...x, share: o.v } : x) })}
                        className={`px-2 py-0.5 rounded-md transition-colors ${it.share === o.v ? 'bg-indigo-600 text-white' : 'text-slate-500 dark:text-zinc-400'}`}>
                        {o.l}
                      </button>
                    ))}
                  </div>
                  <button onClick={() => patch(idx, { items: rule.items.filter(x => x.product_id !== it.product_id) })} title="Ta bort"
                    className="p-1 text-slate-300 dark:text-zinc-600 hover:text-red-500 dark:hover:text-red-400 transition-colors">
                    <X size={12} />
                  </button>
                </div>
              ))}
              <select value="" onChange={e => e.target.value && patch(idx, { items: [...rule.items, { product_id: e.target.value, share: 1 }] })}
                className={`${fieldCls} w-full text-slate-500 dark:text-zinc-400`}>
                <option value="">+ Lägg till produkt…</option>
                {products.filter(p => !rule.items.some(x => x.product_id === p.id)).map(p => (
                  <option key={p.id} value={p.id}>{p.vendor_name ? `${p.vendor_name} (${p.name})` : p.name}</option>
                ))}
              </select>
            </div>
          </div>
        ))}
        <button onClick={() => setDraft(d => [...d, { location: '', label: '', items: [] }])}
          className="flex items-center gap-1 text-sm text-indigo-600 dark:text-indigo-400 hover:underline">
          <Plus size={14} /> Ny regel
        </button>
        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800">Avbryt</button>
          <button onClick={save} disabled={updateVendor.isPending}
            className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-medium hover:bg-indigo-700 disabled:opacity-40">
            Spara
          </button>
        </div>
      </div>
    </Modal>
  )
}

function SortableVendorRow({ id, name, contacts, hide_unit, split_rules, onDelete }: {
  id: string; name: string; contacts: VendorContact[]; hide_unit?: boolean; split_rules: SplitRule[]; onDelete: () => void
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
  const removeContact = (cid: string) => saveContacts(contacts.filter(c => c.id !== cid))

  const addBtnCls = 'flex items-center gap-1 text-xs text-slate-300 dark:text-zinc-600 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors'

  return (
    <div ref={setNodeRef} style={style} className="flex items-start gap-2 px-2 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-zinc-800 group">
      <button {...attributes} {...listeners}
        className="text-slate-300 dark:text-zinc-600 hover:text-slate-500 dark:hover:text-zinc-400 cursor-grab active:cursor-grabbing touch-none p-1 shrink-0 mt-0.5">
        <GripVertical size={15} />
      </button>
      <div className="flex-1 min-w-0">
        {editName ? (
          <input
            value={nameVal}
            onChange={e => setNameVal(e.target.value)}
            onBlur={saveName}
            onKeyDown={e => {
              if (e.key === 'Enter') saveName()
              if (e.key === 'Escape') { setNameVal(name); setEditName(false) }
            }}
            className="text-sm font-medium px-1 py-0.5 border border-indigo-300 dark:border-indigo-800 rounded-lg focus:outline-none focus:ring-1 focus:ring-indigo-400 w-full"
            autoFocus
          />
        ) : (
          <span
            onDoubleClick={() => { setNameVal(name); setEditName(true) }}
            title="Double-click to rename"
            className="text-sm text-slate-700 dark:text-zinc-200 font-medium cursor-default select-none"
          >{nameVal}</span>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
          {/* Kontaktvägar — klick redigerar, X tar bort */}
          {contacts.map(c => editing === c.id ? (
            <ContactForm
              key={c.id}
              type={c.type}
              initial={c}
              onSave={(v, l) => editContact(c.id, v, l)}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <span key={c.id} className="flex items-center gap-0.5">
              <button
                onClick={() => { setAdding(null); setEditing(c.id) }}
                title={c.label ? `${c.value} — klicka för att redigera` : 'Klicka för att redigera'}
                className="flex items-center gap-1 text-xs text-slate-400 dark:text-zinc-500 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
              >
                {c.type === 'email' ? <Mail size={10} /> : <Phone size={10} />}
                {c.label ? (
                  <>
                    <span className="font-medium text-slate-600 dark:text-zinc-300">{c.label}</span>
                    <span className="opacity-70">{c.value}</span>
                  </>
                ) : c.value}
              </button>
              <button
                onClick={() => removeContact(c.id)}
                title="Ta bort"
                className="text-slate-300 dark:text-zinc-600 hover:text-red-500 dark:hover:text-red-400 transition-colors ml-0.5"
              >
                <X size={9} />
              </button>
            </span>
          ))}
          {/* Lägg till ny */}
          {adding ? (
            <ContactForm type={adding} onSave={(v, l) => addContact(adding, v, l)} onCancel={() => setAdding(null)} />
          ) : (
            <>
              <button onClick={() => { setEditing(null); setAdding('email') }} className={addBtnCls}>
                <Mail size={10} /><span className="italic">+ email</span>
              </button>
              <button onClick={() => { setEditing(null); setAdding('phone') }} className={addBtnCls}>
                <Phone size={10} /><span className="italic">+ tel</span>
              </button>
            </>
          )}
          {/* Hide unit toggle */}
          <button
            onClick={() => updateVendor.mutate({ id, hide_unit: !hide_unit })}
            title={hide_unit ? 'Enheter döljs i meddelanden — klicka för att visa' : 'Klicka för att dölja enheter i meddelanden'}
            className={`flex items-center gap-1 text-xs transition-colors rounded px-1 ${hide_unit ? 'text-indigo-600 dark:text-indigo-400 font-medium' : 'text-slate-300 dark:text-zinc-600 hover:text-slate-500 dark:hover:text-zinc-400'}`}
          >
            <span className="tabular-nums">#</span>
            {hide_unit ? 'Antal only' : 'Antal only'}
          </button>
          {/* Delningsregler */}
          <button
            onClick={() => setSplitOpen(true)}
            title="Dela upp en butiks varor under en egen rubrik i meddelandet"
            className={`flex items-center gap-1 text-xs transition-colors rounded px-1 ${split_rules.length ? 'text-indigo-600 dark:text-indigo-400 font-medium' : 'text-slate-300 dark:text-zinc-600 hover:text-slate-500 dark:hover:text-zinc-400'}`}
          >
            <Split size={10} />
            {split_rules.length ? split_rules.map(r => r.label).join(', ') : 'Dela upp'}
          </button>
          <SplitRulesModal open={splitOpen} onClose={() => setSplitOpen(false)} vendorId={id} vendorName={name} rules={split_rules} />
        </div>
      </div>
      <button
        onClick={onDelete}
        className="p-1 rounded-lg text-slate-300 dark:text-zinc-600 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 transition-colors opacity-0 group-hover:opacity-100 shrink-0 mt-0.5"
      >
        <Trash2 size={13} />
      </button>
    </div>
  )
}

function VendorSection() {
  const { data: vendors, isLoading } = useVendors()
  const createVendor = useCreateVendor()
  const deleteVendor = useDeleteVendor()
  const reorderVendors = useReorderVendors()
  const [input, setInput] = useState('')
  const [saving, setSaving] = useState(false)

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  const handleAdd = async () => {
    const name = input.trim()
    if (!name) return
    setSaving(true)
    try { await createVendor.mutateAsync(name); toast.success('Vendor added'); setInput('') }
    finally { setSaving(false) }
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id || !vendors) return
    const ids = vendors.map(v => v.id)
    const newIds = arrayMove(ids, ids.indexOf(active.id as string), ids.indexOf(over.id as string))
    reorderVendors.mutate(newIds)
  }

  return (
    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-slate-50 dark:border-zinc-800">
        <span className="text-slate-400 dark:text-zinc-500"><Tag size={18} /></span>
        <h2 className="font-semibold text-slate-900 dark:text-zinc-100">Vendors</h2>
      </div>
      <div className="p-4 border-b border-slate-50 dark:border-zinc-800">
        <div className="flex gap-2">
          <input
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleAdd()}
            placeholder="e.g. Beverages Co."
            className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            onClick={handleAdd}
            disabled={saving || !input.trim()}
            className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-medium hover:bg-indigo-700 disabled:opacity-40 transition-colors flex items-center gap-1.5"
          >
            {saving ? <Spinner size={14} className="border-white border-t-white/30" /> : <Plus size={15} />}
            Add
          </button>
        </div>
      </div>
      <div className="p-4">
        {isLoading ? <div className="flex justify-center py-4"><Spinner /></div>
          : !vendors?.length ? <p className="text-slate-400 dark:text-zinc-500 text-sm text-center py-2">None yet.</p>
          : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={vendors.map(v => v.id)} strategy={verticalListSortingStrategy}>
                <div className="space-y-0.5">
                  {vendors.map(v => (
                    <SortableVendorRow
                      key={v.id}
                      id={v.id}
                      name={v.name}
                      contacts={vendorContacts(v)}
                      hide_unit={v.hide_unit}
                      split_rules={v.split_rules ?? []}
                      onDelete={async () => {
                        try { await deleteVendor.mutateAsync(v.id) }
                        catch { toast.error('Delete failed — vendor may be in use') }
                      }}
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

// ── Page ─────────────────────────────────────────────────────────────────────

// Per enhet: hur SMS-knappen skickar (smsMode.ts). Genvägen måste vara installerad
// på enheten, Mac-hjälparen måste köras på datorn (scripts/mac-sms-helper).
const SMS_MODES: { mode: SmsMode; label: string; help: ReactNode }[] = [
  { mode: 'messages', label: 'Meddelanden', help: <>Öppnar Meddelanden med texten ifylld och frågar &quot;Skickat?&quot;. Fungerar överallt.</> },
  { mode: 'shortcut', label: 'Genväg', help: <>Kör genvägen <span className="font-medium text-slate-700 dark:text-zinc-200">{SMS_SHORTCUT_NAME}</span>, som skickar SMS:et och bekräftar till wOrder. Genvägar blinkar förbi. För iPhone.</> },
  { mode: 'mac', label: 'Mac-hjälpare', help: <>Skickar helt i bakgrunden via Meddelanden på den här Macen. Kräver att Mac-hjälparen är installerad.</> },
]

function SmsModeSection() {
  const [mode, setMode] = useState(getSmsMode)
  const [helper, setHelper] = useState<'idle' | 'checking' | 'ok' | 'missing'>('idle')

  const check = async () => {
    setHelper('checking')
    setHelper(await macHelperHealth() ? 'ok' : 'missing')
  }

  const choose = (m: SmsMode) => {
    setSmsMode(m)
    setMode(m)
    if (m === 'mac') void check()
  }

  return (
    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-slate-50 dark:border-zinc-800">
        <span className="text-slate-400 dark:text-zinc-500"><MessageSquare size={18} /></span>
        <h2 className="font-semibold text-slate-900 dark:text-zinc-100">SMS-utskick</h2>
        <span className="text-xs text-slate-400 dark:text-zinc-500">den här enheten</span>
      </div>
      <div className="px-5 py-4 space-y-3">
        <div role="radiogroup" aria-label="SMS-utskick" className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-zinc-800">
          {SMS_MODES.map(o => (
            <button key={o.mode} role="radio" aria-checked={mode === o.mode} onClick={() => choose(o.mode)}
              className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium transition-colors ${mode === o.mode
                ? 'bg-white dark:bg-zinc-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200'}`}>
              {o.label}
            </button>
          ))}
        </div>
        <p className="text-sm text-slate-500 dark:text-zinc-400">{SMS_MODES.find(o => o.mode === mode)?.help}</p>
        {mode === 'mac' && (
          <div className="flex items-center gap-2 text-xs">
            <button onClick={() => { void check() }} disabled={helper === 'checking'}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 font-medium hover:bg-slate-200 dark:hover:bg-zinc-700 disabled:opacity-50 transition-colors">
              Testa anslutning
            </button>
            {helper === 'checking' && <Spinner size={14} />}
            {helper === 'ok' && <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><Check size={13} /> Mac-hjälparen svarar</span>}
            {helper === 'missing' && <span className="text-red-500 dark:text-red-400">Ingen Mac-hjälpare hittades på den här datorn</span>}
          </div>
        )}
      </div>
    </div>
  )
}

// "Dagens flöde" på ordertavlan (migration 042) — gäller alla enheter
function FlowSwitch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={`${label}: ${on ? 'på' : 'av'}`}
      onClick={onToggle}
      disabled={disabled}
      className={`relative mt-0.5 w-11 h-7 rounded-full transition-colors disabled:opacity-50 shrink-0 ${on ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-zinc-700'}`}
    >
      <span className={`absolute top-[3px] w-[22px] h-[22px] rounded-full bg-white shadow transition-all ${on ? 'left-[19px]' : 'left-[3px]'}`} />
    </button>
  )
}

function OrderFlowSection() {
  const { data } = useFlowSettings()
  const update = useUpdateFlowSettings()
  const { data: employees } = useAdminEmployees()
  const { data: pushCounts } = useStaffPushCounts()
  const { data: phones } = useEmployeeContacts()
  const { data: vendors } = useVendors()
  const { data: lastSends } = useVendorLastSends()
  const [editingTimes, setEditingTimes] = useState(false)
  if (!data?.available) return null
  const on = data.settings.boardOverview
  const { weekday, weekend, remindersEnabled, smsFallback, autoSend, dryRun } = data.settings
  const onError = (err: unknown) => toast.error(err instanceof Error ? err.message : 'Kunde inte spara')
  const toggle = () => update.mutate({ boardOverview: !on }, { onError })

  const toggleReminders = async () => {
    if (!remindersEnabled) {
      const ok = await confirmDialog({
        title: 'Slå på påminnelser?',
        message: `Den som beställer får en notis ${weekday.remind} (helg ${weekend.remind}) för leverantörer som saknas. ${weekday.check} (helg ${weekend.check}) påminns ansvarig och reserv om det som fortfarande saknas.`,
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
        message: `Öppna ordrar utan flagga mailas till leverantörerna ${weekday.send} (helg ${weekend.send}).`,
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
        message: `Från nästa utskick mailas ordrarna på riktigt till leverantörerna${autoSend ? `, ${weekday.send} (helg ${weekend.send})` : ' när automatiskt utskick är på'}. Kolla gärna Logg först: där står vad torrkörningen skulle ha skickat.`,
        confirmLabel: 'Skicka på riktigt',
        danger: true,
      })
      if (!ok) return
    }
    update.mutate({ dryRun: !dryRun }, { onError })
  }

  // Vilka leverantörer som kan mailas automatiskt: samma bedömning som utskicket gör
  const lastByVendor = new Map((lastSends ?? []).map(l => [l.vendor_name, l]))
  const routes = (vendors ?? []).map(v => ({ name: v.name, route: autoSendRoute(v, lastByVendor.get(v.name)) }))
  const autoVendors = routes.filter(r => r.route.kind === 'email')
  const manualVendors = routes.filter(r => r.route.kind === 'hold')

  const active = (employees ?? []).filter(e => e.active)
  const withPush = active.filter(e => (pushCounts?.get(e.id) ?? 0) > 0)
  const withPhone = active.filter(e => phones?.has(e.id))
  return (
    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-slate-50 dark:border-zinc-800">
        <span className="text-slate-400 dark:text-zinc-500"><Workflow size={18} /></span>
        <h2 className="font-semibold text-slate-900 dark:text-zinc-100">Beställningsflöde</h2>
        <span className="text-xs text-slate-400 dark:text-zinc-500">alla enheter</span>
      </div>
      <div className="px-5 py-4 flex items-start gap-4">
        <div className="flex-1 space-y-1">
          <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">Dagsöversikt på Orders</p>
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            Dagens flöde, vem som beställer, leverantörer som saknas, dubbletter och kolumner sorterade efter behov.
            Av = tavlan ser ut som förut.
          </p>
        </div>
        <FlowSwitch on={on} label="Dagsöversikt" disabled={update.isPending} onToggle={toggle} />
      </div>
      <div className="px-5 py-4 flex items-start gap-4 border-t border-slate-50 dark:border-zinc-800">
        <div className="flex-1 space-y-1">
          <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">Tider</p>
          <p className="text-sm text-slate-500 dark:text-zinc-400 tabular-nums">
            Vardag {weekday.remind} · {weekday.check} · {weekday.send}
            <br />
            Helg {weekend.remind} · {weekend.check} · {weekend.send}
          </p>
          <p className="text-xs text-slate-400 dark:text-zinc-500">Påminnelse · kontroll · utskick, svensk tid.</p>
        </div>
        <button onClick={() => setEditingTimes(true)}
          className="h-10 px-4 rounded-xl border border-slate-200 dark:border-zinc-700 text-sm font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors shrink-0">
          Ändra
        </button>
      </div>
      <div className="px-5 py-4 flex items-start gap-4 border-t border-slate-50 dark:border-zinc-800">
        <div className="flex-1 space-y-1">
          <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">Påminnelser till personalen</p>
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            Notis i mobilen vid påminnelsetiden till den som beställer i dag, och vid kontrollen till ansvarig och
            reserv, för leverantörer som väntas men saknas. Personalen slår på notiserna själv på beställningssidan.
            {!SMS_FALLBACK_AVAILABLE && ' Den som inte har slagit på notiser får ingen påminnelse; det syns i Logg.'}
          </p>
          <p className="text-xs text-slate-400 dark:text-zinc-500">
            <Bell size={11} className="inline -mt-0.5 mr-1" />
            {withPush.length
              ? `Påslaget i mobilen: ${withPush.map(e => e.name).join(', ')} (${withPush.length} av ${active.length}).`
              : 'Ingen har slagit på påminnelser i mobilen än.'}
          </p>
        </div>
        <FlowSwitch on={remindersEnabled} label="Påminnelser" disabled={update.isPending} onToggle={toggleReminders} />
      </div>
      {SMS_FALLBACK_AVAILABLE && <div className="px-5 py-4 flex items-start gap-4 border-t border-slate-50 dark:border-zinc-800">
        <div className="flex-1 space-y-1">
          <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">SMS som reserv</p>
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            SMS via 46elks till den som saknar notiser i mobilen, eller inte har öppnat notisen inom 30 minuter och
            fortfarande inte beställt. Telefonnumret läggs in under Employees.
          </p>
          <p className="text-xs text-slate-400 dark:text-zinc-500">
            <Phone size={11} className="inline -mt-0.5 mr-1" />
            {withPhone.length ? `Telefonnummer finns för ${withPhone.length} av ${active.length}.` : 'Inga telefonnummer inlagda än.'}
          </p>
        </div>
        <FlowSwitch on={smsFallback} label="SMS som reserv" disabled={update.isPending}
          onToggle={() => update.mutate({ smsFallback: !smsFallback }, { onError })} />
      </div>}
      <div className="px-5 py-4 flex items-start gap-4 border-t border-slate-50 dark:border-zinc-800">
        <div className="flex-1 space-y-1">
          <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">Automatiskt utskick</p>
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            Vid utskickstiden mailas öppna ordrar till leverantören, med samma text och adress som Order-knappen.
            Dubbletter och ovanliga antal hålls kvar tills du har valt. Efteråt får backoffice en notis.
          </p>
          {vendors && (
            <div className="text-xs text-slate-400 dark:text-zinc-500 space-y-0.5 pt-0.5">
              <p><Mail size={11} className="inline -mt-0.5 mr-1" />
                Mailas: {autoVendors.length
                  ? autoVendors.map(r => r.route.kind === 'email' ? `${r.name} (${r.route.email})` : r.name).join(', ')
                  : 'ingen leverantör än'}
              </p>
              {manualVendors.length > 0 && (
                <p>För hand: {manualVendors.map(r => `${r.name} (${r.route.kind === 'hold' ? AUTO_HOLD_TEXT[r.route.reason] : ''})`).join(', ')}</p>
              )}
            </div>
          )}
        </div>
        <FlowSwitch on={autoSend} label="Automatiskt utskick" disabled={update.isPending} onToggle={toggleAutoSend} />
      </div>
      <div className="px-5 py-4 flex items-start gap-4 border-t border-slate-50 dark:border-zinc-800">
        <div className="flex-1 space-y-1">
          <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">Torrkörning</p>
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            {dryRun
              ? 'På: inget skickas. Det som skulle ha mailats visas på korten och i Logg, med mottagare och text.'
              : 'Av: ordrarna mailas på riktigt vid utskickstiden.'}
          </p>
        </div>
        <FlowSwitch on={dryRun} label="Torrkörning" disabled={update.isPending} onToggle={toggleDryRun} />
      </div>
      <div className="border-t border-slate-50 dark:border-zinc-800">
        <div className="px-5 pt-4 pb-1 space-y-1">
          <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">Butiker</p>
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            Vem som beställer och när varje leverantör väntas. Utan inställning räknas det ur historiken.
          </p>
        </div>
        <OrderFlowLocations />
      </div>
      <TimesModal open={editingTimes} onClose={() => setEditingTimes(false)} settings={data.settings} />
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
    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-slate-50 dark:border-zinc-800">
        <span className="text-slate-400 dark:text-zinc-500"><AlertTriangle size={18} /></span>
        <h2 className="font-semibold text-slate-900 dark:text-zinc-100">Ovanligt antal</h2>
        <span className="text-xs text-slate-400 dark:text-zinc-500">den här enheten</span>
      </div>
      <div className="px-5 py-4 space-y-3">
        <div role="radiogroup" aria-label="Känslighet för ovanligt antal" className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-zinc-800">
          {QTY_SENSITIVITIES.map(o => (
            <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => choose(o.value)}
              className={`flex-1 py-1.5 [@media(hover:none)]:py-2.5 px-2 rounded-lg text-xs font-medium transition-colors ${value === o.value
                ? 'bg-white dark:bg-zinc-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                : 'text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200'}`}>
              {o.label}
            </button>
          ))}
        </div>
        <p className="text-sm text-slate-500 dark:text-zinc-400">{QTY_SENSITIVITIES.find(o => o.value === value)?.help}</p>
        <p className="text-xs text-slate-400 dark:text-zinc-500">
          Jämför varje rad med butikens 8 senaste ordrar av samma vara. Hänsyn tas till hur mycket varan brukar svänga,
          hur länge sedan förra ordern var, om hela ordern är större än vanligt och om andra butiker ökar samma dag.
        </p>
      </div>
    </div>
  )
}

export default function SettingsPage() {
  const { data: locations, isLoading: loadingLocs } = useAdminLocations()
  const { data: employees, isLoading: loadingEmps } = useAdminEmployees()
  const { data: categories, isLoading: loadingCats } = useCategories()
  const { data: units, isLoading: loadingUnits } = useUnits()

  const createLocation = useCreateLocation()
  const deleteLocation = useDeleteLocation()
  const createEmployee = useCreateEmployee()
  const updateEmployee = useUpdateEmployee()
  const deleteEmployee = useDeleteEmployee()
  const savePhone = useSaveEmployeePhone()
  const { data: phones } = useEmployeeContacts()
  const { data: pushCounts } = useStaffPushCounts()
  const createCategory = useCreateCategory()
  const deleteCategory = useDeleteCategory()
  const renameCategory = useRenameCategory()
  const createUnit = useCreateUnit()
  const deleteUnit = useDeleteUnit()
  const renameUnit = useRenameUnit()

  const [locModal, setLocModal] = useState(false)
  const [empModal, setEmpModal] = useState(false)
  const [editingEmp, setEditingEmp] = useState<EmployeeWithLocations | null>(null)
  const [locName, setLocName] = useState('')
  const [empForm, setEmpForm] = useState({ name: '', location_ids: [] as string[], active: true, phone: '' })

  const handleCreateLocation = async () => {
    if (!locName.trim()) return
    try { await createLocation.mutateAsync(locName.trim()); toast.success('Location created'); setLocName(''); setLocModal(false) }
    catch { toast.error('Failed to create location') }
  }

  const openAddEmployee = () => {
    setEditingEmp(null)
    setEmpForm({ name: '', location_ids: [], active: true, phone: '' })
    setEmpModal(true)
  }

  const openEditEmployee = (emp: EmployeeWithLocations) => {
    setEditingEmp(emp)
    setEmpForm({
      name: emp.name,
      location_ids: emp.employee_locations.map(el => el.location_id),
      active: emp.active,
      phone: phones?.get(emp.id) ?? '',
    })
    setEmpModal(true)
  }

  const handleSaveEmployee = async () => {
    if (!empForm.name.trim()) { toast.error('Name is required'); return }
    if (empForm.location_ids.length === 0) { toast.error('Select at least one location'); return }
    if (SMS_FALLBACK_AVAILABLE && empForm.phone.trim() && !toE164(empForm.phone)) { toast.error('Telefonnumret ser inte rätt ut, t.ex. 070-123 45 67'); return }
    try {
      let id: string
      if (editingEmp) {
        await updateEmployee.mutateAsync({ id: editingEmp.id, name: empForm.name, location_ids: empForm.location_ids, active: empForm.active })
        id = editingEmp.id
        toast.success('Employee updated')
      } else {
        const created = await createEmployee.mutateAsync({ name: empForm.name, location_ids: empForm.location_ids, active: empForm.active })
        id = created.id
        toast.success('Employee added')
      }
      // Telefon för SMS-påminnelser ligger i employee_contacts (syns inte för beställningssidan)
      if (SMS_FALLBACK_AVAILABLE && empForm.phone.trim() !== (phones?.get(id) ?? '')) {
        await savePhone.mutateAsync({ employeeId: id, phone: empForm.phone }).catch(() => toast.error('Telefonnumret kunde inte sparas'))
      }
      setEmpModal(false)
    } catch { toast.error('Failed to save employee') }
  }

  const handleDeleteMeta = async (fn: (id: string) => Promise<unknown>, id: string) => {
    try { await fn(id) }
    catch { toast.error('Delete failed — item may be in use') }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-zinc-100">Settings</h1>
        <p className="text-slate-400 dark:text-zinc-500 text-sm mt-1">Manage locations, employees, and product options</p>
      </div>

      {/* Locations */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-50 dark:border-zinc-800">
          <div className="flex items-center gap-2"><MapPin size={18} className="text-slate-400 dark:text-zinc-500" /><h2 className="font-semibold text-slate-900 dark:text-zinc-100">Locations</h2></div>
          <button onClick={() => setLocModal(true)} className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-medium hover:bg-indigo-700 transition-colors"><Plus size={14} /> Add</button>
        </div>
        <div className="divide-y divide-slate-50 dark:divide-zinc-800">
          {loadingLocs ? <div className="flex justify-center py-8"><Spinner /></div>
            : locations?.map(loc => (
              <div key={loc.id} className="flex items-center justify-between px-5 py-3">
                <Link to={`/admin/locations/${loc.id}`}
                  className="flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-zinc-200 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors group flex-1 min-w-0">
                  {loc.name}
                  <ChevronRight size={14} className="text-slate-300 dark:text-zinc-600 group-hover:text-indigo-400 transition-colors shrink-0" />
                </Link>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}/order/${toSlug(loc.name)}`)
                      toast.success('Order link copied!')
                    }}
                    title="Copy order page link"
                    className="p-1.5 rounded-lg text-slate-300 dark:text-zinc-600 hover:text-indigo-500 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950 transition-colors"
                  >
                    <Link2 size={15} />
                  </button>
                  <button onClick={async () => { if (!await confirmDialog({ title: `Ta bort "${loc.name}"?`, confirmLabel: 'Ta bort', danger: true })) return; try { await deleteLocation.mutateAsync(loc.id); toast.success('Deleted') } catch { toast.error('Failed') } }}
                    className="p-1.5 rounded-lg text-slate-300 dark:text-zinc-600 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 transition-colors"><Trash2 size={15} /></button>
                </div>
              </div>
            ))}
          {!loadingLocs && !locations?.length && <div className="px-5 py-6 text-center text-slate-400 dark:text-zinc-500 text-sm">No locations yet.</div>}
        </div>
      </div>

      {/* Employees */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-50 dark:border-zinc-800">
          <div className="flex items-center gap-2"><Users size={18} className="text-slate-400 dark:text-zinc-500" /><h2 className="font-semibold text-slate-900 dark:text-zinc-100">Employees</h2></div>
          <button onClick={openAddEmployee} className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-medium hover:bg-indigo-700 transition-colors"><Plus size={14} /> Add</button>
        </div>
        <div className="divide-y divide-slate-50 dark:divide-zinc-800">
          {loadingEmps ? <div className="flex justify-center py-8"><Spinner /></div>
            : employees?.map(emp => (
              <div key={emp.id} className="flex items-center justify-between px-5 py-3">
                <div>
                  <p className="text-sm font-medium text-slate-700 dark:text-zinc-200">{emp.name}</p>
                  <p className="text-xs text-slate-400 dark:text-zinc-500">
                    {emp.employee_locations.map(el => el.location?.name).filter(Boolean).join(', ') || '—'}
                    {' · '}{emp.active ? 'Active' : 'Inactive'}
                    {(pushCounts?.get(emp.id) ?? 0) > 0 && (
                      <span title="Påminnelser påslagna i mobilen" className="inline-flex items-center gap-0.5 ml-1.5 text-indigo-500 dark:text-indigo-400">
                        <Bell size={11} /> push
                      </span>
                    )}
                    {SMS_FALLBACK_AVAILABLE && phones?.has(emp.id) && (
                      <span title={phones.get(emp.id)} className="inline-flex items-center gap-0.5 ml-1.5">
                        <Phone size={11} /> {phones.get(emp.id)}
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button onClick={() => openEditEmployee(emp)} className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950 transition-colors"><Pencil size={15} /></button>
                  <button onClick={async () => { if (!await confirmDialog({ title: `Ta bort ${emp.name}?`, confirmLabel: 'Ta bort', danger: true })) return; try { await deleteEmployee.mutateAsync(emp.id); toast.success('Removed') } catch { toast.error('Failed') } }}
                    className="p-1.5 rounded-lg text-slate-300 dark:text-zinc-600 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 transition-colors"><Trash2 size={15} /></button>
                </div>
              </div>
            ))}
          {!loadingEmps && !employees?.length && <div className="px-5 py-6 text-center text-slate-400 dark:text-zinc-500 text-sm">No employees yet.</div>}
        </div>
      </div>

      {/* Vendors */}
      <VendorSection />

      {/* SMS-utskick (per enhet) */}
      <SmsModeSection />
      <QtyAlertSection />
      <OrderFlowSection />

      {/* Categories */}
      <MetaSection icon={<Layers size={18} />} title="Categories" items={categories} loading={loadingCats}
        placeholder="e.g. Dry Goods"
        onAdd={async name => { await createCategory.mutateAsync(name); toast.success('Category added') }}
        onDelete={id => handleDeleteMeta(deleteCategory.mutateAsync, id)}
        onRename={async (id, name) => { await renameCategory.mutateAsync({ id, name }); toast.success('Renamed') }} />

      {/* Units */}
      <MetaSection icon={<Ruler size={18} />} title="Units" items={units} loading={loadingUnits}
        placeholder="e.g. kg"
        onAdd={async name => { await createUnit.mutateAsync(name); toast.success('Unit added') }}
        onDelete={id => handleDeleteMeta(deleteUnit.mutateAsync, id)}
        onRename={async (id, name) => { await renameUnit.mutateAsync({ id, name }); toast.success('Renamed') }} />

      {/* Modals */}
      <Modal open={locModal} onClose={() => setLocModal(false)} title="Add Location">
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-zinc-400 mb-1.5">Location Name</label>
            <input value={locName} onChange={e => setLocName(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleCreateLocation()}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" placeholder="e.g. Downtown" autoFocus />
          </div>
          <button onClick={handleCreateLocation} disabled={createLocation.isPending}
            className="w-full flex items-center justify-center gap-2 bg-indigo-600 text-white py-3 rounded-xl font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors">
            {createLocation.isPending && <Spinner size={18} className="border-white border-t-white/30" />} Add Location
          </button>
        </div>
      </Modal>

      <Modal open={empModal} onClose={() => setEmpModal(false)} title={editingEmp ? 'Edit Employee' : 'Add Employee'}>
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-zinc-400 mb-1.5">Name</label>
            <input value={empForm.name} onChange={e => setEmpForm(f => ({ ...f, name: e.target.value }))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" placeholder="Employee name" autoFocus />
          </div>
          {SMS_FALLBACK_AVAILABLE && <div>
            <label htmlFor="emp-phone" className="block text-xs font-medium text-slate-500 dark:text-zinc-400 mb-1.5">Telefon (för SMS-påminnelser)</label>
            <input id="emp-phone" type="tel" inputMode="tel" autoComplete="off" value={empForm.phone}
              onChange={e => setEmpForm(f => ({ ...f, phone: e.target.value }))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" placeholder="070-123 45 67" />
          </div>}
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-zinc-400 mb-2">Locations</label>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {locations?.map(l => {
                const checked = empForm.location_ids.includes(l.id)
                return (
                  <label key={l.id} className={`flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors ${checked ? 'bg-indigo-50 dark:bg-indigo-950 border border-indigo-200 dark:border-indigo-900' : 'border border-slate-100 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800'}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={e => setEmpForm(f => ({
                        ...f,
                        location_ids: e.target.checked
                          ? [...f.location_ids, l.id]
                          : f.location_ids.filter(id => id !== l.id),
                      }))}
                      className="w-4 h-4 rounded border-slate-300 dark:border-zinc-700 text-indigo-600 dark:text-indigo-400 focus:ring-indigo-500 accent-indigo-600"
                    />
                    <span className={`text-sm font-medium ${checked ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-700 dark:text-zinc-200'}`}>{l.name}</span>
                  </label>
                )
              })}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setEmpForm(f => ({ ...f, active: !f.active }))}
              className={`relative w-10 h-6 rounded-full transition-colors ${empForm.active ? 'bg-indigo-600' : 'bg-slate-200 dark:bg-zinc-800'}`}>
              <span className={`absolute top-1 w-4 h-4 bg-white dark:bg-zinc-900 rounded-full shadow transition-transform ${empForm.active ? 'translate-x-5' : 'translate-x-1'}`} />
            </button>
            <span className="text-sm text-slate-600 dark:text-zinc-300">Active</span>
          </div>
          <button onClick={handleSaveEmployee} disabled={createEmployee.isPending || updateEmployee.isPending}
            className="w-full flex items-center justify-center gap-2 bg-indigo-600 text-white py-3 rounded-xl font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors">
            {(createEmployee.isPending || updateEmployee.isPending) && <Spinner size={18} className="border-white border-t-white/30" />}
            {editingEmp ? 'Save Changes' : 'Add Employee'}
          </button>
        </div>
      </Modal>
    </div>
  )
}
