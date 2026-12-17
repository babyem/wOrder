import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { buildStats, type HistoryRow, type OrderStats } from '../lib/suggest'
import { planOrder, type VendorPlan } from '../lib/orderPlan'
import { stockholmDay } from '../lib/orderFlow'
import { useProducts } from './useProducts'
import type { Product } from '../types'

const EMPTY: OrderStats = { products: new Map(), vendors: new Map() }

/**
 * Butikens orderhistorik (90 dagar) via RPC:n location_order_history (migration 032).
 * Personalsidan är anonym, så detta är enda vägen till historiken.
 */
function useOrderHistory(locationId: string) {
  return useQuery({
    queryKey: ['order-history', locationId],
    queryFn: async (): Promise<HistoryRow[]> => {
      const { data, error } = await supabase.rpc('location_order_history', { p_location_id: locationId, p_days: 90 })
      if (error) throw error
      return ((data ?? []) as HistoryRow[]).map(r => ({ ...r, quantity: Number(r.quantity) }))
    },
    enabled: !!locationId,
    staleTime: 5 * 60_000,
  })
}

/** Historiken färdigräknad till statistik per produkt/leverantör (rimlighetskollen i korgen). */
export function useOrderHistoryStats(locationId: string) {
  const query = useOrderHistory(locationId)
  const stats = useMemo(() => (query.data ? buildStats(query.data) : EMPTY), [query.data])
  return { stats, isLoading: query.isLoading, hasData: !!query.data?.length }
}

/** Dagens datum i Stockholm. Byts vid midnatt även om sidan står öppen. */
export function useToday(): string {
  const [day, setDay] = useState(() => stockholmDay(new Date()))
  useEffect(() => {
    const id = setInterval(() => setDay(stockholmDay(new Date())), 30_000)
    return () => clearInterval(id)
  }, [])
  return day
}

export interface OrderPlan {
  plans: VendorPlan[]
  byId: Map<string, Product>
  /** Historiken eller varorna hämtas. Går historiken inte att hämta blir det inget förslag, men varorna visas. */
  isLoading: boolean
}

/** Förslaget för i dag. Bara varor som fortfarande finns och är aktiva för butiken är med. */
export function useOrderPlan(locationId: string, day: string): OrderPlan {
  const { data: rows, isLoading: loadingRows } = useOrderHistory(locationId)
  const { data: products, isLoading: loadingProducts } = useProducts(true, locationId)
  const byId = useMemo(() => new Map((products ?? []).map(p => [p.id, p])), [products])
  const plans = useMemo(() => {
    const there = <T extends { product_id: string }>(lines: T[]) => lines.filter(l => byId.has(l.product_id))
    return planOrder(rows ?? [], day).map(p => ({ ...p, usual: there(p.usual), check: there(p.check) }))
  }, [rows, byId, day])
  return { plans, byId, isLoading: loadingRows || loadingProducts }
}
