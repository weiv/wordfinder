// Playing rankers against each other, and judging the results. Pure functions; the
// command in scripts/selfplay.js does the I/O.

import { emptyBoard, applyPlay } from '../../src/crossplay/board.js'
import { generateMoves } from '../../src/crossplay/movegen.js'
import { createRng, sampleRack } from '../../src/crossplay/simulate.js'
import { RACK_SIZE, TILE_COUNTS } from '../../src/crossplay/rules.js'
import { makeRanker } from './rankers.js'

const PLAYERS = ['me', 'opp']
const MAX_SCORELESS = 4       // turns in a row that end the game
const POSITION_SEED = 1000001 // recorded positions come from deals that no match uses
const FIT_STEPS = 20          // halvings of the miss rate's range

const sum = numbers => numbers.reduce((a, b) => a + b, 0)

function removeTiles(rack, tiles) {
  const left = [...rack]
  for (const tile of tiles) {
    const i = left.indexOf(tile)
    if (i === -1) throw new Error(`Played ${tile}, which is not in the rack ${rack}`)
    left.splice(i, 1)
  }
  return left.join('')
}

// One game. `first` plays as 'me' and `second` as 'opp'; scores and racks (the final ones)
// are in that order. The deal comes from `dealSeed` alone.
export function playGame({ first, second, dealSeed, lexicon }) {
  const rng = createRng(dealSeed) // for the deal only; rankers never touch it
  const bag = [...sampleRack(TILE_COUNTS, sum(Object.values(TILE_COUNTS)), rng)]
  const draw = count => bag.splice(0, count).join('')
  const rankers = [first, second]
  const racks = [draw(RACK_SIZE), draw(RACK_SIZE)]
  const scores = [0, 0]
  let board = emptyBoard()
  let moves = []
  let scoreless = 0
  let turnsLeft = Infinity

  for (let seat = 0; turnsLeft > 0 && scoreless < MAX_SCORELESS; seat = 1 - seat) {
    const player = PLAYERS[seat]
    const rack = racks[seat]
    const plays = generateMoves(board, rack, lexicon)
    const play = rankers[seat]({ board, rack, moves, player, plays, lexicon })
    if (!play && plays.length > 0) throw new Error(`Ranker chose no play for ${rack} (deal ${dealSeed})`)

    let move
    if (play) {
      const { row, col, dir, word, score, tiles } = play
      move = { player, kind: 'play', row, col, dir, word }
      board = applyPlay(board, play)
      scores[seat] += score
      racks[seat] = removeTiles(rack, tiles) + draw(tiles.length)
    } else if (bag.length >= RACK_SIZE) {
      move = { player, kind: 'swap' }
      racks[seat] = draw(RACK_SIZE)
      for (const tile of rack) bag.splice(Math.floor(rng() * (bag.length + 1)), 0, tile)
    } else {
      move = { player, kind: 'pass' }
    }
    moves = [...moves, move] // a new array, so no ranker holds one that changes
    scoreless = play && play.score > 0 ? 0 : scoreless + 1
    turnsLeft--
    if (turnsLeft === Infinity && bag.length === 0) turnsLeft = 2 // one final turn each
  }
  return { scores, moves, racks }
}

// a's score minus b's on one deal, averaged over both seatings.
export function playPair(a, b, dealSeed, lexicon) {
  const [a1, b1] = playGame({ first: a, second: b, dealSeed, lexicon }).scores
  const [b2, a2] = playGame({ first: b, second: a, dealSeed, lexicon }).scores
  return ((a1 - b1) + (a2 - b2)) / 2
}

// The first `count` positions with a legal play from today's ranker playing itself on a
// fixed series of deals.
export function recordPositions(count, lexicon) {
  const positions = []
  const current = makeRanker('current')
  const recorder = view => {
    const { board, rack, moves, player } = view
    if (view.plays.length > 0) positions.push({ board, rack, moves, player })
    return current(view)
  }
  for (let dealSeed = POSITION_SEED; positions.length < count; dealSeed++) {
    playGame({ first: recorder, second: recorder, dealSeed, lexicon })
  }
  return positions.slice(0, count)
}

