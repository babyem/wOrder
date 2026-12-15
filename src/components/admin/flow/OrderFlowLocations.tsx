import { useMemo, useState } from 'react'
import { ChevronDown, Plus } from 'lucide-react'
import toast from 'react-hot-toast'
import Collapse from '../../ui/Collapse'
import SmoothSwap from '../../ui/SmoothSwap'
import { useLocations } from '../../../hooks/useLocations'
import { useAdminEmployees } from '../../../hooks/useAdminData'
import { useVendors } from '../../../hooks/useMetadata'
import { useSchemaRestaurants, type SchemaRestaurant } from '../../../plugins/schema/useRestaurants'
import { schemaSupabase } from '../../../plugins/schema/schemaClient'
import {
  useExpectationConfigs, useLocationFlowSettings, useLocationOrderers, useOrderActivity,
  useSaveExpectationConfig, useSaveLocationFlowSetting, type LocationFlowSetting,
} from '../../../hooks/useOrderFlow'
import {
  MONDAY_FIRST, WEEKDAY_SHORT, formatWeekdays, matchRestaurant, stockholmDay, weekdayOf, weekdayStats,
  type ExpectationConfig, type ExpectMode, type WeekdayStat,
} from '../../../lib/orderFlow'
import type { EmployeeWithLocations, Location } from '../../../types'

// Settings → Beställningsflöde → Butiker: per butik ansvarig, reserv och koppling till
// Schema-appen, och per leverantör när beställningen väntas (vid behov, fasta dagar, aldrig).
// Allt sparas direkt. Utan inställning gäller historiken som i fas 1.

const errMsg = (err: unknown) => (err instanceof Error ? err.message : 'Kunde inte spara')
const firstName = (name: string | null | undefined) => (name ?? '').split(' ')[0]
const pairKey = (locationId: string, vendor: string) => `${locationId}|${vendor}`

const selectCls = 'w-full h-10 [@media(hover:none)]:h-11 px-3 rounded-xl border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-base sm:text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50'
const labelCls = 'block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1'

const MODES: { value: ExpectMode; label: string }[] = [
  { value: 'auto', label: 'Vid behov' },
  { value: 'fixed', label: 'Fasta dagar' },
  { value: 'off', label: 'Aldrig' },
]

const emptySetting = (locationId: string): LocationFlowSetting =>
  ({ locationId, responsibleId: null, reserveId: null, schemaMode: 'auto', schemaRestaurantId: null })

const emptyConfig = (locationId: string, vendor: string): ExpectationConfig =>
  ({ locationId, vendor, mode: 'auto', weekdays: [], responsibleId: null, reserveId: null })

const worksAt = (e: EmployeeWithLocations, locationId: string) =>
  e.location_id === locationId || e.employee_locations?.some(l => l.location_id === locationId)

export default function OrderFlowLocations() {
  const { data: locations } = useLocations()
  const { data: employees } = useAdminEmployees()
  const { data: vendors } = useVendors()
  const { data: settings } = useLocationFlowSettings()
  const { data: configs } = useExpectationConfigs()
  const { data: activity } = useOrderActivity()
  const { data: orderers } = useLocationOrderers()
  const restaurants = useSchemaRestaurants()
  const [open, setOpen] = useState<string | null>(null)

  const today = stockholmDay(new Date())
  const stats = useMemo(() => weekdayStats(activity ?? [], today), [activity, today])

  if (!locations) return null

  return (
    <div className="divide-y divide-slate-200 dark:divide-zinc-800">
      {locations.map(loc => (
        <LocationRow
          key={loc.id}
          location={loc}
          setting={settings?.get(loc.id) ?? emptySetting(loc.id)}
          configs={(configs ?? []).filter(c => c.locationId === loc.id)}
          stats={stats}
          regulars={orderers?.get(loc.id) ?? []}
          employees={employees ?? []}
          restaurants={schemaSupabase ? restaurants.data ?? null : null}
          vendorNames={(vendors ?? []).map(v => v.name)}
          today={today}
          open={open === loc.id}
          onToggle={() => setOpen(o => (o === loc.id ? null : loc.id))}
        />
      ))}
    </div>
  )
}

