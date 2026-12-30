// Ranking plays by what they let the opponent do next: deal the opponent racks from the
// unseen tiles, find their best reply to each play, and take a share of it off the play's
// value. Pure data — no React, DOM, or storage.

import { TILE_COUNTS, RACK_SIZE } from './rules.js'
import { applyPlay, replay } from './board.js'
import { unseenTiles, overdrawn } from './tiles.js'
import { createReplyFinder } from './movegen.js'

const FIRST_ROUND_RACKS = 5   // for every play
const SECOND_ROUND_RACKS = 25 // more, for the finalists
const FINALISTS = 10

const sum = numbers => numbers.reduce((a, b) => a + b, 0)

// With this many tiles on the board both racks are full and the bag is empty.
const BAG_EMPTY_AT = sum(Object.values(TILE_COUNTS)) - 2 * RACK_SIZE

// Seeded random numbers in [0, 1) (mulberry32).
export function createRng(seed) {
  let state = seed | 0
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

// The same number for the same board and rack tiles, in any rack order (32-bit FNV-1a).
export function positionSeed(board, rack) {
  const squares = board.map(c => (!c ? '.' : c.blank ? c.letter.toLowerCase() : c.letter)).join('')
  const text = squares + [...rack].sort().join('')
  let hash = 0x811C9DC5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash >>> 0
}

// `size` tiles drawn without replacement from `unseen` (tile -> count), or all if fewer.
export function sampleRack(unseen, size, rng) {
  const pool = Object.entries(unseen).flatMap(([tile, count]) => new Array(count).fill(tile))
  const drawn = Math.min(size, pool.length)
  for (let i = 0; i < drawn; i++) {
    const j = i + Math.floor(rng() * (pool.length - i))
    const tile = pool[j]
    pool[j] = pool[i]
    pool[i] = tile
  }
  return pool.slice(0, drawn).join('')
}

// What still matters for `player`'s next turn, given the tiles on the board after each
// move and who made it. Once a move empties the bag, each player has one more turn, the
// other player first: a leave is then worth nothing, and only that first turn gets a reply.
export function phaseFrom(tilesAfter, players, player) {
  const emptiedAt = tilesAfter.findIndex(n => n >= BAG_EMPTY_AT)
  if (emptiedAt === -1) return { replyCounts: true, leaveCounts: true }
  const nextAfterEmptying = emptiedAt === tilesAfter.length - 1 && players[emptiedAt] !== player
  return { replyCounts: nextAfterEmptying, leaveCounts: false }
}

export function gamePhase(moves, player = 'me') {
  const tilesAfter = moves.map((_, i) => replay(moves.slice(0, i + 1)).board.filter(Boolean).length)
  return phaseFrom(tilesAfter, moves.map(m => m.player), player)
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const better = (a, b) => b.value - a.value || b.score - a.score || compare(a.word, b.word) ||
  a.row - b.row || a.col - b.col || compare(a.dir, b.dir)

// Rank `plays` for `rack` (the full rack, before playing) by
//   value = score + leaveOf(leave) - blockWeight x the opponent's average best reply.
// Every play gets a few racks, then the best 10 get more; all plays face the same racks.
// Returns { plays, racks }: the finalists best first, then the rest best first, each play
// with its value, average reply, number of racks, and the best reply of each rack (`replies`,
// null for a rack that can't play); `racks` is the finalists' number.
// Returns null if the rack can't exist on this board, or if `deadline` (on the clock
// `now`) passes before every play has had its first racks.
// Racks with a blank are slow to search, so a run cut off by `deadline` is likelier to drop
// one, and its average replies lean slightly low. Measurements must run without a deadline.
// `leaveOf` has no default: a forgotten one would quietly rank by the wrong strategy.
export function simulateReplies({
  board, rack, plays, lexicon, blockWeight, phase, leaveOf, deadline = Infinity, now = Date.now,
}) {
  if (typeof leaveOf !== 'function') throw new TypeError('simulateReplies: leaveOf must be a function')
  if (overdrawn(board, rack).length > 0) return null
  if (plays.length === 0) return { plays: [], racks: 0 }

  const candidates = plays.map(play => ({ play, replies: [] }))
  const evaluate = ({ play, replies }) => {
    const racks = replies.length
    const reply = racks > 0 ? sum(replies.map(r => r?.score ?? 0)) / racks : 0
    const leave = phase.leaveCounts ? leaveOf(play.leave) : 0
    return { ...play, value: play.score + leave - blockWeight * reply, reply, racks, replies: replies.slice() }
  }
  const ranked = group => group
    .map(candidate => ({ candidate, result: evaluate(candidate) }))
    .sort((a, b) => better(a.result, b.result))
  const results = group => ranked(group).map(r => r.result)

  if (!phase.replyCounts) return { plays: results(candidates), racks: 0 }

  for (const c of candidates) c.find = createReplyFinder(applyPlay(board, c.play), lexicon)
  const unseen = unseenTiles(board, rack)
  const rng = createRng(positionSeed(board, rack))

  // Deal up to `count` racks and find every candidate's reply to each. Stops when time runs
  // out, dropping a rack that only some of the group had; returns whether all were dealt.
  const playRacks = (group, count) => {
    for (let i = 0; i < count; i++) {
      const dealt = sampleRack(unseen, RACK_SIZE, rng)
      const replies = []
      for (const c of group) {
        if (now() >= deadline) return false
        replies.push(c.find(dealt))
      }
      group.forEach((c, k) => c.replies.push(replies[k]))
    }
    return true
  }

  // With no more than a rack unseen, that is the opponent's rack: one search is exact.
  if (sum(Object.values(unseen)) <= RACK_SIZE) {
    return playRacks(candidates, 1) ? { plays: results(candidates), racks: 1 } : null
  }

  if (!playRacks(candidates, FIRST_ROUND_RACKS)) return null
  const order = ranked(candidates)
  const finalists = order.slice(0, FINALISTS).map(r => r.candidate)
  const rest = order.slice(FINALISTS).map(r => r.result)
  playRacks(finalists, SECOND_ROUND_RACKS)
  return { plays: [...results(finalists), ...rest], racks: finalists[0].replies.length }
}
