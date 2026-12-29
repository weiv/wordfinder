import { test, expect } from 'bun:test'
import {
  STRATEGY, createLexicon, replay, generateMoves, rankMoves, leaveValue, gamePhase, simulateReplies,
} from '../crossplay/index.js'
import { WORDS } from '../data/words.js'
import game from '../crossplay/fixtures/screenshot-game.json'

const SLOW = 60000 // ms

const lexicon = createLexicon(WORDS)
const { board } = replay(game.moves)
const plays = rankMoves(generateMoves(board, game.rack, lexicon), 3)
const position = { board, rack: game.rack, plays, phase: gamePhase(game.moves) }

test('the worker answers each check with the simulation the app is set to use', async () => {
  const worker = new Worker(new URL('./replyWorker.js', import.meta.url), { type: 'module' })
  const ask = message => new Promise((resolve, reject) => {
    worker.onmessage = e => resolve(e.data)
    worker.onerror = reject
    worker.postMessage(message)
  })
  try {
    const expected = simulateReplies({ ...position, lexicon, blockWeight: STRATEGY.blockWeight, leaveOf: leaveValue })
    expect(await ask({ key: 'a', ...position, deadline: Date.now() + SLOW })).toEqual({ key: 'a', result: expected })
    expect(await ask({ key: 'b', ...position, deadline: 0 })).toEqual({ key: 'b', result: null })
  } finally { worker.terminate() }
}, SLOW)
