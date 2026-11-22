// Känslighet för varningen "Ovanligt antal" — per enhet (localStorage), valt i Settings.
import type { QtySensitivity } from './qtyAnomaly'

const STORAGE_KEY = 'qty-sensitivity'

export function getQtySensitivity(): QtySensitivity {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === 'calm' || v === 'quiet') return v
  } catch { /* ignore */ }
  return 'normal'
}

export function setQtySensitivity(value: QtySensitivity): void {
  try {
    localStorage.setItem(STORAGE_KEY, value)
  } catch { /* ignore */ }
}