const withPlays = (positions, lexicon) =>
  positions.map(p => ({ ...p, lexicon, plays: generateMoves(p.board, p.rack, lexicon) }))

const bestTotal = views => sum(views.map(v => v.plays.reduce((top, p) => Math.max(top, p.score), 0)))
const pickedTotal = (ranker, views) => sum(views.map(v => ranker(v).score))

// The ranker's total score over the positions, as a share of the best scores available.
export function scoreRatio(ranker, positions, lexicon) {
  const views = withPlays(positions, lexicon)
  return pickedTotal(ranker, views) / bestTotal(views)
}

// The miss rate at which `human` scores `ratio` of the best available over the positions,
// or 0 if it scores less than that without missing anything.
export function fitMiss(ratio, positions, lexicon) {
  const views = withPlays(positions, lexicon)
  const target = ratio * bestTotal(views)
  const reaches = miss => pickedTotal(makeRanker('human', { miss }), views) >= target
  if (!reaches(0)) return 0
  let low = 0, high = 1
  for (let i = 0; i < FIT_STEPS; i++) {
    const middle = (low + high) / 2
    if (reaches(middle)) low = middle
    else high = middle
  }
  return low
}

// Mean, standard error (NaN for fewer than two margins) and win rate, a zero counting half.
export function summarize(margins) {
  const count = margins.length
  const mean = sum(margins) / count
  const variance = sum(margins.map(m => (m - mean) ** 2)) / (count - 1)
  const wins = sum(margins.map(m => (m > 0 ? 1 : m === 0 ? 0.5 : 0)))
  return { count, mean, se: Math.sqrt(variance / count), winRate: wins / count }
}

export function verdict({ mean, se }) {
  if (mean > 0 && mean >= 2 * se) return 'PASS'
  if (mean < 0 && mean <= -2 * se) return 'FAIL'
  return 'UNCLEAR'
}

// A finished pair as a line of a results file. `miss` is null when `human` isn't playing.
export function resultLine({ seed, a, b, weight, miss, margin }) {
  return JSON.stringify({ seed, a, b, weight, miss, margin }) + '\n'
}

// The margins (by deal seed) and miss rate in the text of a results file, which must all
// be for this matchup and weight. A last line cut short by a kill is ignored: whole lines
// end at `wholeLength`.
export function readResults(text, { a, b, weight }) {
  const wholeLength = text.lastIndexOf('\n') + 1
  const margins = new Map()
  let miss = null
  text.slice(0, wholeLength).split('\n').slice(0, -1).forEach((line, i) => {
    const refuse = reason => { throw new Error(`line ${i + 1} ${reason}`) }
    let r
    try { r = JSON.parse(line) } catch { refuse('is damaged') }
    if (!Number.isInteger(r?.seed) || !Number.isFinite(r.margin)) refuse('is damaged')
    if (r.a !== a || r.b !== b || r.weight !== weight) {
      refuse(`is ${r.a} vs ${r.b} at weight ${r.weight}, not ${a} vs ${b} at weight ${weight}`)
    }
    if (i === 0) miss = r.miss
    else if (r.miss !== miss) refuse(`has miss rate ${r.miss}, not ${miss}`)
    if (margins.has(r.seed) && margins.get(r.seed) !== r.margin) refuse(`disagrees with an earlier result for seed ${r.seed}`)
    margins.set(r.seed, r.margin)
  })
  return { margins, miss, wholeLength }
}

// newer's margin minus today's, on each deal that both played against `human`.
export function pairedDifferences(newer, today) {
  if (newer.miss !== today.miss) {
    throw new Error(`they faced human opponents with different miss rates (${newer.miss} and ${today.miss})`)
  }
  return [...newer.margins]
    .filter(([seed]) => today.margins.has(seed))
    .map(([seed, margin]) => margin - today.margins.get(seed))
}
