import { test, expect } from 'bun:test'
import { readExport, opponentTurns, myTurns, suggestWeight } from './analysis.js'
import { createLexicon } from '../../src/crossplay/lexicon.js'
import { sampleRack, gamePhase, simulateReplies } from '../../src/crossplay/simulate.js'
import { replay, evaluatePlay } from '../../src/crossplay/board.js'
import { generateMoves } from '../../src/crossplay/movegen.js'
import { rankMoves, leaveValue } from '../../src/crossplay/ranking.js'
import { BLANK } from '../../src/crossplay/rules.js'
import { WORDS } from '../../src/data/words.js'
import { playGame } from './selfplay.js'
import { makeRanker } from './rankers.js'
import fixture from '../../src/crossplay/fixtures/screenshot-game.json'

const SLOW = 120000 // ms, for tests that simulate

const lexicon = createLexicon(WORDS)
const makeGame = (moves, id = 'g1') => ({ id, name: 'Fixture', opponent: 'RudiB', rack: '', moves, createdAt: '2026-11-27' })
const withRack = (moves, index, rack) => moves.map((m, i) => (i === index ? { ...m, rack } : m))
const allBlanks = BLANK.repeat(3)
const opponentsHoldBlanks = moves => withRack(withRack(moves, 1, allBlanks), 3, allBlanks)
const fixtureMoves = fixture.moves

test('readExport returns open and saved games together', () => {
  const a = makeGame(fixtureMoves, 'a'), b = makeGame(fixtureMoves, 'b')
  const text = JSON.stringify({ version: 1, exportedAt: 'now', games: [a], archive: [b] })
  expect(readExport(text).map(g => g.id)).toEqual(['a', 'b'])
})

test('readExport refuses anything that is not a version 1 export', () => {
  expect(() => readExport(JSON.stringify({ version: 2, games: [] }))).toThrow('Not a Crossplay export')
  expect(() => readExport('[]')).toThrow('Not a Crossplay export')
  expect(() => readExport('not json')).toThrow('Not a Crossplay export')
})

test('opponentTurns scores each opponent play against the best reply', () => {
  const { turns, skipped } = opponentTurns([makeGame(fixtureMoves)], { lexicon, racks: 3 })
  expect(turns.map(t => [t.index, t.actual])).toEqual([[1, 41], [3, 17]])
  expect(turns.every(t => t.expected > 0)).toBe(true)
  expect(skipped).toEqual({})
})

test('a reported score replaces the app\'s', () => {
  const moves = fixtureMoves.map((m, i) => (i === 1 ? { ...m, reported: 44 } : m))
  const { turns } = opponentTurns([makeGame(moves)], { lexicon, racks: 2 })
  expect(turns[0].actual).toBe(44)
})

test('a stored rack narrows the pool the racks are dealt from', () => {
  const dealt = []
  const sample = (unseen, size, rng) => { const r = sampleRack(unseen, size, rng); dealt.push(r); return r }
  opponentTurns([makeGame(opponentsHoldBlanks(fixtureMoves))], { lexicon, racks: 20, sample })
  expect(dealt.length).toBeGreaterThan(0)
  expect(dealt.some(r => r.includes(BLANK))).toBe(false)
  dealt.length = 0
  opponentTurns([makeGame(fixtureMoves)], { lexicon, racks: 60, sample })
  expect(dealt.some(r => r.includes(BLANK))).toBe(true)
})

test('a stored rack with tiles that cannot exist is ignored', () => {
  const dealt = []
  const sample = (unseen, size, rng) => { const r = sampleRack(unseen, size, rng); dealt.push(r); return r }
  opponentTurns([makeGame(withRack(withRack(fixtureMoves, 1, 'ZZZZZZZ'), 3, 'ZZZZZZZ'))], { lexicon, racks: 40, sample })
  expect(dealt.some(r => r.includes('Z'))).toBe(true)
})

test('a reopened game is the same turns, not new ones', () => {
  const one = opponentTurns([makeGame(fixtureMoves, 'a')], { lexicon, racks: 3 })
  const two = opponentTurns([makeGame(fixtureMoves, 'a'), makeGame(fixtureMoves, 'b')], { lexicon, racks: 3 })
  expect(two).toEqual(one)
})

test('of duplicate turns, the copy with a stored rack is kept', () => {
  const dealt = []
  const sample = (unseen, size, rng) => { const r = sampleRack(unseen, size, rng); dealt.push(r); return r }
  const plain = makeGame(fixtureMoves, 'a')
  const racked = makeGame(opponentsHoldBlanks(fixtureMoves), 'b')
  const { turns } = opponentTurns([plain, racked], { lexicon, racks: 20, sample })
  expect(turns).toHaveLength(2)
  expect(dealt.some(r => r.includes(BLANK))).toBe(false)
})

test('turns after an illegal play are skipped and counted', () => {
  const moves = fixtureMoves.map((m, i) => (i === 2 ? { ...m, word: 'ZZZZZZ' } : m))
  const { turns, skipped } = opponentTurns([makeGame(moves)], { lexicon, racks: 2 })
  expect(turns.map(t => t.index)).toEqual([1])
  expect(skipped['after an illegal play']).toBe(1)
})

