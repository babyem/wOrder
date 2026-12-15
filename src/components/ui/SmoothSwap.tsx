import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { animate, useReducedMotion } from 'framer-motion'
import { FOLD_S, SMOOTH } from '../../lib/motion'

interface Props {
  /** Byt id när innehållet byts: då glider höjden från den gamla till den nya */
  id: string
  children: ReactNode
  className?: string
}

/** Innehåll som byts mot ett annat på samma plats, t.ex. en klar order ↔ hela kortet. */
export default function SmoothSwap({ id, children, className = '' }: Props) {
  const reduce = useReducedMotion()
  const box = useRef<HTMLDivElement>(null)
  const shown = useRef({ id, height: 0 })
  const running = useRef<{ stop: () => void } | null>(null)

  // Höjden som syns just nu, även mitt i en rörelse eller när innehållet växt av sig självt
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(() => { shown.current.height = el.offsetHeight })
    watch.observe(el)
    return () => { watch.disconnect(); running.current?.stop() }
  }, [])

  useLayoutEffect(() => {
    const el = box.current
    if (!el || shown.current.id === id) return
    const from = shown.current.height
    shown.current.id = id
    const release = () => { el.style.height = ''; el.style.overflow = '' }
    running.current?.stop()
    release()
    const to = el.offsetHeight
    if (reduce || !from || from === to) return
    el.style.height = `${from}px`
    el.style.overflow = 'hidden'
    running.current = animate(from, to, {
      duration: FOLD_S,
      ease: SMOOTH,
      onUpdate: h => { el.style.height = `${h}px` },
      onComplete: release,
    })
    el.firstElementChild?.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' })
  }, [id, reduce])

  return <div ref={box} className={`flow-root ${className}`}>{children}</div>
}
