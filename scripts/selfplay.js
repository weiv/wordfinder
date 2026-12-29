// Play two ways of ranking Crossplay moves against each other, to see which wins more.
//   bun scripts/selfplay.js run <a> <b> [--pairs 200] [--weight 0.7]
//   bun scripts/selfplay.js report [--weight 0.7]
// Rankers: current, replies, leave, both, human (see lib/rankers.js). `--weight` is the
// share of the best reply that opponents score: what `replies` and `both` charge for a
// reply, and what `human` is fitted to.
// Each pair is one deal played twice with the seats swapped. It is saved as it finishes in
// data/selfplay/, so a stopped run continues where it was, and more --pairs extend it.
// Delete those files after changing the engine: they would mix old and new results.

import { appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createLexicon } from '../src/crossplay/lexicon.js'
import { STRATEGY } from '../src/crossplay/strategy.js'
import { WORDS } from '../src/data/words.js'
import { RANKERS } from './lib/rankers.js'
import {
  recordPositions, fitMiss, resultLine, readResults, summarize, pairedDifferences, verdict,
} from './lib/selfplay.js'

const FOLDER = fileURLToPath(new URL('../data/selfplay/', import.meta.url))
const WORKERS = 4
const FIT_POSITIONS = 500
const NEW_RANKERS = ['replies', 'leave', 'both']

const USAGE = `usage: bun scripts/selfplay.js run <a> <b> [--pairs 200] [--weight ${STRATEGY.blockWeight}]
       bun scripts/selfplay.js report [--weight ${STRATEGY.blockWeight}]
rankers: ${RANKERS.join(', ')}`

const fileFor = ({ a, b, weight }) => `${FOLDER}${a}-vs-${b}-w${weight}.jsonl`

function load(matchup) {
  const file = fileFor(matchup)
  try {
    return readResults(existsSync(file) ? readFileSync(file, 'utf8') : '', matchup)
  } catch (error) {
    throw new Error(`${file}: ${error.message}`)
  }
}

