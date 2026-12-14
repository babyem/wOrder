/* eslint-env serviceworker */
const SUPABASE_URL = 'https://cjrzeoswkzenwlftsahp.supabase.co'
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNqcnplb3N3a3plbndsZnRzYWhwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg3NjkwMTIsImV4cCI6MjA5NDM0NTAxMn0.KHMSRNjvuzlCny3ciDJj2CtJTOeXKLk3u3HAijlLAEg'

self.addEventListener('push', event => {
  if (!event.data) return
  const data = event.data.json()

  // Påminnelse till personalen (api/order-flow-tick.js): öppnar beställningssidan med förslaget
  if (data.kind === 'reminder') {
    event.waitUntil(
      self.registration.showNotification(data.title ?? 'Dags att beställa', {
        body: data.body ?? '',
        icon: '/icon-192.png',
        badge: '/icon-72.png',
        data: { kind: 'reminder', url: data.url ?? '/', token: data.token ?? null },
        requireInteraction: true,
        tag: data.tag ?? 'reminder',
        renotify: true,
      })
    )
    return
  }

  // Sammanfattning efter automatiskt utskick (fas 4): öppnar tavlan
  if (data.kind === 'summary') {
    event.waitUntil(
      self.registration.showNotification(data.title ?? 'Utskick', {
        body: data.body ?? '',
        icon: '/icon-192.png',
        badge: '/icon-72.png',
        data: { kind: 'summary', url: data.url ?? '/admin/orders' },
        tag: data.tag ?? 'auto-send',
        renotify: true,
      })
    )
    return
  }

  event.waitUntil(
    self.registration.showNotification(data.title ?? 'New Order 🛒', {
      body: data.body ?? '',
      icon: '/icon-192.png',
      badge: '/icon-72.png',
      data: { orderId: data.orderId, url: '/admin/orders' },
      actions: [
        { action: 'open', title: '📦 Öppna order' },
        { action: 'done', title: '✅ Markera klar' },
      ],
      requireInteraction: true,
      tag: `order-${data.orderId}`,
    })
  )
})

// Markerar påminnelsen som öppnad (stoppar SMS-reserven). Sidan gör samma sak när den laddas.
function markReminderOpened(token) {
  if (!token) return Promise.resolve()
  return fetch(`${SUPABASE_URL}/rest/v1/rpc/mark_reminder_opened`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify({ p_token: token }),
  }).catch(() => {})
}

function openUrl(path) {
  const target = new URL(path, self.registration.scope).href
  return clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
    for (const client of clientList) {
      if (client.url === target && 'focus' in client) return client.focus()
    }
    return clients.openWindow(target)
  })
}

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const info = event.notification.data ?? {}

  if (info.kind === 'reminder') {
    event.waitUntil(Promise.all([markReminderOpened(info.token), openUrl(info.url ?? '/')]))
    return
  }

  if (info.kind === 'summary') {
    event.waitUntil(openUrl(info.url ?? '/admin/orders'))
    return
  }

  const orderId = info.orderId

  if (event.action === 'done' && orderId) {
    event.waitUntil(
      fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${orderId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'apikey': SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
          'Prefer': 'return=minimal',
        },
        body: JSON.stringify({ status: 'done', completed_at: new Date().toISOString() }),
      })
    )
  } else {
    event.waitUntil(
      clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
        for (const client of clientList) {
          if (client.url.includes('/admin') && 'focus' in client) {
            return client.focus()
          }
        }
        return clients.openWindow(self.registration.scope + 'admin/orders')
      })
    )
  }
})
