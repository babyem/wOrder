import { AlertOctagon, TrendingUp, TrendingDown, type LucideIcon } from 'lucide-react'
import { fmtQty, type QtyFlag, type QtyLevel } from '../../lib/qtyAnomaly'
import { confirmDialog, type ConfirmDetail } from '../../store/confirmStore'

// Färger och texter för "Ovanligt antal" — delas av brickan, räknarna och spärren
export const QTY_LEVEL: Record<QtyLevel, { title: string; badge: string; pill: string; bar: string; text: string; Icon: LucideIcon; tone: NonNullable<ConfirmDetail['tone']> }> = {
  red: {
    title: 'Troligen fel antal',
    badge: 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 border-red-300 dark:border-red-800 hover:bg-red-200 dark:hover:bg-red-900',
    pill: 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300',
    bar: 'bg-red-400 dark:bg-red-500',
    text: 'text-red-600 dark:text-red-400',
    Icon: AlertOctagon,
    tone: 'red',
  },
  amber: {
    title: 'Ovanligt mycket',
    badge: 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800 hover:bg-amber-200 dark:hover:bg-amber-900',
    pill: 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300',
    bar: 'bg-amber-400 dark:bg-amber-500',
    text: 'text-amber-700 dark:text-amber-400',
    Icon: TrendingUp,
    tone: 'amber',
  },
  low: {
    title: 'Ovanligt lite',
    badge: 'bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-800 hover:bg-sky-200 dark:hover:bg-sky-900',
    pill: 'bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300',
    bar: 'bg-sky-400 dark:bg-sky-500',
    text: 'text-sky-700 dark:text-sky-400',
    Icon: TrendingDown,
    tone: 'blue',
  },
}

/** Spärr innan utskick: listar öppna varningar och frågar om det ska skickas ändå. */
export async function confirmQtyFlags(flags: QtyFlag[], vendorName: string): Promise<boolean> {
  if (flags.length === 0) return true
  return confirmDialog({
    title: `Skicka till ${vendorName}?`,
    message: flags.length === 1 ? '1 rad avviker från det vanliga:' : `${flags.length} rader avviker från det vanliga:`,
    details: flags.map(f => ({
      label: `${f.locationName} · ${f.productName}`,
      value: `${fmtQty(f.check.qty)} ${f.unit}`.trim(),
      hint: `brukar ${fmtQty(f.check.base.usual)}`,
      tone: QTY_LEVEL[f.check.level].tone,
    })),
    confirmLabel: 'Skicka ändå',
    cancelLabel: 'Granska först',
    danger: flags.some(f => f.check.level === 'red'),
  })
}
