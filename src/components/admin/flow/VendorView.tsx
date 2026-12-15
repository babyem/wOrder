import { useState } from 'react'
import { Copy } from 'lucide-react'
import toast from 'react-hot-toast'
import Modal from '../../ui/Modal'
import VendorContactButtons from '../VendorContactButtons'
import RemindModal from './RemindModal'
import type { VendorContact } from '../../../lib/vendorContacts'
import type { VendorItem } from '../../../lib/express'
import { sendLocationName } from '../../../lib/vendorMerge'

export type StoreState = 'ordered' | 'waiting' | 'no_order'

export interface StoreRow {
  locationId: string
  name: string
  state: StoreState
  /** Väntas, men den vanliga tiden har passerat */
  late?: boolean
  detail: string
  /** Den som beställer i dag (för "Påminn") */
  orderer: string | null
}

interface Props {
  vendor: string | null
  onClose: () => void
  dayLabel: string
  stores: StoreRow[]
  /** Utskickets block (efter leverantörens sammanslagnings- och delningsregler) */
  locations: { loc: string; items: VendorItem[] }[]
  /** Öppna rader per riktig butik — visar vilka butiker som slagits ihop */
  storeItems: Map<string, VendorItem[]>
  contacts: VendorContact[]
  body: string
  orderIds: string[]
  beforeSend: () => Promise<boolean>
  onSent: () => void | Promise<void>
  sendNote: string
}

