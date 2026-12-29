// Plays the pairs that scripts/selfplay.js hands out, one per message.

import { createLexicon } from '../src/crossplay/lexicon.js'
import { WORDS } from '../src/data/words.js'
import { makeRanker } from './lib/rankers.js'
import { playPair } from './lib/selfplay.js'

const lexicon = createLexicon(WORDS)

self.onmessage = ({ data: { seed, a, b, weight, miss } }) => {
  const [rankerA, rankerB] = [a, b].map(name => makeRanker(name, { blockWeight: weight, miss }))
  postMessage({ seed, margin: playPair(rankerA, rankerB, seed, lexicon) })
}
