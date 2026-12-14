#!/usr/bin/env node
// Bygger api/_lib/orderFlow.gen.js ur src/lib/orderFlow.ts, så att servern (api/_lib/orderFlowRoutes.js
// m.fl.) kör exakt samma logik som appen och testerna. Vercels funktioner kan inte läsa TypeScript
// från src/, därför en genererad JS-fil i git.
//
//   npm run gen:server          skriv om filen
//   node scripts/gen-server-lib.mjs --check   avsluta med fel om filen är inaktuell (körs av testerna)

import { buildSync } from 'esbuild'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(root, 'api/_lib/orderFlow.gen.js')
const BANNER = '// GENERERAD FIL — ändra inte här. Källa: src/lib/orderFlow.ts. Bygg om: npm run gen:server'

function build() {
  const result = buildSync({
    absWorkingDir: root,
    entryPoints: ['src/lib/orderFlow.ts'],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2020',
    charset: 'utf8',
    legalComments: 'none',
    banner: { js: BANNER },
    write: false,
  })
  return result.outputFiles[0].text
}

const fresh = build()

if (process.argv.includes('--check')) {
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (current !== fresh) {
    console.error('api/_lib/orderFlow.gen.js är inaktuell. Kör: npm run gen:server')
    process.exit(1)
  }
  console.log('api/_lib/orderFlow.gen.js är aktuell')
} else {
  writeFileSync(OUT, fresh)
  console.log('Skrev api/_lib/orderFlow.gen.js')
}
