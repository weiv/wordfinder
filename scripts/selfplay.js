// Play two ways of ranking Crossplay moves against each other, to see which wins more.
//   bun scripts/selfplay.js run <a> <b> [--pairs 200] [--weight 0.7]
//   bun scripts/selfplay.js report [--weight 0.7]
// Rankers: current, final, leave, replies, both, human (see lib/rankers.js). The one being
// tested goes first; current or human goes last. `--weight` is the share of the best reply
// that opponents score: what `replies` and `both` charge for a reply, and what `human` is
// fitted to.
// Each pair is one deal played twice with the seats swapped. It is saved as it finishes in
// data/selfplay/, so a stopped run continues where it was, and more --pairs extend it.
// Results record which version of the engine played them, and versions are never mixed.

import {
  appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync,
} from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createLexicon } from '../src/crossplay/lexicon.js'
import { STRATEGY } from '../src/crossplay/strategy.js'
import { WORDS } from '../src/data/words.js'
import { engineHash } from './lib/engine.js'
import { RANKERS } from './lib/rankers.js'
import { checkOrder, resultLine, readResults, summarize, missingSeeds, judge } from './lib/results.js'
import { recordPositions, fitMiss } from './lib/selfplay.js'

const FOLDER = fileURLToPath(new URL('../data/selfplay/', import.meta.url))
const WORKERS = 4
const FIT_POSITIONS = 500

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

function isRunning(pid) {
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}

// Claims a results file for this process; returns a function that gives it up. Each run
// makes its own lock file, named with its pid, before it looks for others, so two can
// never both go ahead.
function lock(file) {
  const lockFor = pid => `${file}.${pid}.lock`
  const mine = lockFor(process.pid)
  writeFileSync(mine, '')
  const release = () => rmSync(mine, { force: true })
  const prefix = `${basename(file)}.`
  for (const name of readdirSync(FOLDER)) {
    if (!name.startsWith(prefix) || !name.endsWith('.lock')) continue
    const pid = Number(name.slice(prefix.length, -'.lock'.length))
    if (pid === process.pid) continue
    if (isRunning(pid)) {
      release()
      throw new Error(`Process ${pid} is already running this matchup. Wait for it or stop it. ` +
        `If ${pid} is some other program, delete ${lockFor(pid)}`)
    }
    rmSync(lockFor(pid), { force: true }) // left by a run that was killed
  }
  return release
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
      try {
        onPair({ ...data, ms: performance.now() - startedAt })
      } catch (error) { reject(error); return }
      next()
    }
    worker.onerror = event => reject(new Error(`A worker failed: ${event.message}`))
    worker.addEventListener('close', () => reject(new Error('A worker stopped unexpectedly'))) // no effect once resolved
    next()
  })))
}

async function run(a, b, pairs, weight) {
  const matchup = { a, b, weight }
  mkdirSync(FOLDER, { recursive: true })
  const release = lock(fileFor(matchup))
  // Not SIGHUP: a handler would undo nohup.
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { release(); process.exit(1) })
  try {
    await playMissing(matchup, pairs)
  } finally {
    release()
  }
}

// Plays the pairs up to `pairs` that the matchup's file doesn't have yet.
async function playMissing(matchup, pairs) {
  const { a, b, weight } = matchup
  const engine = engineHash()
  const file = fileFor(matchup)
  const saved = load(matchup)
  if (existsSync(file)) truncateSync(file, saved.wholeLength) // or the next line would join a torn one
  const startAgain = `Delete ${file} to start again`
  if (saved.margins.size > 0 && saved.engine !== engine) {
    throw new Error(`The saved pairs were played with different source files (engine ${saved.engine}, now ${engine}). ` +
      `${startAgain}, or restore those files to continue.`)
  }
  const seeds = Array.from({ length: pairs }, (_, i) => i + 1).filter(seed => !saved.margins.has(seed))
  console.error(`${a} vs ${b}, weight ${weight}: ${pairs - seeds.length} of ${pairs} pairs already done`)
  if (seeds.length === 0) return

  let miss = null
  if (b === 'human') {
    console.error('fitting the human ranker...')
    const lexicon = createLexicon(WORDS)
    miss = fitMiss(weight, recordPositions(FIT_POSITIONS, lexicon), lexicon)
    console.error(`human overlooks ${(100 * miss).toFixed(1)}% of words`)
  }
  if (saved.margins.size > 0 && saved.miss !== miss) {
    throw new Error(`The saved pairs were played with miss rate ${saved.miss}, but it is now ${miss}. ${startAgain}.`)
  }

  let done = 0
  let spent = 0
  await playSeeds(seeds, { a, b, weight, miss }, ({ seed, margin, engine: playedBy, ms }) => {
    if (playedBy !== engine) throw new Error('The source files changed while the run was starting. Run it again.')
    appendFileSync(file, resultLine({ seed, a, b, weight, miss, engine, margin }))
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

const sayMissing = missing => (missing > 0 ? `incomplete: ${missing} seeds missing` : '')
const row = cells => console.log(cells.filter(cell => cell !== '').join(' | '))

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
  console.log('\nmatchup | pairs | margin | standard error | win rate | engine')
  for (const [name, { margins, engine }] of results) {
    const s = summarize([...margins.values()])
    row([name, s.count, signed(s.mean), sayError(s.se), `${(100 * s.winRate).toFixed(1)}%`, engine,
      sayMissing(missingSeeds([...margins.keys()]))])
  }

  // Adopting a ranker takes a PASS over current in both of its tests.
  console.log('\nnew ranker | gain over | against | pairs | gain | standard error | verdict')
  for (const { ranker, over, against, summary: s, verdict, missing, problem, refused } of judge(results)) {
    const test = [ranker, `over ${over}`, over === against ? 'head to head' : `against ${against}, same deals`]
    if (problem) row([...test, problem])
    else row([...test, s.count, signed(s.mean), sayError(s.se), verdict, sayMissing(missing)])
    if (refused) process.exitCode = 1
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
    checkOrder(...names)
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
