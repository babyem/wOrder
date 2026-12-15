import { CheckCircle2, Clock, Hand, XCircle, FlaskConical, MessageSquare } from 'lucide-react'
import { replacesDone, type CardAutoSend } from '../../../lib/autoSendCard'

const list = (xs: string[]) => xs.join(', ')

/** En grupp per klockslag: leverantörer kan ha egna utskickstider. */
function byTime<T extends { time: string }>(rows: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>()
  for (const r of rows) groups.set(r.time, [...(groups.get(r.time) ?? []), r])
  return [...groups].sort(([a], [b]) => a.localeCompare(b))
}

/** Små rader längst ner på kortet: vad som händer vid utskickstiden, eller vad som hände. */
export default function AutoSendLine({ info }: { info: CardAutoSend }) {
  const lines: { key: string; icon: React.ReactNode; text: string; tone: string }[] = []
  const muted = 'text-slate-500 dark:text-zinc-400'
  const plan = 'text-indigo-600 dark:text-indigo-400'

  type Result = CardAutoSend['results'][number]
  const by = (s: Result['status']) => info.results.filter(r => r.status === s)
  const what = (r: Result) => (r.channel === 'sms' ? 'SMS:et' : 'mailet')
  for (const [time, rs] of byTime(by('sent'))) {
    lines.push({ key: `sent-${time}`, icon: <CheckCircle2 size={11} />, text: `Skickad automatiskt ${time}: ${list(rs.map(r => (r.channel === 'sms' ? `${r.vendor} (SMS)` : r.vendor)))}`, tone: 'text-emerald-700 dark:text-emerald-400' })
  }
  const queued = by('queued')
  if (queued.length) lines.push({ key: 'queued', icon: <MessageSquare size={11} />, text: `Väntar på Macen: ${list(queued.map(r => r.vendor))}`, tone: plan })
  for (const [time, rs] of byTime(by('dry'))) {
    lines.push({ key: `dry-${time}`, icon: <FlaskConical size={11} />, text: `Torrkörning ${time}: ${list(rs.map(r => r.vendor))} skulle ha skickats`, tone: muted })
  }
  for (const f of [...by('failed'), ...by('sending')]) {
    lines.push({
      key: `f-${f.vendor}`,
      icon: <XCircle size={11} />,
      text: f.status === 'sending'
        ? `${f.vendor}: oklart om ${what(f)} gick iväg ${f.time}. Kolla med leverantören innan du skickar igen.`
        : `${f.vendor}: ${what(f)} gick inte iväg ${f.time}${f.error ? ` (${f.error})` : ''}. Skicka för hand.`,
      tone: 'text-red-600 dark:text-red-400',
    })
  }

  // Raden behövs inte när knappen redan säger "Skickas 20:30", utom när klockslagen är flera
  const groups = byTime(info.planned)
  if (groups.length && (!replacesDone(info) || groups.length > 1)) {
    for (const [time, ps] of groups) {
      if (info.dryRun) {
        lines.push({ key: `plan-${time}`, icon: <FlaskConical size={11} />, text: `Torrkörning ${time}: ${list(ps.map(p => p.vendor))} skulle skickas`, tone: muted })
        continue
      }
      const mail = ps.filter(p => p.channel === 'email').map(p => p.vendor)
      const sms = ps.filter(p => p.channel === 'sms').map(p => p.vendor)
      if (mail.length) lines.push({ key: `plan-${time}`, icon: <Clock size={11} />, text: `Mailas ${time}: ${list(mail)}`, tone: plan })
      if (sms.length) lines.push({ key: `plan-sms-${time}`, icon: <MessageSquare size={11} />, text: `SMS från Macen ${time}: ${list(sms)}`, tone: plan })
    }
  }
  for (const l of info.late) {
    lines.push({
      key: `late-${l.vendor}`,
      icon: l.next ? <Clock size={11} /> : <Hand size={11} />,
      text: l.next
        ? `${l.vendor}: kom efter utskicket ${l.time}. Skickas i morgon ${l.next} om du inte skickar nu.`
        : `${l.vendor}: utskickstiden ${l.time} har passerat i dag. Skicka för hand.`,
      tone: 'text-amber-700 dark:text-amber-400',
    })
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
