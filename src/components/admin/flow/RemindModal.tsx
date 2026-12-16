import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Bell, Copy, Share2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Modal from '../../ui/Modal'
import Spinner from '../../ui/Spinner'
import { toSlug } from '../../../lib/slug'
import { DEFAULT_FLOW_SETTINGS, findByName, reminderDeadline, reminderText, REMINDER_TEXT_MAX, type ReminderLanguage } from '../../../lib/orderFlow'
import { useAdminEmployees } from '../../../hooks/useAdminData'
import { useVendors } from '../../../hooks/useMetadata'
import {
  followReminderSms, REMINDER_LOG_KEY, useEmployeeLanguages, useFlowSettings, useSendReminder, type ReminderResult,
} from '../../../hooks/useOrderFlow'

interface Props {
  open: boolean
  onClose: () => void
  locationId: string
  locationName: string
  vendor: string
  /** Den som beställer i dag, om den är känd */
  recipient: string | null
}

const firstName = (name: string) => name.split(' ')[0]

const orderPageUrl = (locationName: string) => `${window.location.origin}/order/${toSlug(locationName)}`

const LANGUAGES: { value: ReminderLanguage; label: string }[] = [
  { value: 'sv', label: 'Svenska' },
  { value: 'vi', label: 'Vietnamesiska' },
]

/** Svensk text för svaret från servern, eller null om något gick fel som ska visas i rutan. */
function sentText(r: ReminderResult): string | null {
  const who = firstName(r.recipient)
  if (r.status === 'sent') return r.channel === 'sms' ? `SMS skickat till ${who}` : `Påminnelse skickad till ${who}`
  if (r.status === 'queued') return `SMS till ${who} är på väg från Macen`
  if (r.status === 'already_sent') return `${who} är redan påmind`
  return null
}

function problemText(r: ReminderResult): string {
  const who = firstName(r.recipient)
  if (r.status === 'no_contact') {
    if (r.macOff) return `Macen är av, och ${who} har inte slagit på påminnelser i mobilen. Kopiera texten och skicka den själv.`
    if (r.smsStatus === 'no_phone') return `${who} har inget telefonnummer i wOrder. Lägg in det under Settings → Personal, eller kopiera texten och skicka den själv.`
    return `${who} har inte slagit på påminnelser i mobilen. Kopiera texten och skicka den själv.`
  }
  return `Kunde inte skicka till ${who}${r.error ? `: ${r.error}` : ''}. Kopiera texten och skicka den själv.`
}

