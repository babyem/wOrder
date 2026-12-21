import { useMemo, useState } from 'react'
import { ChevronDown, Play, Plus, X } from 'lucide-react'
import toast from 'react-hot-toast'
import Collapse from '../../ui/Collapse'
import FlowExampleModal from './FlowExampleModal'
import { useLocations } from '../../../hooks/useLocations'
import { useAdminEmployees } from '../../../hooks/useAdminData'
import { useVendors } from '../../../hooks/useMetadata'
import { useSchemaRestaurants, type SchemaRestaurant } from '../../../plugins/schema/useRestaurants'
import { schemaSupabase } from '../../../plugins/schema/schemaClient'
import {
  useDayOverrides, useDeleteDayOverride, useExpectationConfigs, useLocationDeviations, useLocationFlowSettings, useLocationOrderers,
  useOrderActivity, useSaveDayOverride, useSaveExpectationConfig, useSaveLocationFlowSetting, type LocationFlowSetting,
} from '../../../hooks/useOrderFlow'
import {
  AHEAD_REMINDER_TEXTS, MONDAY_FIRST, WEEKDAY_SHORT, addDays, locationOverrideText, matchRestaurant, responsibleFor, stockholmDay, weekdayStats,
  type ExpectationConfig, type FlowSettings, type LocationDayOverride, type LocationDeviation, type WeekdayStat,
} from '../../../lib/orderFlow'
import { dayMonth, deviationTag, firstDayOn, periodText } from '../../../lib/deviations'
import { deviationTagCls } from './OrderFlowDeviations'
import { shortDay, type FlowExampleInput } from '../../../lib/flowExample'
import type { EmployeeWithLocations, Location } from '../../../types'

// Settings → Beställningsflöde → Butiker. En rad per butik; öppen butik visar ansvarig och
// reserv, och per leverantör vilka veckodagar beställningen väntas samt avvikande dagar
// (order_day_overrides, migration 058). Allt sparas direkt.
//
// Veckodagarna: utan inställning räknas de ur historiken (ljusa dagar). Första trycket på en
// dag gör dem till valda dagar, och utan någon dag väntas leverantören aldrig.

const errMsg = (err: unknown) => (err instanceof Error ? err.message : 'Kunde inte spara')
const firstName = (name: string | null | undefined) => (name ?? '').split(' ')[0]
const pairKey = (locationId: string, vendor: string) => `${locationId}|${vendor}`

const selectCls = 'w-full h-11 sm:h-10 px-3 rounded-xl border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-base sm:text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50'
const labelCls = 'block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1'
const hintCls = 'text-xs text-slate-500 dark:text-zinc-400'
const linkCls = 'text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:underline py-2'
const smallBtnCls = 'h-11 sm:h-10 px-4 inline-flex items-center justify-center gap-1.5 rounded-xl text-sm font-semibold transition-colors disabled:opacity-40'

const emptySetting = (locationId: string): LocationFlowSetting =>
  ({ locationId, responsibleId: null, reserveId: null, schemaMode: 'auto', schemaRestaurantId: null, remindDayBefore: false })

const emptyConfig = (locationId: string, vendor: string): ExpectationConfig =>
  ({ locationId, vendor, mode: 'auto', weekdays: [], responsibleId: null, reserveId: null })

const worksAt = (e: EmployeeWithLocations, locationId: string) =>
  e.location_id === locationId || e.employee_locations?.some(l => l.location_id === locationId)

