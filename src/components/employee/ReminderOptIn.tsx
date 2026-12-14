import { useState } from 'react'
import { Bell, BellOff, Share, PlusSquare, Smartphone } from 'lucide-react'
import toast from 'react-hot-toast'
import Modal from '../ui/Modal'
import { useStaffPush } from '../../hooks/useStaffPush'

// "Få påminnelser": personalen slår själv på push i sin mobil (krävs av iPhone). Visas när
// personen är vald på beställningssidan. "Inte nu" döljer kortet i 30 dagar på enheten.

const HIDE_KEY = 'reminder_optin_hidden_until'
const firstName = (name: string) => name.split(' ')[0]

const hiddenNow = () => {
  try { return Number(localStorage.getItem(HIDE_KEY) ?? 0) > Date.now() } catch { return false }
}

interface Props {
  employeeId: string
  employeeName: string
}

export default function ReminderOptIn({ employeeId, employeeName }: Props) {
  const { state, busy, subscribe, unsubscribe } = useStaffPush(employeeId)
  const [hidden, setHidden] = useState(hiddenNow)
  const [howTo, setHowTo] = useState(false)

  if (state === 'loading' || state === 'unsupported') return null

  if (state === 'on') {
    return (
      <div className="rounded-2xl border border-emerald-100 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 px-4 py-3 flex items-center gap-3">
        <Bell size={18} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
        <p className="flex-1 min-w-0 text-sm text-emerald-800 dark:text-emerald-200">
          Påminnelser är på för {firstName(employeeName)} i den här mobilen.
        </p>
        <button
          onClick={() => unsubscribe().then(() => toast.success('Påminnelserna är avstängda'), (e: Error) => toast.error(e.message))}
          disabled={busy}
          className="shrink-0 h-10 px-3 rounded-xl text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900 disabled:opacity-50 transition-colors"
        >
          Stäng av
        </button>
      </div>
    )
  }

  if (hidden) return null

  const turnOn = async () => {
    if (state === 'needs-install') { setHowTo(true); return }
    try {
      await subscribe()
      toast.success('Klart! Du får en notis när det är dags att beställa.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Kunde inte slå på påminnelser')
    }
  }

  const notNow = () => {
    try { localStorage.setItem(HIDE_KEY, String(Date.now() + 30 * 86_400_000)) } catch { /* privat läge */ }
    setHidden(true)
  }

  return (
    <>
      <div className="rounded-2xl border border-indigo-100 dark:border-indigo-900 bg-white dark:bg-zinc-900 shadow-sm px-4 py-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950 flex items-center justify-center shrink-0">
            {state === 'denied' ? <BellOff size={18} className="text-slate-500 dark:text-zinc-400" /> : <Bell size={18} className="text-indigo-600 dark:text-indigo-400" />}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">Få påminnelser i mobilen</p>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              {state === 'denied'
                ? 'Notiser är blockerade. Tillåt notiser för Staff Orders i telefonens inställningar och ladda om sidan.'
                : state === 'other'
                  ? `Mobilen får påminnelser för någon annan. Tryck "Slå på" för att få dem som ${firstName(employeeName)} i stället.`
                  : 'Du får en notis när det är dags att beställa och något saknas.'}
            </p>
          </div>
        </div>
        {state !== 'denied' && (
          <div className="flex justify-end gap-2 mt-2">
            <button onClick={notNow}
              className="h-11 px-3 rounded-xl text-sm font-medium text-slate-500 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors">
              Inte nu
            </button>
            <button onClick={turnOn} disabled={busy}
              className="h-11 px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors inline-flex items-center gap-2">
              <Bell size={15} /> {state === 'needs-install' ? 'Så gör du' : 'Slå på'}
            </button>
          </div>
        )}
      </div>

      <Modal open={howTo} onClose={() => setHowTo(false)} title="Påminnelser på iPhone" maxWidth="max-w-md">
        <div className="space-y-4 text-sm text-slate-700 dark:text-zinc-200">
          <p>iPhone skickar bara notiser till appar på hemskärmen. Gör så här en gång:</p>
          <ol className="space-y-3">
            <li className="flex gap-3">
              <Share size={18} className="shrink-0 text-indigo-600 dark:text-indigo-400 mt-0.5" />
              <span>Tryck på <b>Dela</b> (rutan med pilen) längst ner i Safari.</span>
            </li>
            <li className="flex gap-3">
              <PlusSquare size={18} className="shrink-0 text-indigo-600 dark:text-indigo-400 mt-0.5" />
              <span>Välj <b>Lägg till på hemskärmen</b> och tryck <b>Lägg till</b>.</span>
            </li>
            <li className="flex gap-3">
              <Smartphone size={18} className="shrink-0 text-indigo-600 dark:text-indigo-400 mt-0.5" />
              <span>Öppna <b>Staff Orders</b> från hemskärmen, välj butik och ditt namn och tryck <b>Slå på</b>.</span>
            </li>
          </ol>
          <button onClick={() => setHowTo(false)}
            className="w-full h-11 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700 transition-colors">
            Okej
          </button>
        </div>
      </Modal>
    </>
  )
}
