import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, Copy, Share2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Modal from '../../ui/Modal'
import Spinner from '../../ui/Spinner'
import { toSlug } from '../../../lib/slug'
import { useSendReminder, type ReminderResult } from '../../../hooks/useOrderFlow'
import { SMS_FALLBACK_AVAILABLE } from '../../../lib/orderFlow'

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

function reminderText(locationName: string, vendor: string, recipient: string | null): string {
  const hello = recipient ? `Hej ${firstName(recipient)}! ` : 'Hej! '
  return `${hello}Beställningen till ${vendor} för ${locationName} saknas i dag. Beställ, eller tryck "Ingen beställning" om ni inte behöver något: ${orderPageUrl(locationName)}`
}

/** Svensk text för svaret från servern, eller null om något gick fel som ska visas i rutan. */
function sentText(r: ReminderResult): string | null {
  const who = firstName(r.recipient)
  if (r.status === 'sent') return r.channel === 'sms' ? `SMS skickat till ${who}` : `Påminnelse skickad till ${who}`
  if (r.status === 'already_sent') return `${who} är redan påmind`
  return null
}

function problemText(r: ReminderResult): string {
  const who = firstName(r.recipient)
  if (r.status === 'no_contact') {
    return SMS_FALLBACK_AVAILABLE
      ? `${who} har inte slagit på påminnelser i mobilen och saknar telefonnummer. Skicka texten nedan själv, eller lägg in numret under Settings → Employees.`
      : `${who} har inte slagit på påminnelser i mobilen. Skicka texten nedan själv.`
  }
  if (r.smsStatus === 'no_phone') return `Pushen till ${who} gick inte fram och telefonnummer saknas. Skicka texten nedan själv.`
  return `Kunde inte skicka till ${who}${r.error ? `: ${r.error}` : ''}. Skicka texten nedan själv.`
}

// "Påminn nu": skickar direkt (push till personens mobil; SMS bara om SMS_FALLBACK_AVAILABLE), eller en
// färdig text med länk som skickas via telefonens dela-meny eller kopieras.
export default function RemindModal({ open, onClose, locationId, locationName, vendor, recipient }: Props) {
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const send = useSendReminder()

  useEffect(() => {
    if (open) {
      setText(reminderText(locationName, vendor, recipient))
      setProblem(null)
    }
  }, [open, locationName, vendor, recipient])

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const sendNow = async () => {
    setProblem(null)
    try {
      const r = await send.mutateAsync({ locationId, vendor, recipient })
      const ok = sentText(r)
      if (ok) {
        toast.success(ok)
        onClose()
      } else {
        setProblem(problemText(r))
      }
    } catch (err) {
      setProblem(`Kunde inte skicka: ${err instanceof Error ? err.message : 'okänt fel'}. Skicka texten nedan själv.`)
    }
  }

  const share = async () => {
    try {
      await navigator.share({ text })
      onClose()
    } catch (err) {
      // AbortError = användaren stängde dela-menyn
      if (!(err instanceof Error && err.name === 'AbortError')) toast.error('Kunde inte öppna dela-menyn')
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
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
        <div className="space-y-2">
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            {locationName}. {recipient ? `${firstName(recipient)} får en notis i mobilen` : 'Den som beställer i dag får en notis i mobilen'}{SMS_FALLBACK_AVAILABLE ? ', annars ett SMS.' : '.'}
          </p>
          <button onClick={sendNow} disabled={send.isPending}
            className="w-full h-11 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2">
            {send.isPending ? <Spinner size={16} className="border-white border-t-white/30" /> : <Bell size={15} />}
            Skicka påminnelse
          </button>
          {problem && (
            <p role="alert" className="rounded-xl bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-900 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
              {problem}
            </p>
          )}
        </div>

        <div className="space-y-2 border-t border-slate-100 dark:border-zinc-800 pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400 dark:text-zinc-500">Eller skicka själv</p>
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            rows={4}
            aria-label="Påminnelsens text"
            className="w-full resize-none rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-base sm:text-sm text-slate-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <div className="flex flex-wrap justify-end gap-2">
            <button onClick={copy}
              className="h-11 sm:h-10 px-4 rounded-xl border border-slate-200 dark:border-zinc-700 text-sm font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors inline-flex items-center gap-2">
              <Copy size={15} /> Kopiera
            </button>
            {canShare && (
              <button onClick={share}
                className="h-11 sm:h-10 px-4 rounded-xl border border-slate-200 dark:border-zinc-700 text-sm font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors inline-flex items-center gap-2">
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
