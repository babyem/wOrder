import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle } from 'lucide-react'
import toast from 'react-hot-toast'
import Modal from '../../ui/Modal'
import { confirmDialog } from '../../../store/confirmStore'
import { useKeepDuplicates, useResolveDuplicate } from '../../../hooks/useOrderFlow'
import {
  effectiveVendor, planDuplicateMerge, planDuplicateRemove, stockholmClock,
  type DuplicateGroup,
} from '../../../lib/orderFlow'
import type { OrderWithDetails } from '../../../types'

interface Props {
  group: DuplicateGroup
  /** Alla ordrar på tavlan (för att slå upp gruppens ordrar) */
  orders: OrderWithDetails[]
  /** Korten för gruppens ordrar */
  children: ReactNode
}

const firstName = (name: string | undefined | null) => (name ?? 'Okänd').split(' ')[0]

// Gul ruta runt ordrar som ser ut som samma beställning till samma leverantör två gånger.
export default function DuplicateBox({ group, orders, children }: Props) {
  const resolve = useResolveDuplicate()
  const keep = useKeepDuplicates()
  const [comparing, setComparing] = useState(false)
  const byId = new Map(orders.map(o => [o.id, o]))
  const groupOrders = group.orderIds.map(id => byId.get(id)).filter((o): o is OrderWithDetails => !!o)
  const laterTimes = groupOrders.slice(1).map(o => stockholmClock(o.created_at)).join(' och ')
  const keptTime = groupOrders[0] ? stockholmClock(groupOrders[0].created_at) : ''
  const people = new Set(groupOrders.map(o => o.employee_id)).size
  const busy = resolve.isPending || keep.isPending

  const explain = group.identical
    ? `Samma leverantör, ${group.shared} av ${group.rows[group.orderIds[0]]} rader lika.`
    : `${people > 1 ? `${people} personer` : `${groupOrders.length} ordrar`}, ${group.shared} ${group.shared === 1 ? 'rad' : 'rader'} lika. Kan slås ihop till en order.`

  const run = async (plan: ReturnType<typeof planDuplicateRemove>, done: string) => {
    try {
      await resolve.mutateAsync(plan)
      toast.success(done)
      setComparing(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kunde inte ändra ordrarna')
    }
  }

  const remove = async () => {
    let plan
    try { plan = planDuplicateRemove(group, orders) } catch (err) { toast.error(err instanceof Error ? err.message : String(err)); return }
    const ok = await confirmDialog({
      title: `Ta bort ${laterTimes}?`,
      message: plan.softDeleteOrderIds.length === groupOrders.length - 1
        ? `Ordern flyttas till papperskorgen och kan återställas. ${keptTime} behålls.`
        : `${group.vendor}-raderna tas bort ur ${laterTimes}. Rader till andra leverantörer ligger kvar. ${keptTime} behålls.`,
      details: plan.onlyInLater > 0
        ? [{ label: 'Finns bara i den som tas bort', value: `${plan.onlyInLater} ${plan.onlyInLater === 1 ? 'produkt' : 'produkter'}`, tone: 'amber' }]
        : undefined,
      confirmLabel: 'Ta bort',
      danger: true,
    })
    if (ok) await run(plan, `${laterTimes} borttagen`)
  }

  const keepBoth = () => keep.mutate(group, {
    onSuccess: () => toast.success('Båda behålls'),
    onError: err => toast.error(err instanceof Error ? err.message : 'Kunde inte spara'),
  })

  const primary = 'flex-1 h-8 [@media(hover:none)]:h-10 px-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors whitespace-nowrap'
  const secondary = 'flex-1 h-8 [@media(hover:none)]:h-10 px-2 rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 text-xs font-semibold hover:bg-amber-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors whitespace-nowrap'

  return (
    <div className="rounded-2xl border-[1.5px] border-amber-400 dark:border-amber-700 bg-amber-100/80 dark:bg-amber-950/30 p-2 flex flex-col gap-2">
      <div className="px-0.5 flex flex-col gap-0.5">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-yellow-800 dark:text-amber-300">
          <AlertTriangle size={14} className="shrink-0" /> Möjlig dubblett · {group.vendor}
        </p>
        <p className="text-xs text-yellow-900/80 dark:text-amber-200/80">{explain}</p>
      </div>
      {children}
      <div className="flex flex-wrap gap-1.5">
        <button onClick={remove} disabled={busy} className={group.identical ? primary : secondary}>Ta bort {laterTimes}</button>
        <button onClick={() => setComparing(true)} disabled={busy} className={group.identical ? secondary : primary}>Slå ihop</button>
        <button onClick={keepBoth} disabled={busy} className={secondary}>Behåll båda</button>
      </div>

      <MergeModal
        open={comparing}
        onClose={() => setComparing(false)}
        group={group}
        orders={groupOrders}
        busy={resolve.isPending}
        onMerge={() => {
          try { void run(planDuplicateMerge(group, orders), `Ihopslagen till ${keptTime}`) } catch (err) { toast.error(err instanceof Error ? err.message : String(err)) }
        }}
      />
    </div>
  )
}

interface Row { name: string; unit: string; qty: (number | null)[] }

function MergeModal({ open, onClose, group, orders, busy, onMerge }: {
  open: boolean
  onClose: () => void
  group: DuplicateGroup
  orders: OrderWithDetails[]
  busy: boolean
  onMerge: () => void
}) {
  // En rad per produkt till leverantören, en kolumn per order och en för resultatet
  const rows = new Map<string, Row>()
  orders.forEach((o, col) => {
    for (const item of o.items) {
      if (item.notify_excluded || effectiveVendor(item) !== group.vendor) continue
      const row = rows.get(item.product_id) ?? {
        name: item.product?.name ?? '?',
        unit: item.unit_override || item.product?.unit || '',
        qty: orders.map(() => null),
      }
      row.qty[col] = (row.qty[col] ?? 0) + item.quantity
      rows.set(item.product_id, row)
    }
  })
  const list = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'sv'))
  const kept = orders[0] ? stockholmClock(orders[0].created_at) : ''

  // Portal: rutan ligger i den CSS-zoomade tavlan
  return createPortal(
    <Modal open={open} onClose={onClose} title={`Slå ihop · ${group.vendor}`} maxWidth="max-w-lg">
      <div className="space-y-3">
        <p className="text-sm text-slate-500 dark:text-zinc-400">
          Allt samlas i {kept}. En produkt som finns i flera ordrar får det största antalet, inte summan.
        </p>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-zinc-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-zinc-800/60 text-[11px] font-bold tracking-wide text-slate-500 dark:text-zinc-400">
              <tr>
                <th scope="col" className="px-3 py-2 text-left">ARTIKEL</th>
                {orders.map(o => (
                  <th key={o.id} scope="col" className="px-3 py-2 text-right whitespace-nowrap">{stockholmClock(o.created_at)} {firstName(o.employee?.name)}</th>
                ))}
                <th scope="col" className="px-3 py-2 text-right">EFTER</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
              {list.map(r => {
                const values = r.qty.filter((q): q is number => q !== null)
                const after = Math.max(...values)
                const differs = new Set(values).size > 1 || values.length < orders.length
                return (
                  <tr key={r.name + r.unit}>
                    <th scope="row" className="px-3 py-2 text-left font-medium text-slate-700 dark:text-zinc-200">{r.name}</th>
                    {r.qty.map((q, i) => (
                      <td key={i} className="px-3 py-2 text-right tabular-nums text-slate-500 dark:text-zinc-400">{q === null ? '–' : `${q} ${r.unit}`.trim()}</td>
                    ))}
                    <td className={`px-3 py-2 text-right tabular-nums font-semibold ${differs ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-800 dark:text-zinc-100'}`}>{`${after} ${r.unit}`.trim()}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="h-10 px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">Avbryt</button>
          <button onClick={onMerge} disabled={busy}
            className="h-10 px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors">
            Slå ihop till {kept}
          </button>
        </div>
      </div>
    </Modal>,
    document.body,
  )
}
