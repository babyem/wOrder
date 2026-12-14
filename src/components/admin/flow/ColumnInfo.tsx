import type { ColumnState, OrdererPick, VendorState } from '../../../lib/orderFlow'

/** "10:00" → "10", "11:30" → "11:30" — samma korta tider som i Schema. */
const shortTime = (t: string) => {
  const [h, m] = t.split(':')
  return m === '00' ? String(Number(h)) : `${Number(h)}:${m}`
}

const firstName = (name: string) => name.split(' ')[0]

const PILL: Record<VendorState, { icon: string; tone: string; title: string }> = {
  ordered: { icon: '✓', tone: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300', title: 'beställd' },
  waiting: { icon: '○', tone: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300', title: 'väntar' },
  no_order: { icon: '–', tone: 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300', title: 'ingen beställning' },
}

/** "2/3" i kolumnrubriken: leverantörer som är beställda eller kvitterade av de som väntas i dag. */
export function HandledCount({ column }: { column: ColumnState }) {
  if (column.total === 0) return null
  const done = column.handled === column.total
  return (
    <span
      title={`${column.handled} av ${column.total} leverantörer klara i dag`}
      className={`text-xs font-bold tabular-nums ${done ? 'text-emerald-600 dark:text-emerald-400' : 'text-orange-700 dark:text-orange-300'}`}
    >
      {column.handled}/{column.total}
    </span>
  )
}

// Under kolumnens namn: vem som beställer i dag och en etikett per leverantör.
export default function ColumnInfo({ column, orderer }: { column: ColumnState; orderer: OrdererPick }) {
  const showOrderer = orderer.name || orderer.regular
  if (!showOrderer && column.vendors.length === 0) return null
  return (
    <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-2 flex flex-col gap-1.5 text-xs text-slate-600 dark:text-zinc-300">
      {orderer.name ? (
        <span className="truncate">
          Beställer i dag: <b className="text-slate-800 dark:text-zinc-100">{firstName(orderer.name)}</b>
          {orderer.start && orderer.end && <span className="tabular-nums"> {shortTime(orderer.start)}–{shortTime(orderer.end)}</span>}
          {orderer.reserve && <span className="text-orange-700 dark:text-orange-300"> (reserv)</span>}
        </span>
      ) : orderer.regular ? (
        <span className="truncate text-slate-400 dark:text-zinc-500">Ingen på schemat i dag</span>
      ) : null}
      {orderer.regularOff && orderer.regular && orderer.name && (
        <span className="truncate text-slate-500 dark:text-zinc-400">{firstName(orderer.regular)} ledig i dag</span>
      )}
      {column.vendors.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {column.vendors.map(v => (
            <span key={v.vendor} title={`${v.vendor}: ${PILL[v.state].title}`}
              className={`max-w-full truncate rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${PILL[v.state].tone}`}>
              {PILL[v.state].icon} {v.vendor}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