function sayTime(ms) {
  const minutes = Math.round(ms / 60000)
  if (minutes < 1) return 'under a minute'
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

// Hands `seeds` to the workers one at a time; calls onPair as each pair finishes.
function playSeeds(seeds, settings, onPair) {
  const queue = [...seeds]
  const workers = Array.from({ length: Math.min(WORKERS, queue.length) }, () =>
    new Worker(new URL('./selfplay-worker.js', import.meta.url)))
  return Promise.all(workers.map(worker => new Promise((resolve, reject) => {
    let startedAt
    const next = () => {
      if (queue.length === 0) { resolve(); worker.terminate(); return }
      startedAt = performance.now()
      worker.postMessage({ ...settings, seed: queue.shift() })
    }
    worker.onmessage = ({ data }) => {
      onPair({ ...data, ms: performance.now() - startedAt })
      next()
    }
    worker.onerror = event => reject(new Error(`A worker failed: ${event.message}`))
    worker.addEventListener('close', () => reject(new Error('A worker stopped unexpectedly'))) // no effect once resolved
    next()
  })))
}

async function run(a, b, pairs, weight) {
  const matchup = { a, b, weight }
  const file = fileFor(matchup)
  const { margins, miss: savedMiss, wholeLength } = load(matchup)
  const seeds = Array.from({ length: pairs }, (_, i) => i + 1).filter(seed => !margins.has(seed))
  console.error(`${a} vs ${b}, weight ${weight}: ${pairs - seeds.length} of ${pairs} pairs already done`)
  if (seeds.length === 0) return

  let miss = null
  if (a === 'human' || b === 'human') {
    console.error('fitting the human ranker...')
    const lexicon = createLexicon(WORDS)
    miss = fitMiss(weight, recordPositions(FIT_POSITIONS, lexicon), lexicon)
    console.error(`human overlooks ${(100 * miss).toFixed(1)}% of words`)
  }
  if (margins.size > 0 && savedMiss !== miss) {
    throw new Error(`${file} was played with miss rate ${savedMiss}, but it is now ${miss}. Delete the file to start again.`)
  }

  mkdirSync(FOLDER, { recursive: true })
  if (existsSync(file)) truncateSync(file, wholeLength) // or the next line would join a torn one
  let done = 0
  let spent = 0
  await playSeeds(seeds, { a, b, weight, miss }, ({ seed, margin, ms }) => {
    appendFileSync(file, resultLine({ seed, a, b, weight, miss, margin }))
    done++
    spent += ms
    const perPair = spent / done / Math.min(WORKERS, seeds.length)
    const left = seeds.length - done
    console.error(`${pairs - left}/${pairs} pairs, ${(perPair / 1000).toFixed(1)} s per pair` +
      (left > 0 ? `, ${sayTime(left * perPair)} left` : ''))
  })
}

const signed = n => (Number.isFinite(n) ? `${n > 0 ? '+' : ''}${n.toFixed(2)}` : '-')
const sayError = se => (Number.isFinite(se) ? se.toFixed(2) : '-')

function report(weight) {
  const results = new Map()
  for (const a of RANKERS) {
    for (const b of RANKERS) {
      const result = load({ a, b, weight })
      if (result.margins.size > 0) results.set(`${a} vs ${b}`, result)
    }
  }
  if (results.size === 0) throw new Error(`No results at weight ${weight} in ${FOLDER}`)

  console.log(`Weight ${weight}. Margins are points per game, averaged over a pair of games on one deal.`)
  console.log('\nmatchup | pairs | margin | standard error | win rate')
  for (const [name, { margins }] of results) {
    const s = summarize([...margins.values()])
    console.log([name, s.count, signed(s.mean), sayError(s.se), `${(100 * s.winRate).toFixed(1)}%`].join(' | '))
  }

  // Adopting a ranker takes a PASS in both of these.
  console.log('\nnew ranker | test | pairs | margin | standard error | verdict')
  const judge = (ranker, test, margins) => {
    const s = summarize(margins)
    console.log([ranker, test, s.count, signed(s.mean), sayError(s.se), verdict(s)].join(' | '))
  }
  for (const ranker of NEW_RANKERS) {
    const headToHead = results.get(`${ranker} vs current`)
    if (headToHead) judge(ranker, 'against current', [...headToHead.margins.values()])
    else console.log(`${ranker} | against current | not played`)

    const test = 'gain over current against human, same deals'
    const newer = results.get(`${ranker} vs human`)
    const today = results.get('current vs human')
    if (!newer || !today) { console.log(`${ranker} | ${test} | needs ${ranker} vs human and current vs human`); continue }
    try {
      judge(ranker, test, pairedDifferences(newer, today))
    } catch (error) {
      console.log(`${ranker} | ${test} | not compared: ${error.message}`)
      process.exitCode = 1
    }
  }
}

function readCommand() {
  const { values, positionals: [command, ...names] } = parseArgs({
    allowPositionals: true,
    options: { pairs: { type: 'string' }, weight: { type: 'string' } },
  })
  const weight = Number(values.weight ?? STRATEGY.blockWeight)
  const pairs = Number(values.pairs ?? 200)
  if (!(weight > 0 && weight <= 1)) throw new Error('--weight must be above 0 and at most 1')
  if (!(Number.isInteger(pairs) && pairs > 0)) throw new Error('--pairs must be a whole number above 0')
  if (command === 'run' && names.length === 2 && names.every(n => RANKERS.includes(n))) {
    return () => run(...names, pairs, weight)
  }
  if (command === 'report' && names.length === 0 && values.pairs === undefined) return () => report(weight)
  throw new Error('Unknown command')
}

let command
try {
  command = readCommand()
} catch (error) {
  console.error(`${error.message}\n${USAGE}`)
  process.exit(1)
}
try {
  await command()
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
