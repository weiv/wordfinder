// Web Worker: ranks plays by simulated replies, off the main thread. It builds its own
// dictionary, once, and answers each { key, board, rack, plays, phase, deadline } with
// { key, result }, where result is simulateReplies' (null if out of time).

import { createLexicon, simulateReplies, leaveValue, STRATEGY } from '../crossplay/index.js'
import { WORDS } from '../data/words.js'

const lexicon = createLexicon(WORDS)

self.onmessage = ({ data: { key, ...position } }) => {
  const result = simulateReplies({ ...position, lexicon, blockWeight: STRATEGY.blockWeight, leaveOf: leaveValue })
  self.postMessage({ key, result })
}
