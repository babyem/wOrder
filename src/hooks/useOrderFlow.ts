import { useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import {
  DEFAULT_FLOW_SETTINGS, resolveRestaurant, stockholmDay, addDays, orderedAhead, stockholmInstant,
  type ActivityRow, type DuplicateGroup, type DuplicatePlan, type ExpectationConfig, type ExpectMode,
  type FlowSettings, type ReminderLanguage, type SchemaMode, type ShiftInfo,
  type LastSend, type SendChannel, type LocationDayOverride, type LocationDeviation,
} from '../lib/orderFlow'
import { schemaSupabase } from '../plugins/schema/schemaClient'
import { stockholmDate, useRoster } from '../plugins/schema/useRoster'
import { useSchemaRestaurants } from '../plugins/schema/useRestaurants'
import type { Location } from '../types'

// Data till "Dagens flöde" på /admin/orders (migration 042). Allt faller tillbaka på
// tomma svar om migrationen saknas, så tavlan visar då bara det gamla utseendet.

export const FLOW_SETTINGS_KEY = ['order-automation-settings'] as const

interface SettingsRow {
  weekday_remind: string
  weekday_check: string
  weekday_send: string
  weekend_remind: string
  weekend_check: string
  weekend_send: string
  board_overview: boolean
  reminders_enabled: boolean
  auto_send: boolean
  dry_run: boolean
  sms_fallback?: boolean
  mac_sms?: boolean
  chefs_auto?: boolean
  reminder_text_sv?: string | null
  reminder_text_vi?: string | null
  times_changed_at?: string | null
}

const fromRow = (r: SettingsRow): FlowSettings => ({
  weekday: { remind: r.weekday_remind, check: r.weekday_check, send: r.weekday_send },
  weekend: { remind: r.weekend_remind, check: r.weekend_check, send: r.weekend_send },
  boardOverview: r.board_overview,
  remindersEnabled: r.reminders_enabled,
  autoSend: r.auto_send,
  dryRun: r.dry_run,
  smsFallback: r.sms_fallback ?? false,
  macSms: r.mac_sms ?? false,
  chefsAuto: r.chefs_auto ?? false,
  reminderTexts: { sv: r.reminder_text_sv ?? null, vi: r.reminder_text_vi ?? null },
})

const toRow = (s: Partial<FlowSettings>): Partial<SettingsRow> => ({
  ...(s.weekday && { weekday_remind: s.weekday.remind, weekday_check: s.weekday.check, weekday_send: s.weekday.send }),
  ...(s.weekend && { weekend_remind: s.weekend.remind, weekend_check: s.weekend.check, weekend_send: s.weekend.send }),
  ...(s.boardOverview !== undefined && { board_overview: s.boardOverview }),
  ...(s.remindersEnabled !== undefined && { reminders_enabled: s.remindersEnabled }),
  ...(s.autoSend !== undefined && { auto_send: s.autoSend }),
  ...(s.dryRun !== undefined && { dry_run: s.dryRun }),
  ...(s.smsFallback !== undefined && { sms_fallback: s.smsFallback }),
  ...(s.macSms !== undefined && { mac_sms: s.macSms }),
  ...(s.chefsAuto !== undefined && { chefs_auto: s.chefsAuto }),
  ...(s.reminderTexts && { reminder_text_sv: s.reminderTexts.sv, reminder_text_vi: s.reminderTexts.vi }),
  // Ändrade tider gäller i dag bara för steg vars tid inte har passerat (se dueReminderStep)
  ...((s.weekday || s.weekend) && { times_changed_at: new Date().toISOString() }),
})

export interface FlowSettingsResult {
  settings: FlowSettings
  /** När tiderna senast ändrades (avgör om dagens utskick hinner gälla, se vendorSendPhase) */
  timesChangedAt: string | null
  /** false = tabellen saknas (migration 042 inte körd) */
  available: boolean
}

export function useFlowSettings() {
  return useQuery({
    queryKey: FLOW_SETTINGS_KEY,
    queryFn: async (): Promise<FlowSettingsResult> => {
      const { data, error } = await supabase.from('order_automation_settings').select('*').eq('id', 1).maybeSingle()
      if (error || !data) return { settings: DEFAULT_FLOW_SETTINGS, timesChangedAt: null, available: false }
      const row = data as SettingsRow
      return { settings: fromRow(row), timesChangedAt: row.times_changed_at ?? null, available: true }
    },
    staleTime: 60_000,
  })
}

export function useUpdateFlowSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (patch: Partial<FlowSettings>) => {
      const { data, error } = await supabase
        .from('order_automation_settings')
        .update({ ...toRow(patch), updated_at: new Date().toISOString() })
        .eq('id', 1)
        .select('id')
      if (error) {
        if (error.code === '23514' && (patch.weekday || patch.weekend)) throw new Error('Tiderna måste ligga i ordning: påminnelse, sedan kontroll, sedan utskick.')
        throw error
      }
      if (!data?.length) throw new Error('Inställningarna kunde inte sparas — kör migration 042')
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: FLOW_SETTINGS_KEY }),
  })
}

