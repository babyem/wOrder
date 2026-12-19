import { useState } from 'react'
import { useNow } from '../../../hooks/useNow'
import { Check, ArrowRight, Clock } from 'lucide-react'
import toast from 'react-hot-toast'
import { confirmDialog } from '../../../store/confirmStore'
import { useUpdateFlowSettings } from '../../../hooks/useOrderFlow'
import { flowSteps, formatCountdown, type FlowSettings, type FlowStep, type StepKey } from '../../../lib/orderFlow'
import TimesModal from './TimesModal'

const STEP_LABEL: Record<StepKey, string> = { remind: 'Påminnelse', check: 'Kontroll', send: 'Utskick' }

function stepText(step: FlowStep, settings: FlowSettings): string {
  if (step.key === 'send') {
    const label = !settings.autoSend ? 'Utskick för hand' : settings.dryRun ? 'Skickas automatiskt · torrkörning' : 'Skickas automatiskt'
    return `${step.time} ${label}`
  }
  return `${step.time} ${STEP_LABEL[step.key]}${step.enabled ? '' : ' · av'}`
}

function StepPill({ step, settings }: { step: FlowStep; settings: FlowSettings }) {
  const tone = step.state === 'done'
    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
    : step.state === 'next' && step.enabled
      ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
      : step.state === 'next'
        ? 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-200'
        : 'bg-slate-50 text-slate-400 dark:bg-zinc-800/60 dark:text-zinc-500'
  return (
    <span className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${tone}`}>
      {step.state === 'done' && <Check size={12} aria-label="Klart" />}
      {stepText(step, settings)}
      {step.state === 'next' && step.minutesLeft !== null && (
        <span className="font-medium opacity-80">· om {formatCountdown(step.minutesLeft)}</span>
      )}
    </span>
  )
}

export interface OwnSend { time: string; vendors: string[]; state: 'later' | 'passed' | 'ran' }

interface Props {
  settings: FlowSettings
  /** Sena beställningar, och de som väntas senare i dag */
  missing: number
  waiting: number
  duplicates: number
  /** Steg som redan körts i dag (påminnelser/utskick loggas från fas 3) */
  doneSteps?: ReadonlySet<string>
  /** Leverantörer med egen utskickstid i dag, en grupp per klockslag */
  ownSends?: OwnSend[]
}

// Raden "Dagens flöde" överst på /admin/orders: tiderna för påminnelse, kontroll och
// utskick, räknaren för det som behöver göras, "Ändra tider" och reglaget för automatiskt utskick.
export default function DailyFlowBar({ settings, missing, waiting, duplicates, doneSteps, ownSends = [] }: Props) {
  const now = useNow()
  const steps = flowSteps(settings, now, doneSteps)
  const update = useUpdateFlowSettings()
  const [editing, setEditing] = useState(false)

  const toggleAutoSend = async () => {
    const turningOn = !settings.autoSend
    if (turningOn && !settings.dryRun) {
      const ok = await confirmDialog({
        title: 'Slå på automatiskt utskick?',
        message: 'Öppna ordrar utan flagga skickas till leverantörerna vid utskickstiden, eller leverantörens egen tid. Ordrar som kommer senare samma dag följer leverantörens inställning för sena ordrar: samlat vid sista tiden, för sig efter några minuter, eller med nästa dags utskick.',
        confirmLabel: 'Slå på',
      })
      if (!ok) return
    }
    update.mutate({ autoSend: turningOn }, {
      onSuccess: () => toast.success(turningOn
        ? settings.dryRun ? 'Automatiskt utskick på i torrkörning: inget skickas' : 'Automatiskt utskick på'
        : 'Automatiskt utskick av'),
      onError: err => toast.error(err instanceof Error ? err.message : 'Kunde inte spara'),
    })
  }

  const counter = [
    missing > 0 && `${missing} saknas`,
    duplicates > 0 && `${duplicates} ${duplicates === 1 ? 'dubblett' : 'dubbletter'}`,
    waiting > 0 && `${waiting} väntas`,
  ].filter(Boolean).join(' · ')

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2.5 flex flex-wrap items-center gap-2">
      <span className="text-sm font-semibold text-slate-800 dark:text-zinc-100 mr-1">Dagens flöde</span>
      {steps.map((step, i) => (
        <span key={step.key} className="inline-flex items-center gap-2">
          {i > 0 && <ArrowRight size={12} className="text-slate-300 dark:text-zinc-600" aria-hidden />}
          <StepPill step={step} settings={settings} />
        </span>
      ))}
      {settings.autoSend && ownSends.map(o => (
        <span
          key={`${o.time}-${o.state}`}
          title={o.state === 'ran' ? 'Egen utskickstid: skickat i dag' : o.state === 'passed' ? 'Egen utskickstid: har passerat i dag, gäller från i morgon' : 'Egen utskickstid i dag'}
          className={`inline-flex items-center gap-1 max-w-full rounded-lg px-2.5 py-1 text-xs font-semibold ${o.state === 'ran'
            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
            : o.state === 'passed'
              ? 'bg-slate-50 text-slate-400 dark:bg-zinc-800/60 dark:text-zinc-500'
              : 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-200'}`}
        >
          {o.state === 'ran' ? <Check size={12} aria-label="Klart" /> : <Clock size={12} aria-hidden />}
          <span className="truncate">{o.time} {o.vendors.join(', ')}</span>
        </span>
      ))}
      <div className="flex-1" />
      <span className={`text-xs font-semibold whitespace-nowrap ${missing + duplicates > 0 ? 'text-orange-700 dark:text-orange-300' : waiting > 0 ? 'text-slate-600 dark:text-zinc-300' : 'text-emerald-700 dark:text-emerald-400'}`}>
        {counter || 'Inget saknas'}
      </span>
      <button
        onClick={() => setEditing(true)}
        className="h-8 [@media(hover:none)]:h-10 px-3 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors"
      >
        Ändra tider
      </button>
      <button
        role="switch"
        aria-checked={settings.autoSend}
        aria-label={`Automatiskt utskick: ${settings.autoSend ? 'på' : 'av'}`}
        title={`Automatiskt utskick: ${settings.autoSend ? 'på' : 'av'}${settings.autoSend && settings.dryRun ? ' (torrkörning)' : ''}`}
        onClick={toggleAutoSend}
        disabled={update.isPending}
        className={`relative w-10 h-6 rounded-full transition-colors disabled:opacity-50 shrink-0 ${settings.autoSend ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-zinc-700'}`}
      >
        <span className={`absolute top-[3px] w-[18px] h-[18px] rounded-full bg-white shadow transition-all ${settings.autoSend ? 'left-[19px]' : 'left-[3px]'}`} />
      </button>

      <TimesModal open={editing} onClose={() => setEditing(false)} settings={settings} />
    </div>
  )
}
