import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { authedFetch } from '../lib/authedFetch'

export interface FortnoxCompany {
  id: string
  name: string
  org_no?: string | null
  created_at?: string
}

export interface FortnoxShopMap {
  qopla_shop_id: string
  qopla_shop_name?: string | null
  company_id: string | null
  cost_center?: string | null
  enabled: boolean
  source?: string
}

export interface DinkassaMachine { id: string; name: string }

export interface FortnoxPosting {
  id: string
  qopla_shop_id: string
  business_date: string
  /** Z-report number(s) of the day's closing. */
  reference_report_id: string | null
  company_id: string | null
  voucher_series: string | null
  voucher_number: string | null
  status: 'ok' | 'error' | 'skipped' | 'deleted'
  message: string | null
  created_at: string
}

export interface SyncResult {
  shop: string
  shopId: string
  date?: string
  status: 'ok' | 'error' | 'skipped'
  voucherNumbers?: string[]
  warnings?: string[]
  message?: string
}

// ---- Companies (bolag) ----
export function useFortnoxCompanies() {
  return useQuery({
    queryKey: ['fortnox-companies'],
    queryFn: async (): Promise<FortnoxCompany[]> => {
      const { data, error } = await supabase.from('fortnox_companies').select('*').order('name')
      if (error) return []
      return data
    },
  })
}

export function useCreateFortnoxCompany() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (name: string) => {
      const { data, error } = await supabase.from('fortnox_companies').insert({ name }).select().single()
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fortnox-companies'] }),
  })
}

export function useRenameFortnoxCompany() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const { error } = await supabase.from('fortnox_companies').update({ name }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fortnox-companies'] }),
  })
}

export function useDeleteFortnoxCompany() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('fortnox_companies').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fortnox-companies'] })
      qc.invalidateQueries({ queryKey: ['fortnox-shop-map'] })
    },
  })
}

// ---- Shop → company mapping ----
export function useFortnoxShopMap() {
  return useQuery({
    queryKey: ['fortnox-shop-map'],
    queryFn: async (): Promise<FortnoxShopMap[]> => {
      const { data, error } = await supabase.from('fortnox_shop_map').select('*')
      if (error) return []
      return data
    },
  })
}

export function useUpsertShopMap() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (row: FortnoxShopMap) => {
      const { error } = await supabase
        .from('fortnox_shop_map')
        .upsert(row, { onConflict: 'qopla_shop_id' })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fortnox-shop-map'] }),
  })
}

// ---- Posting log ----
export function useFortnoxPostings(limit = 1000) {
  return useQuery({
    queryKey: ['fortnox-postings'],
    queryFn: async (): Promise<FortnoxPosting[]> => {
      const { data, error } = await supabase
        .from('fortnox_postings')
        .select('*')
        .order('business_date', { ascending: false })
        .limit(limit)
      if (error) return []
      return data
    },
  })
}

// ---- Stored daily POS sales (dinkassa/Chao), populated by the sync ----
export interface PosDailySale {
  qopla_shop_id: string
  business_date: string
  shop_name: string | null
  source: string
  sales: number
  orders: number | null
}

export function usePosDailySales() {
  return useQuery({
    queryKey: ['pos-daily-sales'],
    queryFn: async (): Promise<PosDailySale[]> => {
      const { data, error } = await supabase
        .from('pos_daily_sales')
        .select('*')
        .order('business_date', { ascending: false })
        .limit(400)
      if (error) return []
      return data
    },
    staleTime: 60 * 1000,
    refetchInterval: 30 * 1000, // pick up data after a sync completes
  })
}

// ---- dinkassa kassor (for the mapping list) ----
export function useDinkassaMachines() {
  return useQuery({
    queryKey: ['dinkassa-machines'],
    queryFn: async (): Promise<DinkassaMachine[]> => {
      const res = await authedFetch('/api/dinkassa?action=machines')
      if (!res.ok) return []
      const json = await res.json()
      return json.machines ?? []
    },
    staleTime: 10 * 60 * 1000,
  })
}

// ---- OAuth connection status (which bolag have a token) ----
export function useFortnoxConnections() {
  return useQuery({
    queryKey: ['fortnox-connections'],
    queryFn: async (): Promise<Record<string, boolean>> => {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) return {}
      const res = await fetch('/api/fortnox-oauth?status=1', {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) return {}
      const json = await res.json()
      return json.connected ?? {}
    },
  })
}

// Kick off the OAuth consent flow for a bolag (full-page redirect to Fortnox).
export async function startFortnoxConnect(companyId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession()
  const token = session?.access_token
  if (!token) throw new Error('Ingen inloggad session')
  const res = await fetch(`/api/fortnox-oauth?init=1&company_id=${encodeURIComponent(companyId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error ?? 'Kunde inte starta Fortnox-anslutning')
  window.location.href = json.url
}

// ---- Manual trigger ("Kör nu") ----
type FortnoxSyncRun = { ranAt: string; dates?: string[]; results: SyncResult[]; note?: string }

export function useRunFortnoxSync() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (range: { from?: string; to?: string; shops?: string[] } = {}): Promise<FortnoxSyncRun> => {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Ingen inloggad session')
      const params = new URLSearchParams({ action: 'run', force: '1' })
      if (range.from) params.set('from', range.from)
      if (range.to) params.set('to', range.to)
      if (range.shops && range.shops.length) params.set('shops', range.shops.join(','))
      const res = await fetch(`/api/fortnox-sync?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const text = await res.text()
      let json: (FortnoxSyncRun & { error?: string }) | null = null
      try { json = JSON.parse(text) } catch { /* non-JSON = Vercel timeout/error page */ }
      if (!json) throw new Error('Körningen tog för lång tid och avbröts. Kör igen för att fortsätta — redan bokförda dagar hoppas över. (Tips: dela upp långa perioder.)')
      if (!res.ok) throw new Error(json.error ?? 'Synk misslyckades')
      return json
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fortnox-postings'] }),
  })
}

