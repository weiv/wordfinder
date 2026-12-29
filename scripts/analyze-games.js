// Learn from exported Crossplay games (the Export button in the Saved panel).
//   bun scripts/analyze-games.js data/crossplay-games-YYYY-MM-DD.json [more exports...]
// Results go to stdout; progress goes to stderr. Each of the user's turns takes about
// 5 seconds to simulate. Exports hold opponents' names: keep them in data/, never commit.

import { readFileSync } from 'node:fs'
import { createLexicon } from '../src/crossplay/lexicon.js'
import { STRATEGY } from '../src/crossplay/strategy.js'
import { WORDS } from '../src/data/words.js'
import { readExport, opponentTurns, myTurns, suggestWeight, SETTLED_AT } from './lib/analysis.js'

const files = process.argv.slice(2)
if (files.length === 0) {
  console.error('usage: bun scripts/analyze-games.js <export.json> [more exports...]')
  process.exit(1)
}

let games
try {
  games = files.flatMap(file => readExport(readFileSync(file, 'utf8')))
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

const lexicon = createLexicon(WORDS)
const sayPlay = p => (p ? `${p.word} ${p.score}` : '-')
const sayRank = rank => rank ?? '-'
const sayWeight = ({ ratio, count, settled }) => {
  if (ratio === null) return `no opponent plays to learn from; keep ${STRATEGY.blockWeight}`
  const figure = ratio.toFixed(2)
  return settled
    ? `suggested blockWeight ${figure} (${count} opponent plays)`
    : `${figure} from ${count} opponent plays; not settled: ${count} of ${SETTLED_AT} opponent plays; keep ${STRATEGY.blockWeight}`
}
const printSkipped = (label, skipped) => {
  const reasons = Object.entries(skipped)
  console.log(`\nSkipped ${label}:${reasons.length ? '' : ' none'}`)
  for (const [reason, n] of reasons) console.log(`  ${n}  ${reason}`)
}

const opponent = opponentTurns(games, { lexicon })
const weight = suggestWeight(opponent.turns)
console.log(`Opponent replies: ${sayWeight(weight)}`)
printSkipped('opponent turns', opponent.skipped)

const blockWeight = weight.settled ? weight.ratio : STRATEGY.blockWeight
let done = 0
const mine = myTurns(games, {
  lexicon,
  blockWeight,
  progress: () => console.error(`simulating your turn ${++done}...`),
})
console.log(`\nYour turns (blockWeight ${blockWeight.toFixed(2)}): ${mine.turns.length}`)
console.log('game | move | played | old rank | new rank | old top | new top')
for (const t of mine.turns) {
  console.log([t.game, t.index + 1, t.played, sayRank(t.oldRank), sayRank(t.newRank), sayPlay(t.oldTop), sayPlay(t.newTop)].join(' | '))
}
printSkipped('your turns', mine.skipped)
