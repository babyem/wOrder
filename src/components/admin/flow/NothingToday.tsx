import type { Location } from '../../../types'

interface Props {
  locations: Location[]
  expanded: boolean
  onToggle: () => void
}

// Smal ruta för butiker utan något i dag: inga öppna ordrar, inget som saknas, inget beställt.
export default function NothingToday({ locations, expanded, onToggle }: Props) {
  if (locations.length === 0) return null
  return (
    <section aria-label="Inget i dag" className="w-[calc(100vw-2rem)] snap-start md:w-40 flex-none flex flex-col gap-1.5">
      <h2 className="px-1 py-1 text-xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-widest">Inget i dag</h2>
      {!expanded && locations.map(l => (
        <div key={l.id} className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-2 text-sm text-slate-600 dark:text-zinc-300 truncate">
          {l.name}
        </div>
      ))}
      <button onClick={onToggle}
        className="h-9 [@media(hover:none)]:h-11 rounded-xl border border-dashed border-slate-300 dark:border-zinc-700 text-xs font-medium text-slate-500 dark:text-zinc-400 hover:bg-white dark:hover:bg-zinc-900 transition-colors">
        {expanded ? 'Dölj kolumnerna' : 'Visa kolumnerna'}
      </button>
    </section>
  )
}
