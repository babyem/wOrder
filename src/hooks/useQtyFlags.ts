import { useMemo } from 'react'
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { flagOrders, HISTORY_SIZE, type QtyFlag, type QtyHistoryRow, type QtySensitivity } from '../lib/qtyAnomaly'
import type { OrderWithDetails } from '../types'

export interface QtyFlags {
  flags: QtyFlag[]
  /** Varje orderrad med varning → varningen (en produkt på två rader delar varning) */
  byItem: Map<string, QtyFlag>
  byOrder: Map<string, QtyFlag[]>
  byLocation: Map<string, QtyFlag[]>
}

const toNumber = (v: unknown) => Number(v)

/**
 * Varningar "Ovanligt antal" för väntande ordrar på tavlan. Historiken hämtas via
 * RPC:n order_item_history (migration 041); bedömningen sker i src/lib/qtyAnomaly.ts.
 * Nyckeln börjar med 'orders' så att realtime och alla order-mutationer räknar om.
 */
export function useQtyFlags(orders: OrderWithDetails[] | undefined, sensitivity: QtySensitivity): QtyFlags {
  const ids = useMemo(
    () => (orders ?? [])
      .filter(o => o.status === 'pending' && !o.no_order_vendor && o.items.length > 0)
      .map(o => o.id)
      .sort(),
    [orders],
  )

  const query = useQuery({
    queryKey: ['orders', 'qty-history', ids],
    queryFn: async (): Promise<QtyHistoryRow[]> => {
      const { data, error } = await supabase.rpc('order_item_history', { p_order_ids: ids, p_limit: HISTORY_SIZE })
      if (error) return [] // RPC saknas innan migration 041 — visa bara inga varningar
      return ((data ?? []) as QtyHistoryRow[]).map(r => ({
        ...r,
        hist_qty: (r.hist_qty ?? []).map(toNumber),
        hist_at: r.hist_at ?? [],
        peers: (r.peers ?? []).map(p => ({ qty: Number(p.qty), usual: p.usual == null ? null : Number(p.usual) })),
      }))
    },
    enabled: ids.length > 0,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })

  return useMemo(() => {
    const flags = ids.length && query.data ? flagOrders(orders ?? [], query.data, sensitivity) : []
    const byItem = new Map<string, QtyFlag>()
    const byOrder = new Map<string, QtyFlag[]>()
    const byLocation = new Map<string, QtyFlag[]>()
    for (const f of flags) {
      for (const id of f.itemIds) byItem.set(id, f)
      byOrder.set(f.orderId, [...(byOrder.get(f.orderId) ?? []), f])
      byLocation.set(f.locationId, [...(byLocation.get(f.locationId) ?? []), f])
    }
    return { flags, byItem, byOrder, byLocation }
  }, [ids.length, query.data, orders, sensitivity])
}

/** "Stämmer" — sparar antalet som godkänt på alla rader för produkten */
export function useConfirmQty() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (items: { id: string; quantity: number }[]) => {
      const results = await Promise.all(items.map(i =>
        supabase.from('order_items').update({ qty_confirmed: i.quantity }).eq('id', i.id).select('id'),
      ))
      for (const { data, error } of results) {
        if (error) throw error
        if (!data?.length) throw new Error('RLS blockerade uppdateringen av order_items')
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orders'] }),
  })
}
