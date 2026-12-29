// A short hash of the source files that decide how self-play games go, saved with every
// result so that results from different versions are never mixed.

import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const ENGINE = 'src/crossplay/'
const OTHERS = ['src/data/words.js', 'scripts/lib/rankers.js', 'scripts/lib/selfplay.js']

// strategy.js only says what the app uses; self-play sets the weight and ranker itself.
export const isEngineSource = name =>
  name.endsWith('.js') && !name.endsWith('.test.js') && name !== `${ENGINE}strategy.js`

// files: { name, text }[]
export function hashSources(files) {
  const sorted = files.map(({ name, text }) => [name, text]).sort(([a], [b]) => (a < b ? -1 : 1))
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex').slice(0, 12)
}

export function engineHash() {
  const engine = readdirSync(ROOT + ENGINE).map(name => ENGINE + name).filter(isEngineSource)
  return hashSources([...engine, ...OTHERS].map(name => ({ name, text: readFileSync(ROOT + name, 'utf8') })))
}
