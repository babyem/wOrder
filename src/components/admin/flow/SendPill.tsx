import { CheckCircle, ChevronDown, Clock, FlaskConical, Hand, XCircle } from 'lucide-react'
import type { VendorSendStatus } from '../../../lib/autoSendCard'

const TONE: Record<VendorSendStatus['tone'], { icon: typeof Clock; cls: string }> = {
  plan: { icon: Clock, cls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300' },
  ok: { icon: CheckCircle, cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300' },
  hand: { icon: Hand, cls: 'bg-amber-200/70 text-amber-900 dark:bg-amber-950 dark:text-amber-300' },
  bad: { icon: XCircle, cls: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300' },
  muted: { icon: FlaskConical, cls: 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300' },
}

interface Props {
  tone: VendorSendStatus['tone']
  text: string
  /** Med onToggle är etiketten en knapp som öppnar leverantörens rader eller knappar */
  onToggle?: () => void
  open?: boolean
  label?: string
}

/** Etiketten till höger om leverantörens namn på kortet: "SMS 13:30", "skickad 12:35", "för hand". */
export default function SendPill({ tone, text, onToggle, open, label }: Props) {
  const { icon: Icon, cls } = TONE[tone]
  const base = `shrink-0 inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap tabular-nums ${cls}`
  const content = <><Icon size={11} className="shrink-0" aria-hidden />{text}</>
  if (!onToggle) return <span className={base}>{content}</span>
  return (
    <button
      onClick={e => { e.stopPropagation(); onToggle() }}
      aria-expanded={open}
      aria-label={label}
      className={`${base} relative after:absolute after:-inset-x-2 after:-inset-y-2.5 hover:brightness-95 dark:hover:brightness-125 transition-[filter]`}
    >
      {content}
      <ChevronDown size={11} className={`shrink-0 opacity-60 transition-transform duration-300 ease-smooth ${open ? 'rotate-180' : ''}`} aria-hidden />
    </button>
  )
}