const STATE: Record<StoreState, { label: string; tone: string }> = {
  ordered: { label: 'Beställd', tone: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  waiting: { label: 'Väntas', tone: 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300' },
  no_order: { label: 'Ingen beställning', tone: 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300' },
}
const LATE = { label: 'Saknas', tone: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300' }

// Vy per leverantör: status per butik och det som skickas, en del per butik, med utskicket.
// Sammanställningen visar samma block som texten till leverantören (vendorSendLocations):
// leverantörens sammanslagning (Kho: Lets Grab under Woso Triangeln) och delning (Easy Asia).
export default function VendorView({ vendor, onClose, dayLabel, stores, locations, storeItems, contacts, body, orderIds, beforeSend, onSent, sendNote }: Props) {
  const [reminding, setReminding] = useState<StoreRow | null>(null)
  const realStores = [...storeItems.keys()]
  /** Butiker som skickas under ett annat namn (Kho): "inkl. Lets Grab" */
  const mergedInto = (loc: string) => realStores.filter(r => r !== loc && sendLocationName(vendor ?? '', r) === loc)
  const counts = {
    ordered: stores.filter(s => s.state === 'ordered').length,
    waiting: stores.filter(s => s.state === 'waiting').length,
    no_order: stores.filter(s => s.state === 'no_order').length,
  }
  const summary = [
    counts.ordered && `${counts.ordered} ${counts.ordered === 1 ? 'butik har' : 'butiker har'} beställt`,
    counts.waiting && `${counts.waiting} väntas`,
    counts.no_order && `${counts.no_order} ingen beställning`,
  ].filter(Boolean).join(' · ') || 'Inget beställt i dag'

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body)
      toast.success('Kopierat')
    } catch {
      toast.error('Kunde inte kopiera')
    }
  }

  const th = 'px-3 py-2 text-left text-[11px] font-bold tracking-wide text-slate-500 dark:text-zinc-400'
  const cell = 'px-3 py-2 align-middle'

  return (
    <Modal open={vendor !== null} onClose={onClose} title={`${vendor ?? ''} · ${dayLabel}`} maxWidth="max-w-3xl">
      <div className="space-y-4 max-h-[75vh] overflow-y-auto -mx-1 px-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-slate-500 dark:text-zinc-400 flex-1 min-w-[12rem]">{summary}</p>
          <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">{sendNote}</span>
          <button onClick={copy} disabled={!body}
            className="h-10 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 text-sm font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-40 transition-colors inline-flex items-center gap-1.5">
            <Copy size={14} /> Kopiera som text
          </button>
        </div>

        {locations.length > 0 && (
          <section aria-label="Skicka nu" className="rounded-xl border border-indigo-100 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/30 p-3 space-y-2">
            <h3 className="text-sm font-semibold text-slate-800 dark:text-zinc-100">Skicka nu till {vendor}</h3>
            <div className="flex flex-wrap gap-2">
              <VendorContactButtons
                variant="modal"
                vendorName={vendor ?? ''}
                contacts={contacts}
                body={body}
                subject={`Order – ${vendor}`}
                locations={locations.map(l => l.loc)}
                orderIds={orderIds}
                beforeSend={beforeSend}
                onSent={onSent}
                emptyText="Leverantören har ingen e-post eller telefon — lägg till under Settings"
              />
            </div>
          </section>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <section aria-label="Per butik">
            <h3 className="text-sm font-semibold text-slate-800 dark:text-zinc-100 mb-2">Per butik</h3>
            {stores.length === 0 ? (
              <p className="text-sm text-slate-400 dark:text-zinc-500">Ingen butik väntas beställa i dag.</p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-800">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-zinc-800/60">
                    <tr><th scope="col" className={th}>BUTIK</th><th scope="col" className={th}>STATUS</th><th scope="col" className={th}>DETALJ</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                    {stores.map(s => {
                      const look = s.late ? LATE : STATE[s.state]
                      return (
                      <tr key={s.locationId}>
                        <th scope="row" className={`${cell} text-left font-medium text-slate-700 dark:text-zinc-200`}>{s.name}</th>
                        <td className={cell}><span className={`whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${look.tone}`}>{look.label}</span></td>
                        <td className={`${cell} text-xs text-slate-500 dark:text-zinc-400`}>
                          <div className="flex items-center gap-2">
                            <span className="flex-1">{s.detail}</span>
                            {s.state === 'waiting' && (
                              <button onClick={() => setReminding(s)}
                                className="h-8 [@media(hover:none)]:h-10 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors">
                                Påminn
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-label="Sammanställt">
            <h3 className="text-sm font-semibold text-slate-800 dark:text-zinc-100 mb-2">Sammanställt till {vendor}</h3>
            {locations.length === 0 ? (
              <p className="text-sm text-slate-400 dark:text-zinc-500">Inga öppna rader.</p>
            ) : (
              <div className="space-y-3">
                {locations.map(({ loc, items }) => {
                  const merged = mergedInto(loc)
                  return (
                    <div key={loc} className="overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-800">
                      <div className="flex items-baseline gap-2 px-3 py-2 bg-slate-50 dark:bg-zinc-800/60">
                        <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100">{loc}</p>
                        {merged.length > 0 && <p className="text-xs text-slate-500 dark:text-zinc-400">inkl. {merged.join(', ')}</p>}
                        <p className="ml-auto text-xs text-slate-500 dark:text-zinc-400">{items.length} {items.length === 1 ? 'rad' : 'rader'}</p>
                      </div>
                      <table className="w-full text-sm">
                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                          {items.map(i => (
                            <tr key={`${i.product}|${i.unit}`}>
                              <th scope="row" className={`${cell} text-left font-medium text-slate-700 dark:text-zinc-200`}>{i.product}</th>
                              <td className={`${cell} text-right whitespace-nowrap tabular-nums`}>
                                <b className="text-slate-800 dark:text-zinc-100">{i.quantity}</b> <span className="text-slate-500 dark:text-zinc-400">{i.unit}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      <RemindModal
        open={reminding !== null}
        onClose={() => setReminding(null)}
        locationId={reminding?.locationId ?? ''}
        locationName={reminding?.name ?? ''}
        vendor={vendor ?? ''}
        recipient={reminding?.orderer ?? null}
      />
    </Modal>
  )
}