// ---- Trigger the dinkassa GitHub Action (scrape + book) for a date ----
export function useRunDinkassa() {
  return useMutation({
    mutationFn: async (range: { from?: string; to?: string } = {}): Promise<{ triggered: boolean; from: string; to: string }> => {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Ingen inloggad session')
      const res = await fetch('/api/dinkassa-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ from: range.from || undefined, to: range.to || undefined }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Kunde inte starta körning')
      return json
    },
  })
}

// ---- Run ancon (Woso Emporia) — server-side, returns results synchronously ----
type AnconRun = { from: string; to: string; results: SyncResult[] }

export function useRunAncon() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (range: { from?: string; to?: string } = {}): Promise<AnconRun> => {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Ingen inloggad session')
      const params = new URLSearchParams()
      if (range.from) params.set('from', range.from)
      if (range.to) params.set('to', range.to)
      const res = await fetch(`/api/ancon-sync?${params.toString()}`, { headers: { Authorization: `Bearer ${token}` } })
      const text = await res.text()
      let json: (AnconRun & { error?: string }) | null = null
      try { json = JSON.parse(text) } catch { /* non-JSON = timeout/error page */ }
      if (!json) throw new Error('Körningen tog för lång tid och avbröts. Kör igen — redan bokförda dagar hoppas över.')
      if (!res.ok) throw new Error(json.error ?? 'Ancon-körning misslyckades')
      return json
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fortnox-postings'] })
      qc.invalidateQueries({ queryKey: ['pos-daily-sales'] })
      qc.invalidateQueries({ queryKey: ['fortnox-shop-map'] })
    },
  })
}

// Ancon TODAY intraday sales — fetched server-side in ~1-2s (no Action/browser).
export function useRunAnconLive() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (): Promise<{ date: string; sales: number; orders: number }> => {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Ingen inloggad session')
      const res = await fetch('/api/ancon-live', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
      const json = await res.json().catch(() => null)
      if (!json) throw new Error('Ancon live: ogiltigt svar')
      if (!res.ok) throw new Error(json.error ?? 'Ancon live misslyckades')
      return json
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pos-daily-sales'] }),
  })
}

// Ancon TODAY, hämtad automatiskt (~1-2s) — samma intervall som Qopla-försäljningen,
// så Woso Emporia laddar av sig själv istället för att kräva ett knapptryck.
// Servern upsertar även dagens siffra i pos_daily_sales, så historiken hålls färsk.
export function useAnconLive(enabled = true) {
  return useQuery({
    queryKey: ['ancon-live'],
    enabled,
    queryFn: async (): Promise<{ date: string; sales: number; orders: number }> => {
      const res = await authedFetch('/api/ancon-live')
      const json = await res.json().catch(() => null)
      if (!json) throw new Error('Ancon live: ogiltigt svar')
      if (!res.ok) throw new Error(json.error ?? 'Ancon live misslyckades')
      return json
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: enabled ? 5 * 60 * 1000 : false,
    retry: 1,
  })
}

// Chao (dinkassa) — server-side sales overview, ~1s. Same idea as useAnconLive:
// the Playwright Action is only needed for the Fortnox booking, not for reading sales.
export function useDinkassaSales(daysAgo = 0, enabled = true) {
  return useQuery({
    queryKey: ['dinkassa-sales', daysAgo],
    enabled,
    queryFn: async (): Promise<{ shopId: string; restaurant: string; sales: number; orders: number }> => {
      const url = daysAgo === 1 ? '/api/dinkassa?action=sales&date=yesterday' : '/api/dinkassa?action=sales'
      const res = await authedFetch(url)
      const json = await res.json().catch(() => null)
      if (!json) throw new Error('dinkassa: ogiltigt svar')
      if (!res.ok) throw new Error(json.error ?? 'dinkassa misslyckades')
      return json.sales?.[0]
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: enabled && daysAgo === 0 ? 5 * 60 * 1000 : false,
    retry: 1,
  })
}

// ---- Manual SIE-file import (dinkassa etc.) ----
export interface ImportResult {
  posted: number
  skipped?: number
  results: { date: string; voucher?: string; status: string; message?: string }[]
  warnings: string[]
  message?: string
}

export function useImportSie() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ sie, companyId, source }: { sie: string; companyId: string; source?: string }): Promise<ImportResult> => {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Ingen inloggad session')
      const res = await fetch('/api/fortnox-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ sie, companyId, source }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Import misslyckades')
      return json
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fortnox-postings'] }),
  })
}

// ---- Reconcile ("Synka status"): flag vouchers deleted in Fortnox ----
export function useReconcileFortnox() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (): Promise<{ reconciledAt: string; changed: { shop: string; voucher: string; businessDate: string }[] }> => {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Ingen inloggad session')
      const res = await fetch('/api/fortnox-sync?action=reconcile', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Synk misslyckades')
      return json
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fortnox-postings'] }),
  })
}
