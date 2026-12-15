/**
 * Vercel webhook — triggas av Supabase Database Webhook vid ny order (INSERT)
 *
 * Enda notis-vägen för nya ordrar: Telegram, web push och ntfy skickas härifrån.
 * (Edge-funktionen notify-order är borttagen, migration 031.)
 *
 * Supabase-inställningar:
 *   Table: orders | Event: INSERT
 *   URL: https://worder.woso.se/api/new-order
 *   HTTP Headers: { "x-webhook-secret": "<WEBHOOK_SECRET>" }
 *
 * ?action=flow-tick och ?action=remind hör till beställningsflödet (api/_lib/orderFlowRoutes.js).
 * De ligger här för att hålla oss inom Vercel Hobbys 12 funktioner; vercel.json skriver om
 * /api/order-flow-tick och /api/order-remind hit.
 */

import webpush from 'web-push'
import { flowTick, sendReminder } from './_lib/orderFlowRoutes.js'
import { orderNotes } from './_lib/extraOrder.js'

const SUPABASE_URL     = process.env.SUPABASE_URL
const SUPABASE_KEY     = process.env.SUPABASE_ANON_KEY
const BOT_TOKEN        = process.env.TELEGRAM_TOKEN
const CHAT_ID          = process.env.TELEGRAM_CHAT_ID
const WEBHOOK_SECRET   = process.env.WEBHOOK_SECRET
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY
const NTFY_TOPIC       = process.env.NTFY_TOPIC || 'new_order_notification'
const ITEMS_RETRY_MS   = 500

async function db(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  })
  return res.json()
}

async function sendTelegram(text, reply_markup) {
  const body = { chat_id: CHAT_ID, text, parse_mode: 'HTML' }
  if (reply_markup) body.reply_markup = reply_markup
  await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function sendNtfy(title, message, tags) {
  await fetch('https://ntfy.sh/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: NTFY_TOPIC, title, message, markdown: true, priority: 4, tags }),
  })
}

async function sendWebPush(payload) {
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    console.log('[push] VAPID keys missing, skipping')
    return
  }

  const subscriptions = await db('push_subscriptions?select=endpoint,p256dh,auth')
  if (!Array.isArray(subscriptions) || subscriptions.length === 0) {
    console.log('[push] no subscriptions found')
    return
  }

  console.log(`[push] sending to ${subscriptions.length} subscription(s)`)
  webpush.setVapidDetails('mailto:admin@woso.se', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)

  await Promise.allSettled(
    subscriptions.map(async sub => {
      try {
        const r = await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload)
        )
        console.log(`[push] ok statusCode=${r.statusCode}`)
      } catch (err) {
        // err.body innehåller push-tjänstens förklaring (t.ex. VapidPkHashMismatch) — logga den
        console.error(`[push] failed statusCode=${err.statusCode} endpoint=${new URL(sub.endpoint).host} msg=${err.message} body=${err.body || ''}`)
        if (err.statusCode === 410 || err.statusCode === 404) {
          await fetch(
            `${SUPABASE_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}`,
            { method: 'DELETE', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } }
          )
        }
      }
    })
  )
}

