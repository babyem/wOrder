import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'

// Servern kör api/_lib/orderFlow.gen.js, byggd ur src/lib/orderFlow.ts. Ändras orderFlow.ts
// utan att filen byggs om (npm run gen:server) kör servern gammal logik: det fångas här.
describe('api/_lib/orderFlow.gen.js', () => {
  it('är byggd från nuvarande src/lib/orderFlow.ts', () => {
    expect(() => execFileSync('node', ['scripts/gen-server-lib.mjs', '--check'], { stdio: 'pipe' })).not.toThrow()
  })
})