interface LocationRowProps {
  location: Location
  setting: LocationFlowSetting
  configs: ExpectationConfig[]
  stats: Map<string, WeekdayStat[]>
  regulars: string[]
  employees: EmployeeWithLocations[]
  /** null = Schema-appen är inte kopplad */
  restaurants: SchemaRestaurant[] | null
  vendorNames: string[]
  today: string
  open: boolean
  onToggle: () => void
}

function LocationRow({ location, setting, configs, stats, regulars, employees, restaurants, vendorNames, today, open, onToggle }: LocationRowProps) {
  const save = useSaveLocationFlowSetting()
  const [added, setAdded] = useState<string[]>([])
  const nameOf = (id: string | null) => employees.find(e => e.id === id)?.name ?? null

  const update = (patch: Partial<LocationFlowSetting>) => {
    const next = { ...setting, ...patch }
    if (next.responsibleId && next.responsibleId === next.reserveId) {
      toast.error('Ansvarig och reserv måste vara olika personer.')
      return
    }
    save.mutate(next, { onError: err => toast.error(errMsg(err)) })
  }

  const configFor = (vendor: string) => configs.find(c => c.vendor === vendor)
  const autoDays = (vendor: string) => (stats.get(pairKey(location.id, vendor)) ?? []).filter(s => s.expected).map(s => s.weekday)
  const daysFor = (vendor: string) => {
    const c = configFor(vendor)
    if (c?.mode === 'off') return []
    if (c?.mode === 'fixed') return c.weekdays
    return autoDays(vendor)
  }

  // Leverantörer med historik här, inställda eller nyss tillagda. Flest beställningar först;
  // ordningen följer historiken och inte inställningen, så raderna står still när man ändrar.
  const vendors = useMemo(() => {
    const names = new Set<string>(added)
    const prefix = `${location.id}|`
    for (const key of stats.keys()) if (key.startsWith(prefix)) names.add(key.slice(prefix.length))
    for (const c of configs) names.add(c.vendor)
    const total = (v: string) => (stats.get(pairKey(location.id, v)) ?? []).reduce((n, s) => n + s.hits, 0)
    return [...names].sort((a, b) => total(b) - total(a) || a.localeCompare(b, 'sv'))
  }, [added, stats, configs, location.id])

  const responsible = nameOf(setting.responsibleId)
  const reserve = nameOf(setting.reserveId)
  const matched = restaurants ? matchRestaurant(location.name, restaurants) : null
  const schemaName = setting.schemaMode === 'none' ? null
    : setting.schemaMode === 'manual' ? restaurants?.find(r => r.id === setting.schemaRestaurantId)?.name ?? null
    : matched?.name ?? null

  const expectedSummary = vendors
    .map(v => ({ v, days: daysFor(v), fixed: configFor(v)?.mode === 'fixed' }))
    .filter(x => x.days.length > 0)
  const summary = [
    responsible ? `Ansvarig: ${firstName(responsible)}` : regulars[0] ? `Beställer oftast: ${firstName(regulars[0])}` : 'Ingen ansvarig',
    reserve && `reserv: ${firstName(reserve)}`,
    restaurants && (schemaName ? `schema: ${schemaName}` : 'inte i schemat'),
  ].filter(Boolean).join(' · ')

  const scheduleValue = setting.schemaMode === 'manual' ? `r:${setting.schemaRestaurantId}` : setting.schemaMode
  const onSchema = (value: string) => {
    if (value === 'auto' || value === 'none') update({ schemaMode: value, schemaRestaurantId: null })
    else update({ schemaMode: 'manual', schemaRestaurantId: value.slice(2) })
  }

  const addable = vendorNames.filter(v => !vendors.includes(v)).sort((a, b) => a.localeCompare(b, 'sv'))

  return (
    <div className={`transition-colors duration-300 ${open ? 'bg-slate-50 dark:bg-zinc-800/40' : ''}`}>
      <button onClick={onToggle} aria-expanded={open}
        className="w-full flex items-center gap-3 px-4 sm:px-5 py-3 min-h-[60px] text-left hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{location.name}</p>
          <p className="text-sm text-slate-600 dark:text-zinc-300 truncate">{summary}</p>
          {expectedSummary.length > 0 && (
            <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
              {expectedSummary.map(x => `${x.v} ${formatWeekdays(x.days)}${x.fixed ? '' : '*'}`).join(' · ')}
            </p>
          )}
        </div>
        <ChevronDown size={18} className={`shrink-0 text-slate-500 dark:text-zinc-400 transition-transform duration-300 ease-smooth ${open ? 'rotate-180' : ''}`} />
      </button>

      <Collapse open={open}>
        <div className="px-4 sm:px-5 pb-5 space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <PersonSelect
              label="Ansvarig"
              value={setting.responsibleId}
              onChange={id => update({ responsibleId: id })}
              employees={employees}
              location={location}
              emptyLabel={regulars[0] ? `${firstName(regulars[0])} (beställer oftast)` : 'Ingen vald'}
            />
            <PersonSelect
              label="Reserv"
              value={setting.reserveId}
              onChange={id => update({ reserveId: id })}
              employees={employees}
              location={location}
              emptyLabel={setting.responsibleId ? 'Ingen' : regulars[1] ? `${firstName(regulars[1])} (näst oftast)` : 'Ingen vald'}
            />
            <div>
              <label className={labelCls} htmlFor={`schema-${location.id}`}>Schema-appen</label>
              {restaurants ? (
                <select id={`schema-${location.id}`} className={selectCls} value={scheduleValue} onChange={e => onSchema(e.target.value)} disabled={save.isPending}>
                  <option value="auto">Automatiskt{matched ? ` (${matched.name})` : ' (ingen träff)'}</option>
                  {restaurants.map(r => <option key={r.id} value={`r:${r.id}`}>{r.name}</option>)}
                  <option value="none">Finns inte i schemat</option>
                </select>
              ) : (
                <p className="text-sm text-slate-600 dark:text-zinc-300 py-2">Schema-appen är inte kopplad</p>
              )}
            </div>
          </div>
          <p className="text-xs text-slate-600 dark:text-zinc-300">
            Ansvarig beställer när hen jobbar enligt schemat, annars reserven. Jobbar ingen av dem: den med längst pass i butiken.
          </p>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-600 dark:text-zinc-300">Leverantörer</p>
            {vendors.length === 0 && (
              <p className="text-sm text-slate-600 dark:text-zinc-300">Inga beställningar de senaste 12 veckorna.</p>
            )}
            {vendors.map(v => (
              <VendorRow
                key={v}
                location={location}
                config={configFor(v) ?? emptyConfig(location.id, v)}
                stats={stats.get(pairKey(location.id, v)) ?? []}
                employees={employees}
                today={today}
              />
            ))}
            {addable.length > 0 && (
              <div className="flex items-center gap-2 pt-1">
                <Plus size={16} className="text-slate-500 dark:text-zinc-400" aria-hidden />
                <select aria-label={`Lägg till leverantör för ${location.name}`} className={`${selectCls} sm:w-64`} value=""
                  onChange={e => e.target.value && setAdded(a => [...a, e.target.value])}>
                  <option value="">Lägg till leverantör…</option>
                  {addable.map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              </div>
            )}
            <p className="text-xs text-slate-500 dark:text-zinc-400">* vid behov: dagarna räknas ur de senaste 12 veckorna.</p>
          </div>
        </div>
      </Collapse>
    </div>
  )
}

interface VendorRowProps {
  location: Location
  config: ExpectationConfig
  stats: WeekdayStat[]
  employees: EmployeeWithLocations[]
  today: string
}

function VendorRow({ location, config, stats, employees, today }: VendorRowProps) {
  const save = useSaveExpectationConfig()
  const [ownPeople, setOwnPeople] = useState(!!(config.responsibleId || config.reserveId))
  const autoDays = stats.filter(s => s.expected).map(s => s.weekday)
  const withHits = stats.filter(s => s.hits > 0)

  const update = (patch: Partial<ExpectationConfig>) => {
    const next = { ...config, ...patch }
    if (next.mode === 'fixed' && next.weekdays.length === 0) {
      toast.error('Välj minst en veckodag.')
      return
    }
    if (next.responsibleId && next.responsibleId === next.reserveId) {
      toast.error('Ansvarig och reserv måste vara olika personer.')
      return
    }
    save.mutate(next, { onError: err => toast.error(errMsg(err)) })
  }

  const setMode = (mode: ExpectMode) => {
    if (mode === config.mode) return
    // Fasta dagar börjar från de dagar historiken redan visar
    const weekdays = mode === 'fixed'
      ? (config.weekdays.length ? config.weekdays : autoDays.length ? autoDays : [weekdayOf(today)])
      : config.weekdays
    update({ mode, weekdays })
  }

  const toggleDay = (d: number) => {
    const weekdays = config.weekdays.includes(d) ? config.weekdays.filter(x => x !== d) : [...config.weekdays, d]
    update({ weekdays })
  }

  return (
    <div className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 min-w-[8rem] text-sm font-semibold text-slate-900 dark:text-zinc-100">{config.vendor}</p>
        <div role="group" aria-label={`När ${config.vendor} väntas`} className="flex gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-zinc-800">
          {MODES.map(m => (
            <button key={m.value} aria-pressed={config.mode === m.value} onClick={() => setMode(m.value)}
              className={`h-8 [@media(hover:none)]:h-10 px-3 rounded-lg text-xs font-semibold transition-colors ${config.mode === m.value
                ? 'bg-white dark:bg-zinc-950 text-indigo-700 dark:text-indigo-300 shadow-sm ring-1 ring-indigo-200 dark:ring-indigo-800'
                : 'text-slate-700 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-100'}`}>
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <SmoothSwap id={config.mode}>
      {config.mode === 'auto' && (
        <p className="text-xs text-slate-600 dark:text-zinc-400">
          {autoDays.length ? `Väntas ${formatWeekdays(autoDays)}.` : 'Väntas ingen dag just nu.'}
          {withHits.length > 0 && (
            <span className="text-slate-500 dark:text-zinc-400">
              {' '}Senaste veckorna: {withHits.map(s => `${WEEKDAY_SHORT[s.weekday]} ${s.hits} av ${s.observed}`).join(' · ')}
            </span>
          )}
        </p>
      )}
      {config.mode === 'fixed' && (
        <div role="group" aria-label={`Veckodagar för ${config.vendor}`} className="flex flex-wrap gap-1.5">
          {MONDAY_FIRST.map(d => {
            const on = config.weekdays.includes(d)
            return (
              <button key={d} aria-pressed={on} onClick={() => toggleDay(d)}
                className={`w-11 h-9 [@media(hover:none)]:h-10 rounded-lg text-xs font-semibold capitalize transition-colors ${on
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-300 dark:border-zinc-600 text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800'}`}>
                {WEEKDAY_SHORT[d]}
              </button>
            )
          })}
        </div>
      )}
      {config.mode === 'off' && (
        <p className="text-xs text-slate-600 dark:text-zinc-400">Väntas aldrig. Ordrar till {config.vendor} syns som vanligt.</p>
      )}
      </SmoothSwap>

      <SmoothSwap id={String(ownPeople)}>
      {ownPeople ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <PersonSelect label={`Ansvarig för ${config.vendor}`} value={config.responsibleId} onChange={id => update({ responsibleId: id })}
            employees={employees} location={location} emptyLabel="Som butiken" />
          <PersonSelect label={`Reserv för ${config.vendor}`} value={config.reserveId} onChange={id => update({ reserveId: id })}
            employees={employees} location={location} emptyLabel="Som butiken" />
        </div>
      ) : (
        <button onClick={() => setOwnPeople(true)}
          className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:underline py-2">
          Egen ansvarig för {config.vendor}
        </button>
      )}
      </SmoothSwap>
    </div>
  )
}

interface PersonSelectProps {
  label: string
  value: string | null
  onChange: (employeeId: string | null) => void
  employees: EmployeeWithLocations[]
  location: Location
  emptyLabel: string
}

// Personal på butiken först, sedan övriga aktiva. En vald person som inte längre är aktiv visas ändå.
function PersonSelect({ label, value, onChange, employees, location, emptyLabel }: PersonSelectProps) {
  const id = `person-${label}-${location.id}`.replace(/\s+/g, '-')
  const active = employees.filter(e => e.active || e.id === value)
  const here = active.filter(e => worksAt(e, location.id))
  const others = active.filter(e => !worksAt(e, location.id))
  return (
    <div>
      <label className={labelCls} htmlFor={id}>{label}</label>
      <select id={id} className={selectCls} value={value ?? ''} onChange={e => onChange(e.target.value || null)}>
        <option value="">{emptyLabel}</option>
        {here.length > 0 && (
          <optgroup label={`På ${location.name}`}>
            {here.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </optgroup>
        )}
        {others.length > 0 && (
          <optgroup label="Övriga">
            {others.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </optgroup>
        )}
      </select>
    </div>
  )
}