export default async function handler(req, res) {
  const action = req.query?.action
  if (action === 'flow-tick') return flowTick(req, res)
  if (action === 'remind') return sendReminder(req, res)
  if (req.method !== 'POST') return res.status(405).end()

  if (WEBHOOK_SECRET && req.headers['x-webhook-secret'] !== WEBHOOK_SECRET) {
    return res.status(401).end()
  }

  const record = req.body?.record
  if (!record?.id) return res.status(200).end()

  try {
    const orderId = record.id

    const loadItems = () => db(`order_items?order_id=eq.${orderId}&select=quantity,unit_override,product:products(name,unit,vendor)`)
    const [orders, firstItems] = await Promise.all([
      db(`orders?id=eq.${orderId}&select=id,created_at,note,no_order_vendor,is_merged,locations(name),employees(name)&limit=1`),
      loadItems(),
    ])

    const order = orders[0]
    if (!order) return res.status(200).end()

    // Appen sparar raderna strax efter ordern, så webhooken kan hinna före dem
    let items = firstItems
    for (let i = 0; i < 4 && !items.length && !order.no_order_vendor; i++) {
      await new Promise(r => setTimeout(r, ITEMS_RETRY_MS))
      items = await loadItems()
    }

    const locationName = order.locations?.name || 'Okänd location'
    const employeeName = order.employees?.name || 'Okänd'
    const time = new Date(order.created_at).toLocaleTimeString('sv-SE', {
      hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm',
    })

    // "Ingen beställning" — personalen meddelar att butiken inte beställer från leverantören idag
    if (order.no_order_vendor) {
      const vendor = order.no_order_vendor
      const text =
        `🚫 <b>Ingen beställning — ${locationName}</b>\n` +
        `👤 ${employeeName} · kl ${time}\n\n` +
        `${locationName} beställer inget från <b>${vendor}</b> idag.`
      const keyboard = [[{ text: '🔗 Öppna Staff Orders', url: 'https://worder.woso.se/admin/orders' }]]
      await Promise.allSettled([
        sendTelegram(text, { inline_keyboard: keyboard }),
        sendWebPush({
          title: `Ingen beställning 🚫 — ${locationName}`,
          body: `${employeeName} · kl ${time}\nInget från ${vendor} idag`,
          orderId,
        }),
        sendNtfy('Ingen beställning 🚫', `${locationName} · ${employeeName}\n\nBeställer inget från ${vendor} idag.`, ['no_entry_sign']),
      ])
      return res.status(200).end()
    }

    // Gruppera items per leverantör
    const byVendor = {}
    for (const item of items) {
      const v = item.product?.vendor || 'Okänd'
      if (!byVendor[v]) byVendor[v] = []
      byVendor[v].push(`  • ${item.product?.name} — ${item.quantity} ${item.unit_override || item.product?.unit || ''}`)
    }

    // Extra beställning: butiken har redan fått en order skickad till leverantören i dag, eller
    // så har dagens utskick gått och ordern går för sig. Går det inte att läsa skickas notisen
    // som vanligt.
    const notes = order.is_merged ? [] : await orderNotes(orderId).catch(err => {
      console.error('[new-order] orderNotes', err.message)
      return []
    })
    const isExtra = notes.some(n => n.extra)
    const notesFor = v => (notes.find(n => n.vendor === v)?.text ?? []).map(t => `⚠️ ${t}`)

    // Bygg meddelande
    let text = isExtra ? `⚠️ <b>Extra beställning — ${locationName}</b>\n` : `🆕 <b>Ny order — ${locationName}</b>\n`
    text += `👤 ${employeeName} · kl ${time}\n\n`
    for (const [v, lines] of Object.entries(byVendor)) {
      text += `<b>${v}:</b>\n${[...notesFor(v), ...lines].join('\n')}\n\n`
    }
    text += 'Tryck för att notifiera leverantör:'

    // Knappar per leverantör
    const vendorNames = Object.keys(byVendor)
    const buttons = vendorNames.map(v => ({
      text: `📦 ${v}`,
      callback_data: `V:${orderId}|${v.slice(0, 20)}`,
    }))
    const keyboard = []
    for (let i = 0; i < buttons.length; i += 2) keyboard.push(buttons.slice(i, i + 2))
    keyboard.push([{ text: '🔗 Öppna Staff Orders', url: 'https://worder.woso.se/admin/orders' }])

    // Push-body: leverantör som kort rubrikrad (ikon + versaler), sedan en rad per produkt.
    // Inga linjer — de radbryts olika beroende på fontstorlek och blir rörigt.
    const pushBody = Object.entries(byVendor)
      .map(([v, lines]) => {
        const items = lines
          .map(l => l.replace(/^\s+•\s+/, '').replace(/\s+—\s+/, ' ').trim())
        return `📦 ${v.toUpperCase()}\n${[...notesFor(v), ...items].join('\n')}`
      })
      .join('\n\n')

    // ntfy: markdown med fet leverantör, en rad per produkt
    const ntfyBody = Object.entries(byVendor)
      .map(([v, lines]) => `**${v}**\n${[...notesFor(v), ...lines.map(l => l.replace(/^\s+•\s+/, '').replace(/\s+—\s+/, ' ').trim())].join('\n')}`)
      .join('\n\n')
    const ntfyNote = order.note ? `\n\n📝 ${order.note}` : ''

    // Skicka Telegram + web push + ntfy parallellt — en misslyckad kanal stoppar inte de andra
    const pushPayload = {
      title: `${isExtra ? 'Extra beställning · ' : ''}${locationName} - ${employeeName} kl ${time}`,
      body: pushBody,
      orderId,
    }

    await Promise.allSettled([
      sendTelegram(text, { inline_keyboard: keyboard }),
      sendWebPush(pushPayload),
      sendNtfy(isExtra ? 'Extra beställning ⚠️' : 'New Order 🛒', `${locationName} · ${employeeName}\n\n${ntfyBody}${ntfyNote}`, ['shopping']),
    ])

    return res.status(200).end()
  } catch (err) {
    console.error('new-order webhook error:', err)
    return res.status(500).json({ error: err.message })
  }
}
