// api/_lib/extraOrder.js — raderna i notisen om en ny order när den är en extra beställning eller
// kommer efter dagens utskick: redan skickat i dag, samma varor igen, och om ordern går av sig själv.
// Reglerna ligger i src/lib (via orderFlow.gen.js), samma som tavlan och utskicket använder.

import { sbSelect } from "./supabaseAdmin.js";
import { loadFlowState } from "./orderFlowServer.js";
import { extraPlan } from "./orderAutoSend.js";
import { effectiveVendor, extraOrderNotes, sendStepKey, stockholmDay, stockholmInstant } from "./orderFlow.gen.js";

const ORDER_FIELDS =
  "id,location_id,status,created_at,deleted_at,done_vendors,no_order_vendor," +
  "items:order_items(product_id,quantity,vendor_override,unit_override,notify_excluded,product:products(name,unit,vendor))";

/**
 * Planen för ordern, om dagens utskick redan har gått för någon av dess leverantörer, och vilka
 * av leverantörerna det gäller (`ran`).
 */
async function planFor(order) {
  const none = { plan: [], ran: new Set() };
  const state = await loadFlowState();
  if (!state.settings.autoSend || state.settings.dryRun) return none;
  const timeOf = new Map(state.sendTimes.map(v => [v.name, v]));
  const ran = new Set(order.items.map(effectiveVendor)
    .filter(v => v && state.runs.has(sendStepKey(timeOf.get(v), state.day))));
  if (!ran.size) return none;
  const { plan } = await extraPlan(state);
  return { plan: plan.filter(d => d.orderId === order.id), ran };
}

/** Vad notisen om ordern ska säga, en post per leverantör. Tom lista när det inte finns något. */
export async function orderNotes(orderId) {
  const [order] = await sbSelect("orders", `select=${ORDER_FIELDS}&id=eq.${orderId}`);
  if (!order || order.no_order_vendor) return [];
  const created = new Date(order.created_at);
  const dayStart = stockholmInstant(stockholmDay(created), "00:00").toISOString();
  const [others, { plan, ran }] = await Promise.all([
    sbSelect("orders",
      `select=${ORDER_FIELDS}&location_id=eq.${order.location_id}&id=neq.${order.id}&deleted_at=is.null` +
      `&created_at=gte.${encodeURIComponent(dayStart)}&created_at=lte.${encodeURIComponent(created.toISOString())}`),
    planFor(order),
  ]);
  return extraOrderNotes(order, others, plan, ran);
}