test('swaps and passes by the opponent are not turns', () => {
  const moves = [...fixtureMoves, { player: 'opp', kind: 'pass' }]
  expect(opponentTurns([makeGame(moves)], { lexicon, racks: 2 }).turns).toHaveLength(2)
})

test('myTurns skips turns without a usable rack, and says why', () => {
  const skippedFor = moves => myTurns([makeGame(moves)], { lexicon, blockWeight: 0.7 })
  const none = skippedFor(fixtureMoves)
  expect(none.turns).toEqual([])
  expect(none.skipped).toEqual({ 'no rack': 2 })
  // RUBACE needs a B; this rack has none.
  expect(skippedFor(withRack(fixtureMoves, 0, 'RUACEXY')).skipped['rack is missing tiles that were played']).toBe(1)
  expect(skippedFor(withRack(fixtureMoves, 0, 'ZZZZZZZ')).skipped["rack has tiles that can't exist"]).toBe(1)
  expect(skippedFor(withRack(fixtureMoves, 0, 'RUBACE')).skipped['incomplete rack']).toBe(1)
})

test('myTurns ranks the played move under both rankings', () => {
  const moves = withRack(fixtureMoves, 2, 'COWPATX')
  const { turns, skipped } = myTurns([makeGame(moves)], { lexicon, blockWeight: 0.7 })
  expect(turns).toHaveLength(1)
  const t = turns[0]
  expect(t.index).toBe(2)
  expect(t.played).toBe('COWPAT')
  expect(t.oldRank).toBeGreaterThanOrEqual(1)
  expect(t.newRank === null || t.newRank >= 1).toBe(true)
  expect(t.oldTop.word).toBeTruthy()
  // The new ranking is the app's, with plain leave values.
  const before = moves.slice(0, 2)
  const { board } = replay(before)
  const plays = rankMoves(generateMoves(board, 'COWPATX', lexicon), 30)
  const asInApp = simulateReplies({
    board, rack: 'COWPATX', plays, lexicon, blockWeight: 0.7, phase: gamePhase(before), leaveOf: leaveValue,
  })
  expect(t.newTop).toEqual(asInApp.plays[0])
  expect(skipped).toEqual({ 'no rack': 1 })
}, SLOW)

test("myTurns' new ranking compares the 30 highest scores on a final turn", () => {
  const seen = []
  const current = makeRanker('current')
  const recorder = view => { seen.push(view); return current(view) }
  for (let dealSeed = 1; dealSeed <= 5; dealSeed++) playGame({ first: recorder, second: recorder, dealSeed, lexicon })
  // A play that only makes the 30 when the tiles it keeps count for nothing.
  const id = p => `${p.row},${p.col},${p.dir},${p.word}`
  let found = null
  for (const { rack, moves, player, plays } of seen) {
    if (player !== 'me' || gamePhase(moves).leaveCounts) continue
    const withLeaves = rankMoves(plays, 30).map(id)
    const byScore = rankMoves(plays, 30, () => 0)
    const place = byScore.findIndex(p => !withLeaves.includes(id(p)))
    if (place !== -1) { found = { rack, moves, play: byScore[place], place: place + 1 }; break }
  }
  expect(found).toBeTruthy()
  const { row, col, dir, word } = found.play
  const last = { player: 'me', kind: 'play', row, col, dir, word, rack: found.rack }
  const { turns } = myTurns([makeGame([...found.moves, last])], { lexicon, blockWeight: 0.7 })
  expect(turns.at(-1).played).toBe(word)
  expect(turns.at(-1).newRank).toBe(found.place)
}, SLOW)

test('a single tile logged in the other direction is still the generator\'s play', () => {
  // Find a one-tile play that makes words both ways, and log it down instead of across.
  const before = fixtureMoves.slice(0, 2)
  const { board } = replay(before)
  const rack = 'ADEORST'
  const single = generateMoves(board, rack, lexicon).find(p => {
    if (p.tiles.length !== 1) return false
    const r = evaluatePlay(board, p)
    return r.words.length === 2
  })
  expect(single).toBeTruthy()
  // The column through the tile, read top to bottom.
  const { row, col } = evaluatePlay(board, single).placed[0]
  const at = r => (r === row ? single.tiles : board[r * 15 + col]?.letter)
  let top = row
  while (at(top - 1)) top--
  let word = ''
  for (let r = top; at(r); r++) word += at(r)
  const down = { player: 'me', kind: 'play', rack, row: top, col, dir: 'down', word }
  expect(evaluatePlay(board, down).ok).toBe(true)
  const { turns } = myTurns([makeGame([...before, down])], { lexicon, blockWeight: 0.7 })
  expect(turns[0].oldRank).toBeGreaterThanOrEqual(1)
}, SLOW)

test('suggestWeight is the ratio of totals, settled from 50 turns', () => {
  expect(suggestWeight([{ actual: 20, expected: 40 }, { actual: 22, expected: 20 }]))
    .toEqual({ ratio: 0.7, count: 2, settled: false })
  const fifty = Array.from({ length: 50 }, () => ({ actual: 1, expected: 2 }))
  expect(suggestWeight(fifty)).toEqual({ ratio: 0.5, count: 50, settled: true })
  expect(suggestWeight([]).ratio).toBe(null)
})