/** Butik × leverantör × dag de senaste veckorna (för vilka leverantörer som väntas i dag). */
export function useOrderActivity(weeks = 12) {
  return useQuery({
    queryKey: ['order-activity', weeks],
    queryFn: async (): Promise<ActivityRow[]> => {
      const { data, error } = await supabase.rpc('order_activity', { p_weeks: weeks })
      if (error) return []
      return (data ?? []) as ActivityRow[]
    },
    staleTime: 10 * 60_000,
  })
}

/** Per butik: de som brukar beställa, flest ordrar först. */
export function useLocationOrderers(weeks = 12) {
  return useQuery({
    queryKey: ['location-orderers', weeks],
    queryFn: async (): Promise<Map<string, string[]>> => {
      const { data, error } = await supabase.rpc('location_orderers', { p_weeks: weeks })
      const m = new Map<string, string[]>()
      if (error) return m
      for (const r of (data ?? []) as { location_id: string; employee_name: string }[]) {
        m.set(r.location_id, [...(m.get(r.location_id) ?? []), r.employee_name])
      }
      return m
    },
    staleTime: 30 * 60_000,
  })
}

/** "Dölj i dag" på saknade leverantörer: 'locationId|vendor'. Nyckeln under vendor-gaps så att Dölj räknar om. */
export function useHiddenGapsToday() {
  const today = stockholmDay(new Date())
  return useQuery({
    queryKey: ['vendor-gaps', 'hidden', today],
    queryFn: async (): Promise<Set<string>> => {
      const { data, error } = await supabase.from('order_gap_dismissals').select('location_id, vendor').eq('day', today)
      if (error) return new Set()
      const hidden = new Set((data ?? []).map(r => `${r.location_id}|${r.vendor}`))
      // Beställt i förväg i går efter påminnelsen dagen före: saknas inte i dag (orderedAhead)
      const yesterday = addDays(today, -1)
      const { data: ahead } = await supabase.from('order_reminders').select('location_id, vendor').eq('step', 'ahead').eq('day', yesterday)
      if (ahead?.length) {
        const { data: orders } = await supabase.from('orders')
          .select('location_id, created_at, status, deleted_at, items:order_items(vendor_override, product:products(vendor))')
          .is('deleted_at', null)
          .in('location_id', [...new Set(ahead.map(r => r.location_id as string))])
          .gte('created_at', stockholmInstant(yesterday, '00:00').toISOString())
          .lt('created_at', stockholmInstant(today, '00:00').toISOString())
        type Row = Parameters<typeof orderedAhead>[1][number]
        for (const key of orderedAhead(ahead, (orders ?? []) as unknown as Row[], today)) hidden.add(key)
      }
      return hidden
    },
    refetchInterval: 60_000,
  })
}

/** Dubblettgrupper som fått "Behåll båda". Nyckeln börjar med 'orders' så realtime räknar om. */
export function useDuplicateDismissals() {
  return useQuery({
    queryKey: ['orders', 'duplicate-dismissals'],
    queryFn: async (): Promise<Set<string>> => {
      const since = new Date(Date.now() - 10 * 86_400_000).toISOString()
      const { data, error } = await supabase.from('order_duplicate_dismissals').select('group_key').gte('created_at', since)
      if (error) return new Set()
      return new Set((data ?? []).map(r => r.group_key as string))
    },
  })
}

