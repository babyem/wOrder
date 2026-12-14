import { CheckCircle2, Clock, Hand, XCircle, FlaskConical } from 'lucide-react'
import { replacesDone, type CardAutoSend } from '../../../lib/autoSendCard'

const list = (xs: string[]) => xs.join(', ')

/** Små rader längst ner på kortet: vad som händer vid utskickstiden, eller vad som hände. */
export default function AutoSendLine({ info }: { info: CardAutoSend }) {
  const lines: { key: string; icon: React.ReactNode; text: string; tone: string }[] = []
  const muted = 'text-slate-500 dark:text-zinc-400'

  if (!info.ran) {
    if (info.planned.length && !replacesDone(info)) {
      lines.push(info.dryRun
        ? { key: 'plan', icon: <FlaskConical size={11} />, text: `Torrkörning ${info.time}: ${list(info.planned)} skulle mailas`, tone: muted }
        : { key: 'plan', icon: <Clock size={11} />, text: `Mailas ${info.time}: ${list(info.planned)}`, tone: 'text-indigo-600 dark:text-indigo-400' })
    }
  } else {
    const by = (s: CardAutoSend['results'][number]['status']) => info.results.filter(r => r.status === s)
    const sent = by('sent')
    const dry = by('dry')
    const failed = [...by('failed'), ...by('sending')]
    if (sent.length) lines.push({ key: 'sent', icon: <CheckCircle2 size={11} />, text: `Skickad automatiskt ${info.time}: ${list(sent.map(r => r.vendor))}`, tone: 'text-emerald-700 dark:text-emerald-400' })
    if (dry.length) lines.push({ key: 'dry', icon: <FlaskConical size={11} />, text: `Torrkörning ${info.time}: ${list(dry.map(r => r.vendor))} skulle ha mailats`, tone: muted })
    for (const f of failed) {
      lines.push({
        key: `f-${f.vendor}`,
        icon: <XCircle size={11} />,
        text: f.status === 'sending'
          ? `${f.vendor}: oklart om mailet gick iväg ${info.time}. Kolla med leverantören innan du skickar igen.`
          : `${f.vendor}: kunde inte mailas ${info.time}${f.error ? ` (${f.error})` : ''}. Skicka för hand.`,
        tone: 'text-red-600 dark:text-red-400',
      })
    }
  }
  if (info.held.length) {
    lines.push({ key: 'held', icon: <Hand size={11} />, text: `För hand: ${info.held.map(h => `${h.vendor} (${h.reason})`).join(', ')}`, tone: muted })
  }
  if (!lines.length) return null

  return (
    <div className="space-y-0.5">
      {lines.map(l => (
        <p key={l.key} className={`flex items-start gap-1.5 text-[11px] leading-snug ${l.tone}`}>
          <span className="mt-[2px] shrink-0">{l.icon}</span>
          <span className="min-w-0">{l.text}</span>
        </p>
      ))}
    </div>
  )
}
