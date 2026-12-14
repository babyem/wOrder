import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { urlBase64ToUint8Array } from './usePushSubscription'

// Push-påminnelser för personalen på beställningssidan (fas 3). Prenumerationen kopplas till
// den valda personen via register_staff_push (migration 044): anon kan aldrig läsa andras.

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

/**
 * unsupported  = webbläsaren kan inte ta emot push
 * needs-install = iPhone/iPad i Safari: appen måste läggas på hemskärmen först
 * denied       = notiser blockerade i inställningarna
 * off / on     = av eller på för den valda personen; other = enheten är kopplad till någon annan
 */
export type StaffPushState = 'loading' | 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on' | 'other'

export const isIos = (): boolean =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const isStandalone = (): boolean =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** Service workern, eller null om den inte blir klar (t.ex. ingen registrering i utvecklingsläge). */
async function readyRegistration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | null> {
  const timeout = new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs))
  return Promise.race([navigator.serviceWorker.ready, timeout])
}

export function useStaffPush(employeeId: string) {
  const [state, setState] = useState<StaffPushState>('loading')
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    if (!pushSupported()) {
      setState(isIos() && !isStandalone() ? 'needs-install' : 'unsupported')
      return
    }
    if (Notification.permission === 'denied') { setState('denied'); return }
    const reg = await readyRegistration()
    if (!reg) { setState('unsupported'); return }
    const sub = await reg.pushManager.getSubscription()
    if (!sub || Notification.permission !== 'granted') { setState('off'); return }
    const { data, error } = await supabase.rpc('staff_push_owner', { p_endpoint: sub.endpoint })
    if (error) { setState('off'); return }
    setState(data === employeeId ? 'on' : data ? 'other' : 'off')
  }, [employeeId])

  useEffect(() => {
    setState('loading')
    refresh().catch(() => setState('unsupported'))
  }, [refresh])

  /** Ber om lov och kopplar enheten till personen. Kastar Error med svensk text. */
  const subscribe = async () => {
    if (!VAPID_PUBLIC_KEY) throw new Error('Push är inte inställt på servern (VAPID-nyckel saknas).')
    setBusy(true)
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        setState(permission === 'denied' ? 'denied' : 'off')
        throw new Error('Notiser tilläts inte.')
      }
      const reg = await readyRegistration()
      if (!reg) throw new Error('Appen är inte redo för notiser. Ladda om sidan och försök igen.')
      const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      })
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } }
      const { error } = await supabase.rpc('register_staff_push', {
        p_employee_id: employeeId,
        p_endpoint: json.endpoint,
        p_p256dh: json.keys.p256dh,
        p_auth: json.keys.auth,
        p_user_agent: navigator.userAgent,
      })
      if (error) throw new Error(`Kunde inte spara: ${error.message}`)
      setState('on')
    } finally {
      setBusy(false)
    }
  }

  /** Kopplar loss enheten från personen. Själva prenumerationen behålls (backoffice kan använda den). */
  const unsubscribe = async () => {
    setBusy(true)
    try {
      const reg = await readyRegistration()
      const sub = await reg?.pushManager.getSubscription()
      if (sub) {
        const { error } = await supabase.rpc('unregister_staff_push', { p_endpoint: sub.endpoint })
        if (error) throw new Error(`Kunde inte stänga av: ${error.message}`)
      }
      setState('off')
    } finally {
      setBusy(false)
    }
  }

  return { state, busy, subscribe, unsubscribe }
}