export function useKeepDuplicates() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (group: DuplicateGroup) => {
      const { error } = await supabase.from('order_duplicate_dismissals').upsert({
        group_key: group.key,
        location_id: group.locationId,
        vendor: group.vendor,
        order_ids: group.orderIds,
      })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orders', 'duplicate-dismissals'] }),
  })
}

/** Kör en plan från planDuplicateRemove/planDuplicateMerge. Ordrar tas bort mjukt (papperskorgen). */
export function useResolveDuplicate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (plan: DuplicatePlan) => {
      for (const { id, quantity } of plan.quantityUpdates) {
        const { data, error } = await supabase.from('order_items').update({ quantity }).eq('id', id).select('id')
        if (error) throw error
        if (!data?.length) throw new Error('Kunde inte ändra antalet (behörighet)')
      }
      if (plan.inserts.length) {
        const { error } = await supabase.from('order_items').insert(plan.inserts)
        if (error) throw error
      }
      if (plan.deleteItemIds.length) {
        const { data, error } = await supabase.from('order_items').delete().in('id', plan.deleteItemIds).select('id')
        if (error) throw error
        if ((data?.length ?? 0) < plan.deleteItemIds.length) throw new Error('Kunde inte ta bort raderna (behörighet)')
      }
      if (plan.softDeleteOrderIds.length) {
        const { error } = await supabase.from('orders').update({ deleted_at: new Date().toISOString() }).in('id', plan.softDeleteOrderIds)
        if (error) throw error
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['orders'] })
      qc.invalidateQueries({ queryKey: ['deleted-orders'] })
    },
  })
}

// ── Fas 2: inställningar per butik och per butik × leverantör (migration 043) ──

export interface LocationFlowSetting {
  locationId: string
  responsibleId: string | null
  reserveId: string | null
  schemaMode: SchemaMode
  schemaRestaurantId: string | null
  /** Påminn dagen före när ansvarig är ledig i morgon (migration 059) */
  remindDayBefore: boolean
}

export const LOCATION_FLOW_KEY = ['order-location-settings'] as const
export const EXPECTATION_CONFIG_KEY = ['order-expectations'] as const

/** Ansvarig, reserv och schemakoppling per butik. Tom karta om migration 043 saknas. */
export function useLocationFlowSettings() {
  return useQuery({
    queryKey: LOCATION_FLOW_KEY,
    queryFn: async (): Promise<Map<string, LocationFlowSetting>> => {
      const { data, error } = await supabase
        .from('order_location_settings')
        .select('location_id, responsible_id, reserve_id, schema_mode, schema_restaurant_id, remind_day_before')
      const m = new Map<string, LocationFlowSetting>()
      if (error) return m
      for (const r of data ?? []) {
        m.set(r.location_id, {
          locationId: r.location_id,
          responsibleId: r.responsible_id,
          reserveId: r.reserve_id,
          schemaMode: r.schema_mode as SchemaMode,
          schemaRestaurantId: r.schema_restaurant_id,
          remindDayBefore: !!r.remind_day_before,
        })
      }
      return m
    },
    staleTime: 5 * 60_000,
  })
}

export function useSaveLocationFlowSetting() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (s: LocationFlowSetting) => {
      const { error } = await supabase.from('order_location_settings').upsert({
        location_id: s.locationId,
        responsible_id: s.responsibleId,
        reserve_id: s.reserveId,
        schema_mode: s.schemaMode,
        schema_restaurant_id: s.schemaMode === 'manual' ? s.schemaRestaurantId : null,
        remind_day_before: s.remindDayBefore,
        updated_at: new Date().toISOString(),
      })
      if (error) {
        if (error.code === '23514') throw new Error('Ansvarig och reserv måste vara olika personer.')
        throw error
      }
    },
    // Visa ändringen direkt; hämtas om efteråt (och rullas tillbaka om det inte gick att spara)
    onMutate: async s => {
      await qc.cancelQueries({ queryKey: LOCATION_FLOW_KEY })
      const before = qc.getQueryData<Map<string, LocationFlowSetting>>(LOCATION_FLOW_KEY)
      qc.setQueryData(LOCATION_FLOW_KEY, new Map(before ?? []).set(s.locationId, s))
      return { before }
    },
    onError: (_err, _s, ctx) => { if (ctx?.before) qc.setQueryData(LOCATION_FLOW_KEY, ctx.before) },
    onSettled: () => qc.invalidateQueries({ queryKey: LOCATION_FLOW_KEY }),
  })
}

