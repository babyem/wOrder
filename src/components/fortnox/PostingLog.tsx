import { useState } from 'react'
import { AlertCircle, AlertTriangle, Ban, CheckCircle2, ListFilter, MinusCircle, ReceiptText } from 'lucide-react'
import { findMissingDays, lastDueDate } from '../../lib/postings'
import type { FortnoxPosting } from '../../hooks/useFortnox'

const PAGE = 25
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`
const COLUMNS = 'grid grid-cols-[1.25rem_3.5rem_minmax(0,1fr)_2.75rem_3.5rem] sm:grid-cols-[1.5rem_7rem_minmax(0,1fr)_6rem_7rem] items-center gap-x-1.5 sm:gap-x-2'
const FIELD = 'w-full min-w-0 h-8 px-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900'
const TITLE = 'block mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-zinc-500 truncate'

interface Props {
  postings: FortnoxPosting[]
  nameByShop: Map<string, string>
  /** Shops that are mapped and active — the ones checked for missing days. */
  activeShopIds: string[]
}

export default function PostingLog({ postings, nameByShop, activeShopIds }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set()) // shop names; empty = all
  const [month, setMonth] = useState('')
  const [shopText, setShopText] = useState('')
  const [zText, setZText] = useState('')
  const [voucherText, setVoucherText] = useState('')
  const [problemsOnly, setProblemsOnly] = useState(false)
  const [visible, setVisible] = useState(PAGE)

  const nameOf = (id: string) => (id.startsWith('sie:') ? 'SIE-import' : nameByShop.get(id) ?? id)
  const shopNames = Array.from(new Set(postings.map(p => nameOf(p.qopla_shop_id)))).sort((a, b) => a.localeCompare(b, 'sv'))
  const months = Array.from(new Set(postings.map(p => p.business_date.slice(0, 7)))).sort().reverse()
  const isSelected = (name: string) => selected.size === 0 || selected.has(name)

  const has = (value: string | null | undefined, query: string) =>
    !query.trim() || (value ?? '').toLowerCase().includes(query.trim().toLowerCase())

  const filtered = postings
    .filter(p =>
      isSelected(nameOf(p.qopla_shop_id)) &&
      (!month || p.business_date.startsWith(month)) &&
      (!problemsOnly || p.status === 'error' || p.status === 'deleted') &&
      has(nameOf(p.qopla_shop_id), shopText) &&
      has(p.reference_report_id, zText) &&
      has(p.voucher_number, voucherText))
    .sort((a, b) => b.business_date.localeCompare(a.business_date) || nameOf(a.qopla_shop_id).localeCompare(nameOf(b.qopla_shop_id), 'sv'))

  const missing = [...findMissingDays(postings, activeShopIds, lastDueDate())]
    .filter(([id]) => isSelected(nameOf(id)))
    .sort(([a], [b]) => nameOf(a).localeCompare(nameOf(b), 'sv'))
  const missingCount = missing.reduce((n, [, days]) => n + days.length, 0)

  const reset = () => setVisible(PAGE)
  const toggleShop = (name: string) => {
    const next = new Set(selected)
    if (next.has(name)) next.delete(name); else next.add(name)
    setSelected(next.size === shopNames.length ? new Set() : next)
    reset()
  }

  return (
    <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm">
      <div className="flex items-center gap-2 px-4 sm:px-5 py-4 border-b border-slate-100 dark:border-zinc-800">
        <ReceiptText size={16} className="text-slate-400 dark:text-zinc-500" />
        <h2 className="font-semibold text-slate-900 dark:text-zinc-100 text-sm">Senaste körningar</h2>
      </div>

      <div className="p-4 sm:p-5 space-y-3">
        {postings.length === 0 ? (
          <p className="text-sm text-slate-400 dark:text-zinc-500 py-2">Inga körningar ännu.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              <Chip active={selected.size === 0} onClick={() => { setSelected(new Set()); reset() }}>Alla</Chip>
              {shopNames.map(name => (
                <Chip key={name} active={selected.has(name)} onClick={() => toggleShop(name)}>{name}</Chip>
              ))}
            </div>

            {missingCount > 0 && (
              <div role="alert" className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle size={14} className="text-amber-500" />
                  {missingCount === 1 ? '1 dag saknas' : `${missingCount} dagar saknas`}
                </div>
                <ul className="mt-1.5 space-y-0.5 max-h-28 overflow-auto">
                  {missing.map(([id, days]) => (
                    <li key={id}><span className="font-medium">{nameOf(id)}:</span> <span className="tabular-nums">{days.join(', ')}</span></li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <div className={`${COLUMNS} items-end pb-2 border-b border-slate-100 dark:border-zinc-800`}>
                <button
                  type="button"
                  onClick={() => { setProblemsOnly(v => !v); reset() }}
                  aria-pressed={problemsOnly}
                  aria-label="Visa bara fel"
                  title="Visa bara fel"
                  className={`h-8 flex items-center justify-center rounded-lg ${problemsOnly ? 'bg-red-50 dark:bg-red-950 text-red-500' : 'text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800'}`}
                >
                  <ListFilter size={14} />
                </button>
                <label className="min-w-0">
                  <span className={TITLE}>Datum</span>
                  <select value={month} onChange={e => { setMonth(e.target.value); reset() }} className={FIELD}>
                    <option value="">Alla</option>
                    {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
                  </select>
                </label>
                <label className="min-w-0">
                  <span className={TITLE}>Butik</span>
                  <input value={shopText} onChange={e => { setShopText(e.target.value); reset() }} placeholder="Sök" className={FIELD} />
                </label>
                <label className="min-w-0">
                  <span className={`${TITLE} text-right`} title="Dagsavslut">
                    <span className="sm:hidden">Z-nr</span><span className="hidden sm:inline">Dagsavslut</span>
                  </span>
                  <input value={zText} onChange={e => { setZText(e.target.value); reset() }} inputMode="numeric" placeholder="Sök" className={`${FIELD} text-right`} />
                </label>
                <label className="min-w-0">
                  <span className={`${TITLE} text-right`}>Verifikat</span>
                  <input value={voucherText} onChange={e => { setVoucherText(e.target.value); reset() }} placeholder="Sök" className={`${FIELD} text-right`} />
                </label>
              </div>

              {filtered.length === 0 ? (
                <p className="text-sm text-slate-400 dark:text-zinc-500 py-3">Inga körningar matchar filtret.</p>
              ) : (
                <div className="divide-y divide-slate-50 dark:divide-zinc-800">
                  {filtered.slice(0, visible).map(p => {
                    const note = p.status === 'ok' && p.message !== 'Fanns redan i Fortnox' ? null : p.message
                    return (
                      <div key={p.id} className={`${COLUMNS} py-2 text-xs sm:text-sm`} title={note ?? undefined}>
                        <span className="flex justify-center"><StatusBadge status={p.status} /></span>
                        <span className="tabular-nums text-slate-500 dark:text-zinc-400 whitespace-nowrap">
                          <span className="hidden sm:inline">{p.business_date.slice(0, 5)}</span>{p.business_date.slice(5)}
                        </span>
                        <span className="truncate font-medium text-slate-700 dark:text-zinc-200">
                          {nameOf(p.qopla_shop_id)}
                          {note && <span className={`hidden sm:inline ml-2 font-normal ${p.status === 'ok' ? 'text-slate-400 dark:text-zinc-500' : 'text-red-500 dark:text-red-400'}`}>{note}</span>}
                        </span>
                        <span className="truncate text-right font-mono text-xs text-slate-500 dark:text-zinc-400">{p.reference_report_id ?? '–'}</span>
                        <span className={`truncate text-right font-mono text-xs ${p.status === 'deleted' ? 'text-red-400 line-through' : 'text-slate-700 dark:text-zinc-200'}`}>
                          {p.voucher_number ?? '–'}
                        </span>
                        {note && (
                          <span className={`sm:hidden col-start-3 col-span-3 ${p.status === 'ok' ? 'text-slate-400 dark:text-zinc-500' : 'text-red-500 dark:text-red-400'}`}>
                            {note}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-1 text-xs text-slate-400 dark:text-zinc-500">
              <span>Visar {Math.min(visible, filtered.length)} av {filtered.length}</span>
              {filtered.length > visible && (
                <button
                  type="button"
                  onClick={() => setVisible(v => v + PAGE)}
                  className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 font-medium hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                >
                  Visa fler
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
        active
          ? 'bg-indigo-600 border-indigo-600 text-white'
          : 'bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800'
      }`}
    >
      {children}
    </button>
  )
}

export function StatusBadge({ status }: { status: string }) {
  if (status === 'ok')
    return <span className="shrink-0 inline-flex text-emerald-600 dark:text-emerald-400" title="Bokförd"><CheckCircle2 size={15} /></span>
  if (status === 'error')
    return <span className="shrink-0 inline-flex text-red-500 dark:text-red-400" title="Fel"><AlertCircle size={15} /></span>
  if (status === 'deleted')
    return <span className="shrink-0 inline-flex text-red-500 dark:text-red-400" title="Borttagen i Fortnox"><Ban size={15} /></span>
  return <span className="shrink-0 inline-flex text-slate-300 dark:text-zinc-600" title="Hoppad"><MinusCircle size={15} /></span>
}
