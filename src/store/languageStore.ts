import { create } from 'zustand'
import { STAFF_TEXT, type StaffLanguage } from '../lib/staffText'

// Språket på personalsidan, valt per telefon. Utan val följer det telefonens språk om det är
// vietnamesiska, annars svenska. Backoffice berörs inte.

const STORAGE_KEY = 'staff_language'

function initial(): StaffLanguage {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === 'sv' || v === 'vi') return v
  } catch { /* privat läge */ }
  return navigator.language?.toLowerCase().startsWith('vi') ? 'vi' : 'sv'
}

interface LanguageStore {
  language: StaffLanguage
  setLanguage: (l: StaffLanguage) => void
}

export const useLanguageStore = create<LanguageStore>(set => ({
  language: initial(),
  setLanguage: language => {
    try { localStorage.setItem(STORAGE_KEY, language) } catch { /* privat läge */ }
    set({ language })
  },
}))

/** Personalsidans texter på det valda språket */
export const useStaffText = () => STAFF_TEXT[useLanguageStore(s => s.language)]