/** När varje leverantör väntas per butik (och eventuell egen ansvarig). Tom lista om migration 043 saknas. */
export function useExpectationConfigs() {
  return useQuery({
    queryKey: EXPECTATION_CONFIG_KEY,
    queryFn: async (): Promise<ExpectationConfig[]> => {
      const { data, error } = await supabase
        .from('order_expectations')
        .select('location_id, vendor, mode, weekdays, responsible_id, reserve_id')
      if (error) return []
      return (data ?? []).map(r => ({
        locationId: r.location_id,
        vendor: r.vendor,
        mode: r.mode as ExpectMode,
        weekdays: (r.weekdays ?? []) as number[],
        responsibleId: r.responsible_id,
        reserveId: r.reserve_id,
      }))
    },
    staleTime: 5 * 60_000,
  })
}

/** Sparar en rad. "Vid behov" utan egen ansvarig är standard, då tas raden bort. */
export function useSaveExpectationConfig() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (c: ExpectationConfig) => {
      if (c.mode === 'auto' && !c.responsibleId && !c.reserveId) {
        const { error } = await supabase.from('order_expectations').delete()
          .eq('location_id', c.locationId).eq('vendor', c.vendor)
        if (error) throw error
        return
      }
      const { error } = await supabase.from('order_expectations').upsert({
        location_id: c.locationId,
        vendor: c.vendor,
        mode: c.mode,
        weekdays: c.mode === 'fixed' ? [...new Set(c.weekdays)].sort() : [],
        responsible_id: c.responsibleId,
        reserve_id: c.reserveId,
        updated_at: new Date().toISOString(),
      })
      if (error) {
        if (error.code === '23514') throw new Error(c.mode === 'fixed' && !c.weekdays.length
          ? 'Välj minst en veckodag.'
          : 'Ansvarig och reserv måste vara olika personer.')
        throw error
      }
    },
    onMutate: async c => {
      await qc.cancelQueries({ queryKey: EXPECTATION_CONFIG_KEY })
      const before = qc.getQueryData<ExpectationConfig[]>(EXPECTATION_CONFIG_KEY)
      const rest = (before ?? []).filter(x => !(x.locationId === c.locationId && x.vendor === c.vendor))
      const isDefault = c.mode === 'auto' && !c.responsibleId && !c.reserveId
      qc.setQueryData(EXPECTATION_CONFIG_KEY, isDefault ? rest : [...rest, c])
      return { before }
    },
    onError: (_err, _c, ctx) => { if (ctx?.before) qc.setQueryData(EXPECTATION_CONFIG_KEY, ctx.before) },
    onSettled: () => qc.invalidateQueries({ queryKey: EXPECTATION_CONFIG_KEY }),
  })
}

/**
 * Dagens pass per butik från Schema-appen. null = butiken finns inte i schemat (eller schemat
 * är inte inläst), [] = ingen jobbar i dag. Kopplingen följer butikens inställning (auto = namn).
 */
export function useTodayShifts(locations: Location[], settings?: Map<string, LocationFlowSetting>): Map<string, ShiftInfo[] | null> {
  const roster = useRoster(stockholmDate(0))
  const restaurants = useSchemaRestaurants()
  return useMemo(() => {
    const m = new Map<string, ShiftInfo[] | null>()
    for (const loc of locations) {
      if (!schemaSupabase || !restaurants.data || !roster.data) { m.set(loc.id, null); continue }
      const s = settings?.get(loc.id)
      const r = resolveRestaurant(loc.name, restaurants.data, s?.schemaMode, s?.schemaRestaurantId)
      if (!r) { m.set(loc.id, null); continue }
      const group = roster.data.find(g => g.restaurantId === r.id)
      m.set(loc.id, (group?.rows ?? []).map(row => ({ name: row.name, start: row.start, end: row.end })))
    }
    return m
  }, [locations, restaurants.data, roster.data, settings])
}

// ── Påminnelser (fas 3, migration 044) ───────────────────────────────────────

export const REMINDER_LOG_KEY = ['order-reminders'] as const

