// The ways of choosing a play that self-play compares. A ranker is
//   ({ board, rack, moves, player, plays, lexicon }) -> one of `plays`, or null if none
// where `plays` is every legal play. It is told only what its player can see.

import { rankMoves, leaveValue } from '../../src/crossplay/ranking.js'
import { unseenTiles } from '../../src/crossplay/tiles.js'
import { createRng, positionSeed, gamePhase, simulateReplies } from '../../src/crossplay/simulate.js'

export const RANKERS = ['current', 'final', 'leave', 'replies', 'both', 'human']

const CANDIDATES = 30 // plays the reply simulation compares

const bestOf = (plays, leaveOf) => rankMoves(plays, 1, leaveOf)[0] ?? null

// Leave values that use the tiles this player hasn't seen.
const unseenLeave = ({ board, rack }) => {
  const unseen = unseenTiles(board, rack)
  return leave => leaveValue(leave, unseen)
}

// Today's leave values, but nothing for tiles that will never be played.
const leaveUntilTheEnd = ({ moves, player }) => (gamePhase(moves, player).leaveCounts ? leaveValue : () => 0)

function bestAfterReplies({ board, rack, moves, player, plays, lexicon }, blockWeight, leaveOf) {
  const candidates = rankMoves(plays, CANDIDATES) // by today's equity, whatever leaveOf is
  const phase = gamePhase(moves, player)
  return simulateReplies({ board, rack, plays: candidates, lexicon, blockWeight, phase, leaveOf }).plays[0] ?? null
}

// How easily a word is seen in a position, in [0, 1). It depends only on the position and
// the word's letters, not on where the word goes or which letters are blanks.
function wordChance(position, word) {
  let hash = position
  for (const ch of word) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193) // FNV-1a
  return createRng(hash)()
}

// Overlooks each word with probability `miss`, then picks as today's app does. A higher
// `miss` overlooks the same words and more.
function humanPick({ board, rack, plays }, miss) {
  const position = positionSeed(board, rack)
  const noticed = new Map()
  const seen = plays.filter(play => {
    const word = play.word.toUpperCase()
    if (!noticed.has(word)) noticed.set(word, wordChance(position, word) >= miss)
    return noticed.get(word)
  })
  if (seen.length > 0) return bestOf(seen)
  return plays.reduce((low, p) => (!low || p.score < low.score ? p : low), null)
}

// blockWeight: for `replies` and `both`. miss: for `human`.
export function makeRanker(name, { blockWeight, miss } = {}) {
  const need = (value, label) => {
    if (!Number.isFinite(value)) throw new TypeError(`Ranker ${name} needs ${label}`)
  }
  switch (name) {
    case 'current': return view => bestOf(view.plays)
    case 'final': return view => bestOf(view.plays, leaveUntilTheEnd(view))
    case 'leave': return view => bestOf(view.plays, unseenLeave(view))
    case 'replies':
      need(blockWeight, 'blockWeight')
      return view => bestAfterReplies(view, blockWeight, leaveValue)
    case 'both':
      need(blockWeight, 'blockWeight')
      return view => bestAfterReplies(view, blockWeight, unseenLeave(view))
    case 'human':
      need(miss, 'miss')
      return view => humanPick(view, miss)
    default: throw new Error(`Unknown ranker "${name}" (use ${RANKERS.join(', ')})`)
  }
}
