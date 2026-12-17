import { useLanguageStore, useStaffText } from '../../store/languageStore'
import type { StaffLanguage } from '../../lib/staffText'

const LANGUAGES: { value: StaffLanguage; short: string; name: string }[] = [
  { value: 'sv', short: 'SV', name: 'Svenska' },
  { value: 'vi', short: 'VI', name: 'Tiếng Việt' },
]

/** Svenska eller vietnamesiska på personalsidan. Valet sparas i telefonen. */
export default function LanguagePicker() {
  const language = useLanguageStore(s => s.language)
  const setLanguage = useLanguageStore(s => s.setLanguage)
  const t = useStaffText()

  return (
    <div role="radiogroup" aria-label={t.language} className="shrink-0 flex rounded-xl bg-slate-100 dark:bg-zinc-800 p-0.5">
      {LANGUAGES.map(l => (
        <button
          key={l.value}
          role="radio"
          aria-checked={language === l.value}
          aria-label={l.name}
          lang={l.value}
          onClick={() => setLanguage(l.value)}
          className={`h-10 min-w-[40px] sm:px-3 rounded-[10px] text-xs font-semibold transition-colors ${
            language === l.value
              ? 'bg-white dark:bg-zinc-600 text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-zinc-300'
          }`}
        >
          <span className="sm:hidden">{l.short}</span>
          <span className="hidden sm:inline">{l.name}</span>
        </button>
      ))}
    </div>
  )
}