export interface ReminderLogEntry {
  id: string
  day: string
  step: 'remind' | 'check' | 'manual' | 'ahead'
  location_id: string
  vendor: string
  employee_id: string | null
  recipient_name: string
  role: 'orderer' | 'responsible' | 'reserve'
  channel: 'push' | 'sms' | 'none'
  /** queued = SMS:et väntar på Macen (migration 050) */
  status: 'sent' | 'failed' | 'no_contact' | 'queued'
  error: string | null
  token: string
  sent_at: string
  opened_at: string | null
  sms_at: string | null
  sms_status: 'sent' | 'failed' | 'no_phone' | 'skipped' | 'queued' | null
  sms_error: string | null
}

/** Påminnelser till personalen, nyast först (för Logg). Tomt om migration 044 saknas. */
export function useReminderLog({ sinceHours, limit = 200, enabled = true }: { sinceHours?: number; limit?: number; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...REMINDER_LOG_KEY, sinceHours ?? 'all', limit],
    queryFn: async (): Promise<ReminderLogEntry[]> => {
      let q = supabase.from('order_reminders').select('*').order('sent_at', { ascending: false }).limit(limit)
      if (sinceHours) q = q.gte('sent_at', new Date(Date.now() - sinceHours * 3_600_000).toISOString())
      const { data, error } = await q
      if (error) return []
      return (data ?? []) as ReminderLogEntry[]
    },
    enabled,
    refetchInterval: 60_000,
  })
}

/**
 * Dagens körda steg (order_flow_runs) och när de kördes: remind, check, send och 'send:<id>' för
 * leverantörer med egen tid.
 */
export function useFlowRunsToday() {
  const today = stockholmDay(new Date())
  return useQuery({
    queryKey: ['order-flow-runs', today],
    queryFn: async (): Promise<Map<string, string>> => {
      const { data, error } = await supabase.from('order_flow_runs').select('step, status, started_at').eq('day', today)
      if (error) return new Map()
      return new Map((data ?? []).filter(r => r.status === 'done').map(r => [r.step as string, r.started_at as string]))
    },
    refetchInterval: 60_000,
  })
}

export interface ReminderResult {
  recipient: string
  channel: 'push' | 'sms' | 'none'
  status: 'sent' | 'failed' | 'no_contact' | 'already_sent' | 'queued'
  smsStatus: 'sent' | 'failed' | 'no_phone' | 'skipped' | 'queued' | null
  error: string | null
  push: boolean
  phone: boolean
  /** Personen hade fått ett SMS om Macen varit på */
  macOff: boolean
  /** När status är queued: påminnelsens rader i order_reminders (se followReminderSms) */
  token?: string
}

/**
 * Följer ett SMS som väntar på Macen: den hämtar från kön var tionde sekund. null = inget svar
 * inom `timeoutMs`; servern tar då hand om det (macSmsFollowUp).
 */
export async function followReminderSms(token: string, timeoutMs = 40_000): Promise<{ status: 'sent' | 'failed'; error: string | null } | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1500))
    const { data } = await supabase.from('order_reminders').select('status, sms_error').eq('token', token).limit(1).maybeSingle()
    if (data?.status === 'sent' || data?.status === 'failed') return { status: data.status, error: data.sms_error }
  }
  return null
}

/** "Påminn nu": skickar direkt via servern (SMS från Macen om den är på, annars push). */
export function useSendReminder() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { locationId: string; vendor: string; recipient: string | null; text: string }): Promise<ReminderResult> => {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/order-remind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
        body: JSON.stringify(v),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json) throw new Error(json?.error ?? `Servern svarade ${res.status}`)
      return json as ReminderResult
    },
    onSettled: () => qc.invalidateQueries({ queryKey: REMINDER_LOG_KEY }),
  })
}

export const EMPLOYEE_CONTACTS_KEY = ['employee-contacts'] as const

interface EmployeeContactRow { employee_id: string; phone: string | null; language: ReminderLanguage }

const phonesOf = (rows: EmployeeContactRow[]) =>
  new Map(rows.flatMap(r => (r.phone ? [[r.employee_id, r.phone] as const] : [])))
const languagesOf = (rows: EmployeeContactRow[]) => new Map(rows.map(r => [r.employee_id, r.language] as const))

