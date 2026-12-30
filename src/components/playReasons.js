// The words that explain a suggested play. The numbers come from crossplay/explain.js.
// No React here, so it can be tested without a browser.

import { formatPlay } from '../crossplay/notation.js'
import { valueParts } from '../crossplay/explain.js'

// Totals this close are a tie: over 30 racks the difference between two plays is typically
// about 1 point off, and up to 2.
export const LEVEL = 2
const WORTH_SAYING = 0.2 // share of the racks from which a triple word is mentioned

const COLS = 'ABCDEFGHIJKLMNO'
const name = play => `${play.word.toUpperCase()} ${formatPlay(play)}`
const worth = play => play.value ?? play.equity
const listed = parts => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0])

// One sentence: why `play` is where it is among `plays`. The top play is compared with the
// next best, every other play with the top one. Returns null with nothing to compare.
export function rankReason(play, plays, settings) {
  const racks = Math.max(...plays.map(p => p.racks ?? 0))
  if ((play.racks ?? 0) < racks) {
    return `Fell behind in a quick check of ${play.racks} racks, so it wasn't checked further.`
  }
  const rivals = plays.filter(p => (p.racks ?? 0) === racks).sort((a, b) => worth(b) - worth(a))
  const isTop = worth(play) >= worth(rivals[0])
  const other = isTop ? rivals.find(p => name(p) !== name(play)) : rivals[0]
  if (!other) return null

  const mine = valueParts(play, settings), theirs = valueParts(other, settings)
  const good = [], bad = []
  const say = (diff, more, less) => {
    if (diff !== 0) (diff > 0 ? good : bad).push(diff > 0 ? more(diff) : less(-diff))
  }
  say(mine.score - theirs.score, n => `scores ${n} more`, n => `scores ${n} less`)
  say(mine.keep - theirs.keep, () => 'keeps better tiles', () => 'keeps worse tiles')
  if (mine.reply !== null && theirs.reply !== null) {
    say(Math.round(other.reply) - Math.round(play.reply), n => `gives them ${n} less`, n => `gives them ${n} more`)
  }

  const level = Math.abs(worth(play) - worth(other)) < LEVEL
  const start = level ? `About level with ${name(other)}` : isTop ? `Ahead of ${name(other)}` : `Behind ${name(other)}`
  const [first, second] = isTop ? [good, bad] : [bad, good]
  if (first.length === 0 && second.length === 0) return `${start}.`
  if (first.length === 0 || second.length === 0) return `${start}: ${listed([...first, ...second])}.`
  return `${start}: ${listed(first)}, but ${listed(second)}.`
}

// Where the opponent is likely to answer, as short lines. `spots` is replySpots' result.
export function replyLines(spots) {
  if (!spots) return ['They could not play at all.']
  const { racks, line, triple, touching, highest } = spots
  if (racks === 1) return [`The bag is empty, so their best reply is known: ${name(highest)} for ${highest.score}.`]
  const where = line.dir === 'across' ? `row ${line.index + 1}` : `column ${COLS[line.index]}`
  const lines = [`Most often in ${where} (${line.count} of ${racks} racks), like ${name(line.example)} for ${line.example.score}.`]
  if (triple && triple.count >= WORTH_SAYING * racks) {
    lines.push(`They reach the 3W at ${COLS[triple.col]}${triple.row + 1} with ${triple.count} of ${racks}.`)
  }
  lines.push(touching > 0
    ? `${touching} of ${racks} use or touch the tiles you'd put down.`
    : "None use the tiles you'd put down: these spots are open anyway.")
  lines.push(`Highest: ${name(highest)} for ${highest.score}.`)
  return lines
}
