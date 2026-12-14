import { useEffect, useState } from 'react'

/** Nuvarande tid, uppdaterad var 30:e sekund (nedräkningar och "i dag"). */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}