function useContactRows<T>(select: (rows: EmployeeContactRow[]) => T) {
  return useQuery({
    queryKey: EMPLOYEE_CONTACTS_KEY,
    queryFn: async (): Promise<EmployeeContactRow[]> => {
      const { data, error } = await supabase.from('employee_contacts').select('employee_id, phone, language')
      return error ? [] : (data as EmployeeContactRow[])
    },
    select,
  })
}

/** Telefonnummer för SMS-påminnelser per anställd (bara backoffice ser dem). */
export const useEmployeeContacts = () => useContactRows(phonesOf)

/** Språket i påminnelserna per anställd. Saknas personen gäller svenska. */
export const useEmployeeLanguages = () => useContactRows(languagesOf)

export function useSaveEmployeeContact() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ employeeId, phone, language }: { employeeId: string; phone: string; language: ReminderLanguage }) => {
      const value = phone.trim()
      const { error } = value || language !== 'sv'
        ? await supabase.from('employee_contacts').upsert({ employee_id: employeeId, phone: value || null, language, updated_at: new Date().toISOString() })
        : await supabase.from('employee_contacts').delete().eq('employee_id', employeeId)
      if (error) throw error
    },
    onSettled: () => qc.invalidateQueries({ queryKey: EMPLOYEE_CONTACTS_KEY }),
  })
}

/** Antal mobiler med påminnelser påslagna per anställd. */
export function useStaffPushCounts() {
  return useQuery({
    queryKey: ['staff-push-counts'],
    queryFn: async (): Promise<Map<string, number>> => {
      const { data, error } = await supabase.from('staff_push_subscriptions').select('employee_id')
      const m = new Map<string, number>()
      if (error) return m
      for (const r of data ?? []) m.set(r.employee_id as string, (m.get(r.employee_id as string) ?? 0) + 1)
      return m
    },
  })
}

// ── Automatiskt utskick (fas 4) ──────────────────────────────────────────────

export interface AutoSendRow {
  id: string
  day: string
  order_id: string
  location_id: string | null
  vendor: string
  /** 'queued' = SMS:et väntar på att Macen ska skicka det */
  status: 'sending' | 'queued' | 'sent' | 'failed' | 'dry' | 'held'
  /** Saknas innan migration 047 (då alltid mail) */
  channel?: SendChannel
  reason: string | null
  contact_value: string | null
  subject: string | null
  body: string | null
  error: string | null
  created_at: string
  finished_at: string | null
}

export const AUTO_SENDS_KEY = ['order-auto-sends'] as const

/** Utskickets rader (order_auto_sends): i dag för tavlan, eller de senaste för Logg. */
export function useAutoSends({ sinceHours, enabled = true }: { sinceHours?: number; enabled?: boolean } = {}) {
  const today = stockholmDay(new Date())
  return useQuery({
    queryKey: [...AUTO_SENDS_KEY, sinceHours ?? today],
    queryFn: async (): Promise<AutoSendRow[]> => {
      let q = supabase.from('order_auto_sends').select('*').order('created_at', { ascending: false }).limit(500)
      q = sinceHours ? q.gte('created_at', new Date(Date.now() - sinceHours * 3600_000).toISOString()) : q.eq('day', today)
      const { data, error } = await q
      if (error) return [] // tabellen saknas innan migration 046
      return (data ?? []) as AutoSendRow[]
    },
    enabled,
    refetchInterval: 60_000,
  })
}

/** Hur varje leverantör senast fick en order för hand: avgör om den kan mailas automatiskt. */
export function useVendorLastSends() {
  return useQuery({
    queryKey: ['order-send-log', 'vendor-last-sends'],
    queryFn: async (): Promise<LastSend[]> => {
      const { data, error } = await supabase.rpc('vendor_last_sends')
      if (error) return []
      return (data ?? []) as LastSend[]
    },
    staleTime: 5 * 60_000,
  })
}

// ── SMS via Macen (migration 047) ────────────────────────────────────────────

export interface MacHelperStatus {
  /** Senaste gången Macen hämtade från SMS-kön (var 10:e sekund när den är på) */
  lastSeen: string | null
  version: number | null
  paired: boolean
}

