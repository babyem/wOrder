import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Vercel Hobby bygger högst 12 funktioner per deploy. Varje .js direkt i api/ blir en funktion
// (api/_lib/ räknas inte). Blir det fler misslyckas bygget, och då når inget ut till produktion.
const root = join(__dirname, '..', '..', '..')
const MAX_FUNCTIONS = 12

describe('Vercel-funktioner', () => {
  it(`högst ${MAX_FUNCTIONS} funktioner i api/`, () => {
    const functions = readdirSync(join(root, 'api')).filter(f => /\.(js|ts|mjs)$/.test(f))
    expect(functions.length, functions.join(', ')).toBeLessThanOrEqual(MAX_FUNCTIONS)
  })

  it('beställningsflödets adresser skrivs om till new-order', () => {
    const config = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')) as {
      rewrites: { source: string; destination: string }[]
    }
    const to = (source: string) => config.rewrites.find(r => r.source === source)?.destination
    expect(to('/api/order-flow-tick')).toBe('/api/new-order?action=flow-tick')
    expect(to('/api/order-remind')).toBe('/api/new-order?action=remind')
    // Omskrivningarna måste ligga före SPA-fallbacken, annars landar anropen på index.html.
    const sources = config.rewrites.map(r => r.source)
    expect(sources.indexOf('/api/order-remind')).toBeLessThan(sources.indexOf('/(.*)'))
  })
})
