import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { legacyContactFields, type VendorContact } from '../lib/vendorContacts'
import type { SplitRule } from '../lib/vendorSplit'
import type { DayExpect, VendorDayOverride } from '../lib/orderFlow'

export interface MetaItem { id: string; name: string; sort_order?: number; email?: string; phone?: string; contacts?: VendorContact[] | null; hide_unit?: boolean; use_chefsculinar?: boolean; split_rules?: SplitRule[] | null; send_weekday?: string | null; send_weekend?: string | null; send_changed_at?: string | null; last_weekday?: string | null; last_weekend?: string | null; extra_minutes?: number | null; remind_staff?: boolean; day_overrides?: VendorDayOverride[] | null; created_at: string }
type MetaTable = 'vendors' | 'categories' | 'units'

function useMetaList(table: MetaTable) {
  return useQuery({
    queryKey: [table],
    queryFn: async (): Promise<MetaItem[]> => {
      // Leverantörerna läses med sina avvikande dagar (vendor_day_overrides, migration 057)
      let q = supabase.from(table).select(table === 'vendors' ? '*, day_overrides:vendor_day_overrides(id,day,send_time,last_time,expect,note,updated_at)' : '*')
      if (table === 'vendors') q = q.order('sort_order')
      q = q.order('name')
      const { data, error } = await q
      if (error) return [] // table may not exist yet — graceful degradation
      return data as unknown as MetaItem[]
    },
  })
}

function useCreateMeta(table: MetaTable) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (name: string) => {
      const { data, error } = await supabase.from(table).insert({ name }).select().single()
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [table] }),
  })
}

function useDeleteMeta(table: MetaTable) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from(table).delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [table] }),
  })
}

export function useVendors() { return useMetaList('vendors') }
export function useCreateVendor() { return useCreateMeta('vendors') }
export function useDeleteVendor() { return useDeleteMeta('vendors') }

export function useUpdateVendor() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...fields }: { id: string; contacts?: VendorContact[]; hide_unit?: boolean; use_chefsculinar?: boolean; split_rules?: SplitRule[]; send_weekday?: string | null; send_weekend?: string | null; last_weekday?: string | null; last_weekend?: string | null; extra_minutes?: number | null; remind_staff?: boolean }) => {
      // email/phone-kolumnerna speglar första kontakten av varje typ — telegram-boten läser dem
      const payload = fields.contacts ? { ...fields, ...legacyContactFields(fields.contacts) } : fields
      const { error } = await supabase.from('vendors').update(payload).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vendors'] }),
  })
}

/** Spara en avvikande dag för en leverantör (en rad per leverantör och dag). */
export function useSaveVendorDay() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (row: { vendor_id: string; day: string; send_time: string | null; last_time: string | null; expect: DayExpect; note: string | null }) => {
      const { error } = await supabase.from('vendor_day_overrides').upsert(row, { onConflict: 'vendor_id,day' })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vendors'] }),
  })
}

export function useDeleteVendorDay() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('vendor_day_overrides').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vendors'] }),
  })
}

export function useReorderVendors() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (orderedIds: string[]) => {
      await Promise.all(
        orderedIds.map((id, idx) => supabase.from('vendors').update({ sort_order: idx }).eq('id', id))
      )
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vendors'] }),
  })
}

function useRenameMeta(table: MetaTable) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const { error } = await supabase.from(table).update({ name }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [table] }),
  })
}

export function useCategories() { return useMetaList('categories') }
export function useCreateCategory() { return useCreateMeta('categories') }
export function useDeleteCategory() { return useDeleteMeta('categories') }
export function useRenameCategory() { return useRenameMeta('categories') }

export function useUnits() { return useMetaList('units') }
export function useCreateUnit() { return useCreateMeta('units') }
export function useDeleteUnit() { return useDeleteMeta('units') }
export function useRenameUnit() { return useRenameMeta('units') }

export function useRenameVendor() { return useRenameMeta('vendors') }