export default function OrderFlowLocations({ settings }: { settings: FlowSettings }) {
  const { data: locations } = useLocations()
  const { data: employees } = useAdminEmployees()
  const { data: vendors } = useVendors()
  const { data: locSettings } = useLocationFlowSettings()
  const { data: configs } = useExpectationConfigs()
  const { data: activity } = useOrderActivity()
  const { data: orderers } = useLocationOrderers()
  const { data: overrides } = useDayOverrides()
  const { data: deviations } = useLocationDeviations()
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
          flowSettings={settings}
          setting={locSettings?.get(loc.id) ?? emptySetting(loc.id)}
          configs={(configs ?? []).filter(c => c.locationId === loc.id)}
          overrides={(overrides ?? []).filter(o => o.location_id === loc.id && o.day >= today)}
          deviations={(deviations ?? []).filter(d => d.to_day >= today && d.location_ids.includes(loc.id))}
          stats={stats}
          regulars={orderers?.get(loc.id) ?? []}
          employees={employees ?? []}
          restaurants={schemaSupabase ? restaurants.data ?? null : null}
          vendorList={vendors ?? []}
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
  flowSettings: FlowSettings
  setting: LocationFlowSetting
  configs: ExpectationConfig[]
  /** Butikens kommande avvikande dagar */
  overrides: LocationDayOverride[]
  /** Butikens kommande dagar från "Avvikande dagar" (hela verksamheten) */
  deviations: LocationDeviation[]
  stats: Map<string, WeekdayStat[]>
  regulars: string[]
  employees: EmployeeWithLocations[]
  /** null = Schema-appen är inte kopplad */
  restaurants: SchemaRestaurant[] | null
  vendorList: NonNullable<ReturnType<typeof useVendors>['data']>
  today: string
  open: boolean
  onToggle: () => void
}