// "Påminn nu": texten i rutan är den som skickas, oavsett väg: SMS från Macen (om den är på och
// personen har ett nummer), push till personens mobil, eller kopierad och delad för hand.
export default function RemindModal({ open, onClose, locationId, locationName, vendor, recipient }: Props) {
  // null = den vanliga texten, tills någon skriver i rutan
  const [draft, setDraft] = useState<string | null>(null)
  const [chosenLanguage, setChosenLanguage] = useState<ReminderLanguage | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const send = useSendReminder()
  const qc = useQueryClient()
  const settings = useFlowSettings().data?.settings
  const macSms = !!settings?.macSms
  const { data: vendors } = useVendors()
  const { data: employees } = useAdminEmployees()
  const { data: languages } = useEmployeeLanguages()
  const who = recipient ? firstName(recipient) : 'Den som beställer i dag'

  useEffect(() => {
    if (open) {
      setDraft(null)
      setChosenLanguage(null)
      setProblem(null)
    }
  }, [open, locationId, vendor, recipient])

  // Samma person som servern väljer (contactFor): butikens egen personal först
  const active = (employees ?? []).filter(e => e.active)
  const person = findByName(recipient, active.filter(e => e.employee_locations.some(l => l.location_id === locationId)))
    ?? findByName(recipient, active)
  const language = chosenLanguage ?? (person && languages?.get(person.id)) ?? 'sv'
  const deadline = settings && vendors
    ? reminderDeadline(settings, [vendors.find(v => v.name === vendor) ?? { name: vendor }], new Date())
    : null
  const text = draft ?? reminderText({
    kind: 'manual', vendors: [vendor], recipient, locationName, language, deadline,
    texts: (settings ?? DEFAULT_FLOW_SETTINGS).reminderTexts,
  })
  const textWithLink = `${text.trim()}\n${orderPageUrl(locationName)}`

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  // Rutan är redan stängd: raden nertill säger till när Macen har skickat
  const followSms = async (r: ReminderResult, token: string) => {
    const name = firstName(r.recipient)
    const id = toast.loading(sentText(r))
    const answer = await followReminderSms(token).catch(() => null)
    if (answer?.status === 'sent') toast.success(`SMS skickat till ${name}`, { id })
    else if (answer) toast.error(`SMS:et till ${name} gick inte iväg${answer.error ? `: ${answer.error}` : ''}`, { id, duration: 8000 })
    else toast(`Macen har inte svarat om SMS:et till ${name} än. Det syns i Logg när det har gått.`, { id, duration: 8000 })
    void qc.invalidateQueries({ queryKey: REMINDER_LOG_KEY })
  }

  const sendNow = async () => {
    setProblem(null)
    try {
      const r = await send.mutateAsync({ locationId, vendor, recipient, text })
      const ok = sentText(r)
      if (r.status === 'queued' && r.token) {
        onClose()
        void followSms(r, r.token)
      } else if (ok) {
        toast.success(ok)
        onClose()
      } else {
        setProblem(problemText(r))
      }
    } catch (err) {
      setProblem(`Kunde inte skicka: ${err instanceof Error ? err.message : 'okänt fel'}. Kopiera texten och skicka den själv.`)
    }
  }

  const share = async () => {
    try {
      await navigator.share({ text: textWithLink })
      onClose()
    } catch (err) {
      // AbortError = användaren stängde dela-menyn
      if (!(err instanceof Error && err.name === 'AbortError')) toast.error('Kunde inte öppna dela-menyn')
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(textWithLink)
      toast.success('Påminnelsen kopierad')
      onClose()
    } catch {
      toast.error('Kunde inte kopiera')
    }
  }

  // Portal: kortet kan ligga i den CSS-zoomade tavlan eller i en annan modal
  return createPortal(
    <Modal open={open} onClose={onClose} title={`Påminn${recipient ? ` ${firstName(recipient)}` : ''} · ${vendor}`} maxWidth="max-w-md">
      <div className="space-y-4">
        <p className="text-sm text-slate-500 dark:text-zinc-400">
          {locationName}. {macSms
            ? `${who} får ett SMS från Macen. Är den av, eller saknas numret, går det en notis i mobilen.`
            : `${who} får en notis i mobilen.`}
        </p>

        <div className="space-y-2">
          <div role="radiogroup" aria-label="Språk" className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-zinc-800">
            {LANGUAGES.map(l => (
              <button key={l.value} role="radio" aria-checked={language === l.value}
                onClick={() => { setChosenLanguage(l.value); setDraft(null) }}
                className={`flex-1 min-h-[40px] px-2 rounded-lg text-sm font-semibold transition-colors ${language === l.value
                  ? 'bg-white dark:bg-zinc-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200'}`}>
                {l.label}
              </button>
            ))}
          </div>
          <textarea
            value={text}
            onChange={e => setDraft(e.target.value)}
            rows={4}
            maxLength={REMINDER_TEXT_MAX}
            aria-label="Påminnelsens text"
            className="w-full resize-none rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-base sm:text-sm text-slate-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <p className="text-xs text-slate-500 dark:text-zinc-400">Texten skickas som den står här. Länken till beställningen följer med.</p>
        </div>

        {problem && (
          <p role="alert" className="rounded-xl bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-900 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
            {problem}
          </p>
        )}

        <div className="space-y-2">
          <button onClick={sendNow} disabled={send.isPending || !text.trim()}
            className="w-full h-11 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2">
            {send.isPending ? <Spinner size={16} className="border-white border-t-white/30" /> : <Bell size={15} />}
            {send.isPending ? 'Skickar …' : 'Skicka påminnelse'}
          </button>
          <div className="flex gap-2">
            <button onClick={copy} disabled={!text.trim()}
              className="flex-1 h-11 px-4 rounded-xl border border-slate-200 dark:border-zinc-700 text-sm font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2">
              <Copy size={15} /> Kopiera
            </button>
            {canShare && (
              <button onClick={share} disabled={!text.trim()}
                className="flex-1 h-11 px-4 rounded-xl border border-slate-200 dark:border-zinc-700 text-sm font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2">
                <Share2 size={15} /> Dela
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>,
    document.body,
  )
}
