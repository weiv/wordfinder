// Learning from exported Crossplay games: how well opponents reply compared with their
// best possible reply, and where the old and new rankings put the user's own plays.
// Pure functions over games; the command in scripts/analyze-games.js does the I/O.

import { replay, evaluatePlay } from '../../src/crossplay/board.js'
import { generateMoves, createReplyFinder } from '../../src/crossplay/movegen.js'
import { rankMoves, leaveValue } from '../../src/crossplay/ranking.js'
import { unseenTiles, bagCount, overdrawn } from '../../src/crossplay/tiles.js'
import { createRng, positionSeed, sampleRack, gamePhase, simulateReplies } from '../../src/crossplay/simulate.js'
import { RACK_SIZE, BLANK, SIZE } from '../../src/crossplay/rules.js'

const DELTA = { across: [0, 1], down: [1, 0] }

export const SETTLED_AT = 50 // opponent plays needed before a suggested weight is trusted
const CANDIDATES = 30        // plays the new ranking compares

export function readExport(text) {
  let data
  try { data = JSON.parse(text) } catch { data = null }
  if (!data || data.version !== 1 || !Array.isArray(data.games)) throw new Error('Not a Crossplay export')
  return [...data.games, ...(data.archive ?? [])]
}

const count = (skipped, reason) => { skipped[reason] = (skipped[reason] ?? 0) + 1 }

// Every turn of every game by `player`, one per distinct game history. A turn is identified
// by all the moves up to and including it, ignoring rack and reported score, so a reopened
// or exported-twice game gives the same turns. Of copies that differ in holding a stored
// rack, one with it is kept.
function uniqueTurns(games, player) {
  const byKey = new Map()
  for (const game of games) {
    const identity = game.moves.map(({ player, kind, row, col, dir, word }) => [player, kind, row, col, dir, word])
    game.moves.forEach((move, index) => {
      if (move.player !== player) return
      const key = JSON.stringify(identity.slice(0, index + 1))
      const seen = byKey.get(key)
      if (seen && (seen.move.rack || !move.rack)) return
      byKey.set(key, { game: game.name, index, moves: game.moves.slice(0, index + 1), move })
    })
  }
  return [...byKey.values()]
}

// The position a turn was played from, or the reason it can't be analyzed.
function positionOf({ moves, move }) {
  const before = replay(moves.slice(0, -1))
  if (before.results.some(r => r.error)) return { reason: 'after an illegal play' }
  if (!evaluatePlay(before.board, move).ok) return { reason: 'illegal play' }
  return { board: before.board, results: before.results }
}

const countedScore = ({ moves }) => replay(moves).results.at(-1).counted

export function opponentTurns(games, { lexicon, racks = 30, sample = sampleRack }) {
  const turns = []
  const skipped = {}
  for (const turn of uniqueTurns(games, 'opp')) {
    if (turn.move.kind !== 'play') continue
    const position = positionOf(turn)
    if (position.reason) { count(skipped, position.reason); continue }
    const { board } = position
    const known = overdrawn(board, turn.move.rack ?? '').length === 0 ? (turn.move.rack ?? '') : ''
    const unseen = unseenTiles(board, known)
    const rng = createRng(positionSeed(board, known))
    const find = createReplyFinder(board, lexicon)
    let total = 0
    for (let i = 0; i < racks; i++) total += find(sample(unseen, RACK_SIZE, rng))?.score ?? 0
    turns.push({ game: turn.game, index: turn.index, actual: countedScore(turn), expected: total / racks })
  }
  return { turns, skipped }
}

// The squares, letters and blanks a play places, whatever direction and word it is logged as.
function placement(board, play) {
  const [dr, dc] = DELTA[play.dir]
  const placed = []
  for (let i = 0; i < play.word.length; i++) {
    const r = play.row + dr * i, c = play.col + dc * i
    if (!board[r * SIZE + c]) placed.push(`${r},${c},${play.word[i]}`)
  }
  return placed.join(' ')
}

const tilesUsed = placed => placed.map(t => (t.blank ? BLANK : t.letter))

function holds(rack, tiles) {
  const left = [...rack]
  for (const t of tiles) {
    const i = left.indexOf(t)
    if (i === -1) return false
    left.splice(i, 1)
  }
  return true
}

export function myTurns(games, { lexicon, blockWeight, progress = () => {} }) {
  const turns = []
  const skipped = {}
  for (const turn of uniqueTurns(games, 'me')) {
    if (turn.move.kind !== 'play') continue
    const position = positionOf(turn)
    if (position.reason) { count(skipped, position.reason); continue }
    const { board } = position
    const rack = turn.move.rack
    if (!rack) { count(skipped, 'no rack'); continue }
    if (overdrawn(board, rack).length > 0) { count(skipped, "rack has tiles that can't exist"); continue }
    const { placed } = evaluatePlay(board, turn.move)
    if (!holds(rack, tilesUsed(placed))) { count(skipped, 'rack is missing tiles that were played'); continue }
    if (rack.length < RACK_SIZE && bagCount(board, rack) > 0) { count(skipped, 'incomplete rack'); continue }

    progress(turn)
    const plays = generateMoves(board, rack, lexicon)
    const ranked = rankMoves(plays)
    const phase = gamePhase(turn.moves.slice(0, -1), 'me')
    const played = placement(board, turn.move)
    const place = list => {
      const i = list.findIndex(p => placement(board, p) === played)
      return i === -1 ? null : i + 1
    }
    // As the app does: kept tiles count for nothing on a final turn.
    const candidates = rankMoves(plays, CANDIDATES, phase.leaveCounts ? leaveValue : () => 0)
    const result = simulateReplies({ board, rack, plays: candidates, lexicon, blockWeight, phase, leaveOf: leaveValue })
    turns.push({
      game: turn.game, index: turn.index, played: turn.move.word,
      oldRank: place(ranked), newRank: place(result.plays),
      oldTop: ranked[0] ?? null, newTop: result.plays[0] ?? null,
    })
  }
  return { turns, skipped }
}

// The share of the best possible reply that opponents actually score: what a play should
// be charged for the reply it allows.
export function suggestWeight(turns) {
  const actual = turns.reduce((s, t) => s + t.actual, 0)
  const expected = turns.reduce((s, t) => s + t.expected, 0)
  return { ratio: expected > 0 ? actual / expected : null, count: turns.length, settled: turns.length >= SETTLED_AT }
}
