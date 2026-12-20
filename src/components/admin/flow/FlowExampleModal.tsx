import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import Modal from '../../ui/Modal'
import { flowExample, type FlowCase, type FlowExampleInput, type FlowExampleStep } from '../../../lib/flowExample'

// "Visa exempel" under Settings → Beställningsflöde → Butiker: hur en dag går för butiken och en
// leverantör, som ett flöde från vänster till höger (uppifrån och ner på mobilen). Under varje
// steg står vad som avgör. Allt räknas ur butikens inställningar (flowExample.ts).

interface Props {
  open: boolean
  onClose: () => void
  locationName: string
  /** Butikens leverantörer, i samma ordning som på sidan */
  vendors: string[]
  inputFor: (vendor: string) => FlowExampleInput
}

const chipCls = (on: boolean) =>
  `min-h-[40px] px-3.5 rounded-xl border text-sm font-semibold transition-colors ${on
    ? 'bg-indigo-600 border-indigo-600 text-white'
    : 'bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-600 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800'}`
const labelCls = 'text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1.5'

export default function FlowExampleModal({ open, onClose, locationName, vendors, inputFor }: Props) {
  const [vendor, setVendor] = useState<string | null>(null)
  const [caseKey, setCaseKey] = useState<FlowCase['key']>('usual')
  const current = vendor && vendors.includes(vendor) ? vendor : vendors[0] ?? null
  const cases = open && current ? flowExample(inputFor(current)) : []
  const shown = cases.find(c => c.key === caseKey) ?? cases[0]

  return (
    <Modal open={open} onClose={onClose} title={`Så funkar det · ${locationName}`} maxWidth="max-w-5xl">
      {!current || !shown ? (
        <p className="text-sm text-slate-600 dark:text-zinc-300">Butiken har inga leverantörer än.</p>
      ) : (
        <div className="space-y-5">
          <div>
            <p className={labelCls}>Leverantör</p>
            <div role="radiogroup" aria-label="Leverantör" className="flex flex-wrap gap-2">
              {vendors.map(v => (
                <button key={v} role="radio" aria-checked={v === current} onClick={() => setVendor(v)} className={chipCls(v === current)}>{v}</button>
              ))}
            </div>
          </div>

          <div>
            <p className={labelCls}>Vad händer?</p>
            <div role="radiogroup" aria-label="Vad händer?" className="flex flex-wrap gap-2">
              {cases.map(c => (
                <button key={c.key} role="radio" aria-checked={c.key === shown.key} onClick={() => setCaseKey(c.key)} className={chipCls(c.key === shown.key)}>{c.name}</button>
              ))}
            </div>
          </div>

          <p className="rounded-xl bg-slate-100 dark:bg-zinc-800 px-4 py-3 text-sm text-slate-800 dark:text-zinc-100">{shown.summary}</p>

          <ol className={`grid gap-3 lg:gap-0 ${shown.steps.length > 4 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
            {shown.steps.map((s, i) => <Step key={s.key} step={s} last={i === shown.steps.length - 1} />)}
          </ol>

          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-zinc-300">
            <Legend className="border-2 border-indigo-500 bg-white dark:bg-zinc-900">Händer</Legend>
            <Legend className="border-2 border-dashed border-slate-400 dark:border-zinc-500">Hoppas över</Legend>
            <Legend className="border border-amber-400 bg-amber-100 dark:bg-amber-950">Det som avgör i det här fallet</Legend>
            <Legend className="border border-slate-300 dark:border-zinc-600">Andra utfall</Legend>
          </div>
        </div>
      )}
    </Modal>
  )
}

function Legend({ className, children }: { className: string; children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={`w-4 h-3 rounded ${className}`} />
      {children}
    </span>
  )
}

function Step({ step, last }: { step: FlowExampleStep; last: boolean }) {
  return (
    <li className="relative lg:px-2.5 first:lg:pl-0 last:lg:pr-0">
      <div className="flex items-baseline gap-2 mb-1.5 min-h-[1.75rem]">
        <span className="text-base font-semibold tabular-nums whitespace-nowrap text-slate-900 dark:text-zinc-100">{step.time}</span>
        {step.tag && (
          <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-xs font-semibold text-amber-800 dark:text-amber-300">{step.tag}</span>
        )}
      </div>
      <div className={`rounded-xl px-3 py-2.5 ${step.skipped
        ? 'border-2 border-dashed border-slate-400 dark:border-zinc-500'
        : 'border-2 border-indigo-500 bg-white dark:bg-zinc-900'}`}>
        <p className={`text-sm font-semibold ${step.skipped ? 'text-slate-600 dark:text-zinc-300' : 'text-indigo-700 dark:text-indigo-300'}`}>
          {step.title}{step.skipped && <span className="font-normal"> · hoppas över</span>}
        </p>
        <p className="mt-1 text-sm text-slate-700 dark:text-zinc-200 break-words">{step.text}</p>
      </div>
      {!last && (
        <ArrowRight aria-hidden size={18}
          className="hidden lg:block absolute -right-[9px] top-[3.1rem] z-10 rounded-full bg-white dark:bg-zinc-900 text-slate-500 dark:text-zinc-400" />
      )}
      <ul className="mt-2 ml-3 pl-3 border-l-2 border-slate-200 dark:border-zinc-700 space-y-1.5">
        {step.branches.map(b => (
          <li key={b.label} className={`rounded-lg px-2.5 py-1.5 text-xs ${b.hit
            ? 'border border-amber-400 dark:border-amber-700 bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-200'
            : 'border border-slate-300 dark:border-zinc-600 text-slate-600 dark:text-zinc-300'}`}>
            <span className="font-semibold">{b.label}:</span> {b.text}
          </li>
        ))}
      </ul>
    </li>
  )
}
