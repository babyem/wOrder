import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { FOLD_S, MOVE, SMOOTH } from '../../lib/motion'

interface ItemProps {
  children: ReactNode
  className?: string
  /** Glid till den nya platsen när ordningen i listan ändras */
  move?: boolean
  /** Innehållet glider några pixlar i samma riktning som luckan öppnas */
  slide?: boolean
}

/**
 * En rad som fälls ut när den läggs till och ihop när den tas bort. Används direkt i en
 * AnimatePresence; för en vanlig utfällning finns Collapse.
 *
 * Höjden går via grid-raden 0fr → 1fr i stället för uppmätta pixlar. Då stämmer den även när
 * tavlan är zoomad, och innehåll som växer under rörelsen följer med.
 */
export function CollapseItem({ children, className = '', move = false, slide = false }: ItemProps) {
  const reduce = useReducedMotion()
  const box = useRef<HTMLDivElement>(null)

  // Innehållet klipps bara medan luckan rör sig. Öppen ska den inte klippa, då kapas skuggor och
  // fokusramar. (framer-motions transitionEnd skrivs inte ut när grid-raden animeras, därför för hand.)
  const clip = () => {
    const el = box.current
    if (el) el.style.overflow = el.style.gridTemplateRows === '1fr' ? '' : 'hidden'
  }
  useLayoutEffect(clip, [])

  const open = reduce ? { duration: 0 } : { duration: FOLD_S, ease: SMOOTH, opacity: { duration: 0.24, delay: 0.06 }, layout: MOVE }
  const close = reduce ? { duration: 0 } : { duration: FOLD_S, ease: SMOOTH, opacity: { duration: 0.16 }, layout: MOVE }
  return (
    <motion.div
      ref={box}
      layout={move ? 'position' : undefined}
      className={`grid grid-cols-[minmax(0,1fr)] ${className}`}
      initial={{ gridTemplateRows: '0fr', opacity: 0 }}
      animate={{ gridTemplateRows: '1fr', opacity: 1, transition: open }}
      exit={{ gridTemplateRows: '0fr', opacity: 0, transition: close }}
      onAnimationStart={() => { if (box.current) box.current.style.overflow = 'hidden' }}
      // Nästa bild: då är sista värdet utskrivet. Avbröts rörelsen fortsätter klippningen.
      onAnimationComplete={() => { requestAnimationFrame(clip) }}
    >
      {slide && !reduce ? (
        <motion.div className="min-h-0" initial={{ y: -8 }} animate={{ y: 0, transition: open }} exit={{ y: -8, transition: close }}>{children}</motion.div>
      ) : (
        <div className="min-h-0">{children}</div>
      )}
    </motion.div>
  )
}

/**
 * Mjuk utfällning. Innehållet finns bara i sidan när den är öppen. Lägg luft (pt/pb) på innehållet,
 * inte som marginal utanpå, annars hoppar den i början och slutet.
 */
export default function Collapse({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      {open && <CollapseItem key="content" className={className} slide>{children}</CollapseItem>}
    </AnimatePresence>
  )
}
