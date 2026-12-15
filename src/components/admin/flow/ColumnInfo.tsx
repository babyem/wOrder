import type { ColumnState, OrdererPick } from '../../../lib/orderFlow'

/** "10:00" → "10", "11:30" → "11:30" — samma korta tider som i Schema. */
const shortTime = (t: string) => {
  const [h, m] = t.split(':')
  return m === '00' ? String(Number(h)) : `${Number(h)}:${m}`
}

const firstName = (name: string) => name.split(' ')[0]

const names = (column: ColumnState, pick: (v: ColumnState['vendors'][number]) => boolean) =>
  column.vendors.filter(pick).map(v => v.vendor).join(', ')

/** "2/3" i kolumnrubriken: leverantörer som är beställda eller kvitterade av de som väntas i dag. */
export function HandledCount({ column }: { column: ColumnState }) {
  if (column.total === 0) return null
  const done = column.handled === column.total
  const late = column.waiting.some(w => w.late)
  const title = [
    ['Inne', names(column, v => v.state === 'ordered')],
    ['Ingen beställning', names(column, v => v.state === 'no_order')],
    ['Saknas', names(column, v => v.late)],
    ['Väntas', names(column, v => v.state === 'waiting' && !v.late)],
  ].filter(([, xs]) => xs).map(([label, xs]) => `${label}: ${xs}`).join(' · ')
  return (
    <span
      title={title}
      className={`text-xs font-bold tabular-nums ${done ? 'text-emerald-600 dark:text-emerald-400' : late ? 'text-orange-700 dark:text-orange-300' : 'text-slate-500 dark:text-zinc-400'}`}
    >
      {column.handled}/{column.total}
    </span>
  )
}

// Under kolumnens namn: en rad om vem som beställer i dag. Leverantörernas läge står på korten
// och i raden "Väntas".
export default function ColumnInfo({ orderer }: { orderer: OrdererPick }) {
  if (!orderer.name && !orderer.regular) return null
  return (
    <p className="px-1 text-xs leading-snug text-slate-500 dark:text-zinc-400">
      {orderer.name ? (
        <>
          <b className="font-semibold text-slate-700 dark:text-zinc-200">{firstName(orderer.name)}</b> beställer
          {orderer.start && orderer.end && <span className="tabular-nums"> · {shortTime(orderer.start)}–{shortTime(orderer.end)}</span>}
          {orderer.regularOff && orderer.regular ? ` · ${firstName(orderer.regular)} ledig` : orderer.reserve ? ' · reserv' : ''}
        </>
      ) : 'Ingen på schemat i dag'}
    </p>
  )
}