/** Macen räknas som på om den hämtat från kön inom så här lång tid (samma som servern) */
export const MAC_ONLINE_MS = 120_000

export const macIsOnline = (s: MacHelperStatus | null | undefined, now = Date.now()): boolean =>
  !!s?.paired && !!s.lastSeen && now - new Date(s.lastSeen).getTime() < MAC_ONLINE_MS

const MAC_STATUS_KEY = ['mac-helper-status'] as const

export function useMacHelperStatus({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: MAC_STATUS_KEY,
    queryFn: async (): Promise<MacHelperStatus | null> => {
      const { data, error } = await supabase.rpc('mac_helper_status')
      if (error) return null // funktionen saknas innan migration 047
      const row = (Array.isArray(data) ? data[0] : data) as { last_seen: string | null; version: number | null; has_token: boolean } | undefined
      return row ? { lastSeen: row.last_seen, version: row.version, paired: row.has_token } : null
    },
    enabled,
    refetchInterval: 30_000,
  })
}

/** Sparar Macens nyckel (bara hashen) så att den får hämta SMS-kön. Ersätter en tidigare koppling. */
export function usePairMacHelper() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (tokenHash: string) => {
      const { error } = await supabase.rpc('mac_helper_pair', { p_token_hash: tokenHash })
      if (error) throw error
    },
    onSettled: () => qc.invalidateQueries({ queryKey: MAC_STATUS_KEY }),
  })
}

export function useUnpairMacHelper() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('mac_helper_unpair')
      if (error) throw error
    },
    onSettled: () => qc.invalidateQueries({ queryKey: MAC_STATUS_KEY }),
  })
}

// ── Avvikande dagar per butik och leverantör (migration 058) ─────────────────

const DAY_OVERRIDES_KEY = ['order-day-overrides']

/** Avvikande dagar från i går och framåt (gårdagens tid avgör var dagens utskick börjar). */
export function useDayOverrides() {
  const from = addDays(stockholmDay(new Date()), -1)
  return useQuery({
    queryKey: [...DAY_OVERRIDES_KEY, from],
    queryFn: async (): Promise<LocationDayOverride[]> => {
      const { data, error } = await supabase.from('order_day_overrides')
        .select('id, location_id, vendor, day, kind, order_by, updated_at').gte('day', from).order('day')
      if (error) return []
      return (data ?? []) as LocationDayOverride[]
    },
    staleTime: 5 * 60_000,
  })
}

/** Sparar en avvikande dag (en rad per butik, leverantör och dag). */
export function useSaveDayOverride() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (o: Pick<LocationDayOverride, 'location_id' | 'vendor' | 'day' | 'kind' | 'order_by'>) => {
      const { error } = await supabase.from('order_day_overrides')
        .upsert({ ...o, order_by: o.kind === 'order' ? o.order_by : null }, { onConflict: 'location_id,vendor,day' })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: DAY_OVERRIDES_KEY }),
  })
}

export function useDeleteDayOverride() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('order_day_overrides').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: DAY_OVERRIDES_KEY }),
  })
}

// ── Avvikande dagar för hela verksamheter (migration 060) ────────────────────

const DEVIATIONS_KEY = ['location-deviations']

/** Avvikande dagar som inte är slut än, och gårdagens (se useDayOverrides). */
export function useLocationDeviations() {
  const from = addDays(stockholmDay(new Date()), -1)
  return useQuery({
    queryKey: [...DEVIATIONS_KEY, from],
    queryFn: async (): Promise<LocationDeviation[]> => {
      const { data, error } = await supabase.from('location_deviations')
        .select('id, location_ids, from_day, to_day, kind, order_by, order_before, updated_at').gte('to_day', from).order('from_day')
      if (error) throw error
      return (data ?? []) as LocationDeviation[]
    },
    staleTime: 5 * 60_000,
  })
}

/** Ny (utan id) eller ändrad avvikande dag. Ett id som inte längre finns läggs tillbaka (Ångra). */
export function useSaveLocationDeviation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ updated_at: _touched, ...d }: LocationDeviation) => {
      const { error } = await supabase.from('location_deviations').upsert(d)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: DEVIATIONS_KEY }),
  })
}

export function useDeleteLocationDeviation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('location_deviations').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: DEVIATIONS_KEY }),
  })
}