function LocationRow({
  location, flowSettings, setting, configs, overrides, deviations, stats, regulars, employees, restaurants, vendorList, today, open, onToggle,
}: LocationRowProps) {
  const save = useSaveLocationFlowSetting()
  const [added, setAdded] = useState<string[]>([])
  const [more, setMore] = useState(false)
  const [example, setExample] = useState(false)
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

  // Leverantörer med historik här, inställda, med en avvikande dag eller nyss tillagda. Flest
  // beställningar först; ordningen följer historiken, så raderna står still när man ändrar.
  const vendors = useMemo(() => {
    const names = new Set<string>(added)
    const prefix = `${location.id}|`
    for (const key of stats.keys()) if (key.startsWith(prefix)) names.add(key.slice(prefix.length))
    for (const c of configs) names.add(c.vendor)
    for (const o of overrides) names.add(o.vendor)
    const total = (v: string) => (stats.get(pairKey(location.id, v)) ?? []).reduce((n, s) => n + s.hits, 0)
    return [...names].sort((a, b) => total(b) - total(a) || a.localeCompare(b, 'sv'))
  }, [added, stats, configs, overrides, location.id])

  const responsible = nameOf(setting.responsibleId)
  const reserve = nameOf(setting.reserveId)
  const matched = restaurants ? matchRestaurant(location.name, restaurants) : null

  const summary = [
    responsible ? `Ansvarig: ${firstName(responsible)}` : regulars[0] ? `Beställer oftast: ${firstName(regulars[0])}` : 'Ingen ansvarig',
    reserve && `reserv: ${firstName(reserve)}`,
    setting.remindDayBefore && 'påminn dagen före',
  ].filter(Boolean).join(' · ')
  const expected = vendors.filter(v => daysFor(v).length > 0)

  const scheduleValue = setting.schemaMode === 'manual' ? `r:${setting.schemaRestaurantId}` : setting.schemaMode
  const onSchema = (value: string) => {
    if (value === 'auto' || value === 'none') update({ schemaMode: value, schemaRestaurantId: null })
    else update({ schemaMode: 'manual', schemaRestaurantId: value.slice(2) })
  }

  const addable = vendorList.map(v => v.name).filter(v => !vendors.includes(v)).sort((a, b) => a.localeCompare(b, 'sv'))

  // Underlaget till "Visa exempel": samma inställningar som flödet läser
  const exampleInput = (vendor: string): FlowExampleInput => {
    const c = configFor(vendor)
    const people = responsibleFor(setting, c, id => nameOf(id))
    const own = overrides.filter(o => o.vendor === vendor)
    // Hela verksamhetens avvikande dagar, där de träffar en av leverantörens dagar
    const whole = deviations.flatMap((d): LocationDayOverride[] => {
      const day = firstDayOn(d, daysFor(vendor), today)
      if (!day || own.some(o => o.day === day)) return []
      return [{ location_id: location.id, vendor, day, kind: d.kind === 'closed' ? 'none' : 'order', order_by: d.order_by }]
    })
    return {
      settings: flowSettings,
      vendor: vendorList.find(v => v.name === vendor) ?? { name: vendor },
      locationName: location.name,
      responsible: people.responsible,
      reserve: people.reserve,
      regular: regulars[0] ?? null,
      days: daysFor(vendor),
      fixed: c?.mode === 'fixed',
      remindDayBefore: setting.remindDayBefore,
      overrides: [...own, ...whole],
      today,
    }
  }

  return (
    <div className={`transition-colors duration-300 ${open ? 'bg-slate-50 dark:bg-zinc-800/40' : ''}`}>
      <button onClick={onToggle} aria-expanded={open}
        className="w-full flex items-center gap-3 px-4 sm:px-5 py-3 min-h-[60px] text-left hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{location.name}</p>
          <p className="text-sm text-slate-600 dark:text-zinc-300 truncate">{summary}</p>
          {expected.length > 0 && <p className={`${hintCls} truncate`}>{expected.join(' · ')}</p>}
          {deviations.length > 0 && (
            <span className="mt-1.5 flex flex-wrap gap-1">
              {deviations.map(d => (
                <span key={d.id} title={periodText(d)} className={deviationTagCls(d.kind)}>
                  {deviationTag(d)} {dayMonth(d.from_day)}{d.to_day !== d.from_day && `–${dayMonth(d.to_day)}`}
                </span>
              ))}
            </span>
          )}
        </div>
        {overrides.length > 0 && (
          <span className="shrink-0 px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950 text-xs font-semibold text-amber-800 dark:text-amber-300">
            {overrides.length} {overrides.length === 1 ? 'avvikande dag' : 'avvikande dagar'}
          </span>
        )}
        <ChevronDown size={18} className={`shrink-0 text-slate-500 dark:text-zinc-400 transition-transform duration-300 ease-smooth ${open ? 'rotate-180' : ''}`} />
      </button>

      <Collapse open={open}>
        <div className="px-4 sm:px-5 pb-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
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
            <button onClick={() => setExample(true)} disabled={vendors.length === 0}
              className={`${smallBtnCls} border border-indigo-300 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900`}>
              <Play size={15} /> Visa exempel
            </button>
          </div>
          <p className={hintCls}>
            Ansvarig påminns när hen jobbar enligt schemat. Är hen ledig påminns bara reserven. Utan reserv påminns ingen, och du får en notis.
          </p>

          <div className="flex items-center gap-3 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2.5">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">Påminn dagen före</p>
              <p className={hintCls}>
                Är ansvarig ledig i morgon men jobbar i dag får hen ett meddelande i dag: "{AHEAD_REMINDER_TEXTS.sv.replace('{namn}', firstName(responsible) || 'Michelle').replace('{leverantör}', vendors[0] ?? 'Easy Asia')}"
              </p>
            </div>
            <button role="switch" aria-checked={setting.remindDayBefore} aria-label={`Påminn dagen före för ${location.name}: ${setting.remindDayBefore ? 'på' : 'av'}`}
              disabled={save.isPending} onClick={() => update({ remindDayBefore: !setting.remindDayBefore })}
              className={`relative w-12 h-8 rounded-full transition-colors disabled:opacity-50 shrink-0 ${setting.remindDayBefore ? 'bg-indigo-600' : 'bg-slate-400 dark:bg-zinc-600'}`}>
              <span className={`absolute top-1 w-6 h-6 rounded-full bg-white shadow transition-all ${setting.remindDayBefore ? 'left-5' : 'left-1'}`} />
            </button>
          </div>

          <div className="space-y-2">
            {vendors.length === 0 && (
              <p className="text-sm text-slate-600 dark:text-zinc-300">Inga beställningar de senaste 12 veckorna.</p>
            )}
            {vendors.map(v => (
              <VendorRow
                key={v}
                location={location}
                config={configFor(v) ?? emptyConfig(location.id, v)}
                autoDays={autoDays(v)}
                overrides={overrides.filter(o => o.vendor === v)}
                employees={employees}
                today={today}
                more={more}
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
            <p className={hintCls}>
              Mörk dag = vald av dig, beställningen väntas och personalen påminns. Ljus dag = räknad ur de senaste 12
              veckorna. Ingen dag = väntas aldrig.
            </p>
          </div>

          <div>
            <button onClick={() => setMore(m => !m)} aria-expanded={more} className={linkCls}>
              {more ? 'Visa mindre' : 'Visa mer'} · schema-koppling, egen ansvarig per leverantör
            </button>
            <Collapse open={more}>
              <div className="pt-1 sm:w-72">
                <label className={labelCls} htmlFor={`schema-${location.id}`}>Butiken i Schema-appen</label>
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
            </Collapse>
          </div>
        </div>
      </Collapse>

      <FlowExampleModal open={example} onClose={() => setExample(false)} locationName={location.name} vendors={vendors} inputFor={exampleInput} />
    </div>
  )
}

interface VendorRowProps {
  location: Location
  config: ExpectationConfig
  /** Dagarna historiken visar (gäller tills man väljer själv) */
  autoDays: number[]
  /** Parets kommande avvikande dagar */
  overrides: LocationDayOverride[]
  employees: EmployeeWithLocations[]
  today: string
  /** "Visa mer" är öppet: egen ansvarig och "följ historiken" */
  more: boolean
}

function VendorRow({ location, config, autoDays, overrides, employees, today, more }: VendorRowProps) {
  const save = useSaveExpectationConfig()
  const saveDay = useSaveDayOverride()
  const removeDay = useDeleteDayOverride()
  const [adding, setAdding] = useState(false)
  const [day, setDay] = useState(addDays(today, 1))
  const [kind, setKind] = useState<LocationDayOverride['kind']>('order')
  const [time, setTime] = useState('11:00')

  const auto = config.mode === 'auto'
  const days = config.mode === 'off' ? [] : auto ? autoDays : config.weekdays

  const update = (patch: Partial<ExpectationConfig>) => {
    const next = { ...config, ...patch }
    if (next.responsibleId && next.responsibleId === next.reserveId) {
      toast.error('Ansvarig och reserv måste vara olika personer.')
      return
    }
    save.mutate(next, { onError: err => toast.error(errMsg(err)) })
  }

  // Första trycket gör historikens dagar till valda dagar; utan någon dag väntas leverantören aldrig
  const toggleDay = (d: number) => {
    const weekdays = days.includes(d) ? days.filter(x => x !== d) : [...days, d]
    update({ mode: weekdays.length ? 'fixed' : 'off', weekdays })
  }

  const addDay = () => {
    if (day < today) return toast.error('Välj i dag eller en kommande dag.')
    if (kind === 'order' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return toast.error('Fyll i ett klockslag.')
    saveDay.mutate(
      { location_id: location.id, vendor: config.vendor, day, kind, order_by: kind === 'order' ? time : null },
      { onSuccess: () => setAdding(false), onError: err => toast.error(errMsg(err)) },
    )
  }

  return (
    <div className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="w-full sm:w-36 shrink-0 text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate">{config.vendor}</p>
        <div role="group" aria-label={`Veckodagar för ${config.vendor}`} className="flex flex-wrap gap-1">
          {MONDAY_FIRST.map(d => {
            const on = days.includes(d)
            return (
              <button key={d} aria-pressed={on} disabled={save.isPending} onClick={() => toggleDay(d)}
                title={on && auto ? 'Räknad ur historiken' : undefined}
                className={`w-11 h-10 sm:h-9 rounded-lg text-xs font-semibold transition-colors ${on
                  ? auto
                    ? 'bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200 ring-1 ring-inset ring-indigo-300 dark:ring-indigo-800'
                    : 'bg-indigo-600 text-white'
                  : 'border border-slate-300 dark:border-zinc-600 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800'}`}>
                {WEEKDAY_SHORT[d]}
              </button>
            )
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
          {overrides.map(o => (
            <span key={o.id ?? o.day} title={o.day}
              className="inline-flex items-center gap-1 min-h-[36px] pl-2.5 pr-1 rounded-full bg-amber-100 dark:bg-amber-950 border border-amber-300 dark:border-amber-800 text-xs font-semibold text-amber-900 dark:text-amber-200">
              {shortDay(o.day)} · {locationOverrideText(o)}
              <button onClick={() => o.id && removeDay.mutate(o.id, { onError: err => toast.error(errMsg(err)) })}
                disabled={removeDay.isPending} aria-label={`Ta bort avvikande dag ${o.day} för ${config.vendor}`}
                className="w-8 h-8 inline-flex items-center justify-center rounded-full hover:bg-amber-200 dark:hover:bg-amber-900">
                <X size={14} />
              </button>
            </span>
          ))}
          {!adding && (
            <button onClick={() => setAdding(true)}
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-full border border-dashed border-slate-400 dark:border-zinc-500 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:text-indigo-700 dark:hover:text-indigo-300 hover:border-indigo-400">
              <Plus size={13} /> Avvikande dag
            </button>
          )}
        </div>
      </div>

      <Collapse open={adding}>
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr_7rem] sm:items-end">
            <div>
              <label className={labelCls} htmlFor={`od-day-${location.id}-${config.vendor}`}>Dag</label>
              <input id={`od-day-${location.id}-${config.vendor}`} type="date" min={today} value={day} onChange={e => setDay(e.target.value)} className={selectCls} />
            </div>
            <div>
              <p className={labelCls}>Den dagen</p>
              <div role="radiogroup" aria-label="Den dagen" className="flex gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-zinc-800">
                {([['order', 'Beställ senast'], ['none', 'Ingen beställning']] as const).map(([k, label]) => (
                  <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
                    className={`flex-1 h-9 px-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors ${kind === k
                      ? 'bg-white dark:bg-zinc-950 text-indigo-700 dark:text-indigo-300 shadow-sm ring-1 ring-indigo-200 dark:ring-indigo-800'
                      : 'text-slate-700 dark:text-zinc-300'}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className={labelCls} htmlFor={`od-time-${location.id}-${config.vendor}`}>Klockan</label>
              <input id={`od-time-${location.id}-${config.vendor}`} type="time" value={time} disabled={kind === 'none'} onChange={e => setTime(e.target.value)} className={selectCls} />
            </div>
          </div>
          <p className={hintCls}>
            {kind === 'order'
              ? `${location.name} väntas beställa den dagen, och hela ${config.vendor} skickas ${time} i stället för sin vanliga tid.`
              : `Inget väntas från ${location.name} den dagen och ingen påminns.`}
          </p>
          <div className="flex gap-2">
            <button onClick={addDay} disabled={saveDay.isPending} className={`${smallBtnCls} bg-indigo-600 text-white hover:bg-indigo-700`}>Lägg till</button>
            <button onClick={() => setAdding(false)} className={`${smallBtnCls} border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-100`}>Avbryt</button>
          </div>
        </div>
      </Collapse>

      <Collapse open={more}>
        <div className="space-y-2 pt-1">
          <div className="grid gap-2 sm:grid-cols-2">
            <PersonSelect label={`Ansvarig för ${config.vendor}`} value={config.responsibleId} onChange={id => update({ responsibleId: id })}
              employees={employees} location={location} emptyLabel="Som butiken" />
            <PersonSelect label={`Reserv för ${config.vendor}`} value={config.reserveId} onChange={id => update({ reserveId: id })}
              employees={employees} location={location} emptyLabel="Som butiken" />
          </div>
          {!auto && (
            <button onClick={() => update({ mode: 'auto', weekdays: [] })} className={linkCls}>
              Räkna dagarna ur historiken igen
            </button>
          )}
        </div>
      </Collapse>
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
