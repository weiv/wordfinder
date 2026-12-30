// Why a play is ranked where it is: the parts of its value, and where the opponent would
// answer it. Numbers only; the app words them. Pure data — no React, DOM, or storage.

import { SIZE, premiumAt } from './rules.js'
import { applyPlay, cellAt, evaluatePlay } from './board.js'

const DELTA = { across: [0, 1], down: [1, 0] }
const SIDES = [[0, 1], [0, -1], [1, 0], [-1, 0]]

// The parts of a play's value in whole points, and their sum. `leaveOf` as in rankMoves.
// `reply` is what is taken off for the opponent's reply, or null if it wasn't checked.
export function valueParts(play, { blockWeight, leaveOf }) {
  const keep = Math.round(leaveOf(play.leave))
  const reply = play.reply == null ? null : Math.round(blockWeight * play.reply)
  return { score: play.score, keep, reply, total: play.score + keep - (reply ?? 0) }
}

// The key with the highest count, the first one counted on a tie: [key, count] or null.
const mostCommon = counts => [...counts].reduce((top, entry) => (!top || entry[1] > top[1] ? entry : top), null)
const add = (counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1)

// Where the opponent's best replies to `play` go. `board` is the board before the play and
// `play.replies` the best reply of each simulated rack (simulateReplies). Returns null if no
// rack could reply, else
//   racks    how many racks were tried
//   line     { dir, index, count, example }: the row or column used most, and the reply there
//            that scores closest to that line's average
//   triple   { row, col, count }: the triple-word square covered most, or null
//   touching how many replies use or touch a tile this play puts down
//   highest  the highest-scoring reply
export function replySpots(board, play) {
  const replies = play.replies.filter(Boolean)
  if (replies.length === 0) return null
  const after = applyPlay(board, play)
  const mine = new Set(evaluatePlay(board, play).placed.map(t => t.row * SIZE + t.col))
  const isMine = (row, col) => cellAt(after, row, col) !== null && mine.has(row * SIZE + col)

  const lines = new Map(), triples = new Map()
  const lineOf = r => `${r.dir} ${r.dir === 'across' ? r.row : r.col}`
  let touching = 0
  for (const reply of replies) {
    add(lines, lineOf(reply))
    const [dr, dc] = DELTA[reply.dir]
    let touches = false
    for (let i = 0; i < reply.word.length; i++) {
      const row = reply.row + dr * i, col = reply.col + dc * i
      if (isMine(row, col)) touches = true
      if (cellAt(after, row, col)) continue
      if (SIDES.some(([a, b]) => isMine(row + a, col + b))) touches = true
      if (premiumAt(row, col) === 'TW') add(triples, row * SIZE + col)
    }
    if (touches) touching++
  }

  const [line, count] = mostCommon(lines)
  const there = replies.filter(r => lineOf(r) === line)
  const average = there.reduce((sum, r) => sum + r.score, 0) / there.length
  const example = there.reduce((a, b) => (Math.abs(b.score - average) < Math.abs(a.score - average) ? b : a))
  const triple = mostCommon(triples)
  return {
    racks: play.replies.length,
    line: { dir: example.dir, index: example.dir === 'across' ? example.row : example.col, count, example },
    triple: triple && { row: Math.floor(triple[0] / SIZE), col: triple[0] % SIZE, count: triple[1] },
    touching,
    highest: replies.reduce((a, b) => (b.score > a.score ? b : a)),
  }
}
