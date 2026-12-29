import { test, expect } from 'bun:test'
import { createRng, positionSeed, sampleRack, phaseFrom, gamePhase, simulateReplies } from './simulate.js'
import { STRATEGY } from './strategy.js'
import { createLexicon } from './lexicon.js'
import { generateMoves, createReplyFinder } from './movegen.js'
import { rankMoves, leaveValue } from './ranking.js'
import { unseenTiles, bagCount } from './tiles.js'
import { replay, applyPlay, emptyBoard } from './board.js'
import { TILE_COUNTS, RACK_SIZE } from './rules.js'
import { WORDS } from '../data/words.js'
import game from './fixtures/screenshot-game.json'

const SLOW = 60000 // ms, for tests that run full simulations

const lexicon = createLexicon(WORDS)
const { board } = replay(game.moves)
const rack = game.rack
const unseen = unseenTiles(board, rack)
const both = { replyCounts: true, leaveCounts: true }
const none = { replyCounts: false, leaveCounts: false }

const sorted = tiles => [...tiles].sort().join('')
const tileList = counts => Object.entries(counts).map(([t, n]) => t.repeat(n)).join('')
const byValue = plays => plays.map(p => p.value).sort((a, b) => b - a)
const position = { board, rack, lexicon, blockWeight: 0.7, phase: both, leaveOf: leave => leaveValue(leave, unseen) }

// The full 30-play run is slow, so the tests that need one share it.
const top30 = rankMoves(generateMoves(board, rack, lexicon), 30)
let fullRun
function runAll() {
  if (!fullRun) {
    const t0 = performance.now()
    fullRun = simulateReplies({ ...position, plays: top30 })
    console.log(`reply simulation, ${top30.length} plays: ${(performance.now() - t0).toFixed(0)} ms`)
  }
  return fullRun
}

// Two greedy players, up to and including the move that empties the bag.
let endgame
function playToEmptyBag() {
  if (endgame) return endgame
  const rng = createRng(1)
  const bag = [...sampleRack(TILE_COUNTS, 100, rng)]
  const racks = { me: bag.splice(0, RACK_SIZE).join(''), opp: bag.splice(0, RACK_SIZE).join('') }
  const moves = []
  let current = emptyBoard()
  let player = 'me'
  while (bag.length > 0) {
    const best = generateMoves(current, racks[player], lexicon).reduce((a, b) => (a && a.score >= b.score ? a : b), null)
    if (best) {
      moves.push({ player, kind: 'play', row: best.row, col: best.col, dir: best.dir, word: best.word })
      current = applyPlay(current, best)
      racks[player] = best.leave + bag.splice(0, best.tiles.length).join('')
    } else {
      moves.push({ player, kind: 'pass' })
    }
    player = player === 'me' ? 'opp' : 'me'
  }
  endgame = { moves, board: current, racks, mover: player, other: player === 'me' ? 'opp' : 'me' }
  return endgame
}

test('createRng repeats for a seed, stays in [0, 1) and is evenly spread', () => {
  const a = createRng(7), b = createRng(7), c = createRng(8)
  const xs = Array.from({ length: 10000 }, a)
  expect(xs.slice(0, 20)).toEqual(Array.from({ length: 20 }, b))
  expect(xs.slice(0, 20)).not.toEqual(Array.from({ length: 20 }, c))
  expect(xs.every(x => x >= 0 && x < 1)).toBe(true)
  expect(xs.reduce((s, x) => s + x, 0) / xs.length).toBeCloseTo(0.5, 1)
})

test('positionSeed depends on the tiles, not on the order of the rack', () => {
  const at = word => applyPlay(emptyBoard(), { row: 7, col: 7, dir: 'across', word })
  expect(positionSeed(board, rack)).toBe(positionSeed(board, [...rack].reverse().join('')))
  expect(positionSeed(board, rack)).not.toBe(positionSeed(board, 'EGROFVA'))
  expect(positionSeed(board, rack)).not.toBe(positionSeed(emptyBoard(), rack))
  expect(positionSeed(at('AT'), rack)).not.toBe(positionSeed(at('aT'), rack))
})

test("sampleRack never deals a tile that isn't unseen", () => {
  const rng = createRng(1)
  for (let i = 0; i < 500; i++) {
    const dealt = sampleRack(unseen, 7, rng)
    expect(dealt.length).toBe(7)
    for (const t of dealt) expect(dealt.split(t).length - 1).toBeLessThanOrEqual(unseen[t])
  }
  expect(sorted(sampleRack({ E: 2, '?': 1 }, 7, rng))).toBe('?EE')
})

test('sampleRack deals each tile as often as it is left', () => {
  const rng = createRng(2)
  const n = 20000
  const dealt = {}
  for (let i = 0; i < n; i++) for (const t of sampleRack(unseen, 7, rng)) dealt[t] = (dealt[t] ?? 0) + 1
  const total = tileList(unseen).length
  for (const t in unseen) {
    const expected = 7 * unseen[t] / total
    expect(Math.abs((dealt[t] ?? 0) / n - expected)).toBeLessThan(0.03)
  }
})

test('phaseFrom: what still counts, from the tiles on the board after each move', () => {
  expect(phaseFrom([], [], 'me')).toEqual(both)
  expect(phaseFrom([80, 85], ['me', 'opp'], 'me')).toEqual(both)
  expect(phaseFrom([80, 87], ['me', 'opp'], 'me')).toEqual({ replyCounts: true, leaveCounts: false }) // opp emptied it: my final turn, then theirs
  expect(phaseFrom([87, 90], ['me', 'opp'], 'me')).toEqual(none)       // I emptied it, they had theirs
  expect(phaseFrom([80, 87], ['me', 'opp'], 'opp')).toEqual(none)      // out of order or over
})

test('phaseFrom: exactly 86 tiles empties the bag, for either player, and a pass is a turn', () => {
  expect(phaseFrom([86], ['me'], 'opp')).toEqual({ replyCounts: true, leaveCounts: false })
  expect(phaseFrom([80, 86, 86], ['me', 'opp', 'me'], 'opp')).toEqual(none) // I passed: their final turn
  expect(phaseFrom([80, 86, 86, 90], ['me', 'opp', 'me', 'opp'], 'me')).toEqual(none) // over
})

test('gamePhase reads the phase from a move log', () => {
  expect(gamePhase([])).toEqual(both)
  expect(gamePhase(game.moves)).toEqual(both)
  const { moves, mover, other } = playToEmptyBag()
  expect(gamePhase(moves.slice(0, -1), other)).toEqual(both)
  expect(gamePhase(moves, mover)).toEqual({ replyCounts: true, leaveCounts: false })
  expect(gamePhase(moves, other)).toEqual(none)
  expect(gamePhase([...moves, { player: mover, kind: 'pass' }], other)).toEqual(none)
}, SLOW)

test("a play that opens the board ranks below one that doesn't", () => {
  const all = generateMoves(board, rack, lexicon)
  const pick = (word, row, col) => ({ ...all.find(p => p.word === word && p.row === row && p.col === col && p.dir === 'down'), score: 20, leave: '' })
  const plays = [pick('GIVE', 0, 10), pick('VOG', 4, 5)]
  expect(plays.map(p => p.word)).toEqual(['GIVE', 'VOG'])
  const result = simulateReplies({ ...position, plays, blockWeight: 1 })
  expect(result.racks).toBe(30) // 10 plays or fewer: all are finalists
  expect(result.plays.map(p => p.word)).toEqual(['VOG', 'GIVE'])
  expect(result.plays[1].reply - result.plays[0].reply).toBeGreaterThanOrEqual(4)
}, SLOW)

test('rounds: 5 racks for every play, 30 for the best 10', () => {
  const { plays, racks } = runAll()
  expect(racks).toBe(30)
  expect(plays.map(p => p.racks)).toEqual([...Array(10).fill(30), ...Array(20).fill(5)])
  const finalists = plays.slice(0, 10), rest = plays.slice(10)
  expect(finalists.map(p => p.value)).toEqual(byValue(finalists))
  expect(rest.map(p => p.value)).toEqual(byValue(rest))
  for (const p of plays) expect(p.value).toBeCloseTo(p.score + leaveValue(p.leave, unseen) - 0.7 * p.reply, 9)
}, SLOW)

test('reply is the average best reply over the same racks for every play', () => {
  const { plays } = runAll()
  const rng = createRng(positionSeed(board, rack))
  const racks = Array.from({ length: 30 }, () => sampleRack(unseen, 7, rng))
  for (const play of [plays[0], plays[10], plays[29]]) {
    const after = applyPlay(board, play)
    const best = racks.slice(0, play.racks).map(r => generateMoves(after, r, lexicon).reduce((m, p) => Math.max(m, p.score), 0))
    expect(play.reply).toBeCloseTo(best.reduce((a, b) => a + b, 0) / play.racks, 9)
  }
}, SLOW)

test('the finalists are the best 10 after round one', () => {
  let t = 0
  const roundOne = simulateReplies({ ...position, plays: top30, now: () => t++, deadline: 30 * 5 })
  expect(roundOne.racks).toBe(5)
  const words = plays => plays.map(p => `${p.word} ${p.row} ${p.col} ${p.dir}`)
  expect(roundOne.plays.map(p => p.value)).toEqual(byValue(roundOne.plays))
  expect(words(runAll().plays.slice(0, 10)).sort()).toEqual(words(roundOne.plays.slice(0, 10)).sort())
  expect(runAll().plays.slice(10)).toEqual(roundOne.plays.slice(10))
}, SLOW)

test('same position, same result, whatever order the plays and rack come in', () => {
  const boardBefore = structuredClone(board), playsBefore = structuredClone(top30)
  const again = simulateReplies({ ...position, rack: [...rack].reverse().join(''), plays: [...top30].reverse() })
  expect(again).toEqual(runAll())
  expect(board).toEqual(boardBefore) // and the inputs are left alone
  expect(top30).toEqual(playsBefore)
}, SLOW)

test('out of time: null in round one, only racks every finalist finished in round two', () => {
  const run = deadline => {
    let t = 0
    return simulateReplies({ ...position, plays: top30, now: () => t++, deadline })
  }
  expect(run(0)).toBe(null)
  expect(run(100)).toBe(null)
  expect(run(149)).toBe(null) // one search short of finishing round one
  const { plays, racks } = run(150 + 10 * 2 + 5) // half way through the eighth rack
  expect(racks).toBe(7)
  expect(plays.map(p => p.racks)).toEqual([...Array(10).fill(7), ...Array(20).fill(5)])
  const finalists = plays.slice(0, 10)
  expect(finalists.map(p => p.value)).toEqual(byValue(finalists))
  // The dropped rack leaves no trace in the averages.
  const rng = createRng(positionSeed(board, rack))
  const dealt = Array.from({ length: 7 }, () => sampleRack(unseen, 7, rng))
  for (const p of finalists) {
    const find = createReplyFinder(applyPlay(board, p), lexicon)
    expect(p.reply).toBeCloseTo(dealt.reduce((sum, r) => sum + find(r), 0) / 7, 9)
  }
}, SLOW)

test('known opponent rack: one exact search per play', () => {
  const { board: late, racks, mover, other, moves } = playToEmptyBag()
  const left = tileList(unseenTiles(late, racks[mover]))
  expect(sorted(left)).toBe(sorted(racks[other]))
  expect(bagCount(late, racks[mover])).toBe(0)
  const plays = rankMoves(generateMoves(late, racks[mover], lexicon), 30)
  expect(plays.length).toBeGreaterThan(10) // more than the finalists, so "all candidates" is tested
  const result = simulateReplies({ board: late, rack: racks[mover], plays, lexicon, blockWeight: 1, phase: gamePhase(moves, mover), leaveOf: leaveValue })
  expect(result.racks).toBe(1)
  expect(result.plays.length).toBe(plays.length)
  for (const p of result.plays) {
    expect(p.racks).toBe(1)
    expect(p.reply).toBe(createReplyFinder(applyPlay(late, p), lexicon)(left))
    expect(p.value).toBe(p.score - p.reply)
  }
  expect(result.plays.map(p => p.value)).toEqual(byValue(result.plays))
}, SLOW)

test('phase: replies and the leave are left out when they do not count', () => {
  const run = phase => simulateReplies({ ...position, plays: top30, phase, leaveOf: leaveValue, deadline: 0 }) // no searches, so no deadline
  const noReply = run({ replyCounts: false, leaveCounts: true })
  expect(noReply.racks).toBe(0)
  expect(noReply.plays.length).toBe(30)
  for (const p of noReply.plays) {
    expect([p.reply, p.racks]).toEqual([0, 0])
    expect(p.value).toBe(p.score + leaveValue(p.leave))
  }
  expect(noReply.plays.map(p => p.value)).toEqual(byValue(noReply.plays))
  for (const p of run(none).plays) expect(p.value).toBe(p.score)
})

test('ties break by score, word, row, col, then dir', () => {
  const play = (score, leave, word, row, col, dir) => ({ score, leave, word, row, col, dir })
  const expected = [
    play(12, 'Q', 'ZED', 0, 0, 'across'),
    play(10, '', 'ADZ', 9, 0, 'across'),
    play(10, '', 'ZED', 2, 10, 'down'),
    play(10, '', 'ZED', 10, 2, 'across'),
    play(10, '', 'ZED', 10, 11, 'across'),
    play(10, '', 'ZED', 10, 11, 'down'),
  ]
  const order = plays => simulateReplies({ ...position, plays, phase: { replyCounts: false, leaveCounts: true }, leaveOf: l => (l === 'Q' ? -2 : 0) })
    .plays.map(({ value, reply, racks, ...p }) => p)
  expect(order(expected)).toEqual(expected)
  expect(order([...expected].reverse())).toEqual(expected)
})

test('a rack that cannot exist gives null, and no plays gives an empty result', () => {
  const plays = generateMoves(emptyBoard(), 'QQQEEEE', createLexicon(['EE']))
  expect(plays.length).toBeGreaterThan(0)
  expect(simulateReplies({ ...position, board: emptyBoard(), rack: 'QQQEEEE', plays })).toBe(null)
  expect(simulateReplies({ ...position, plays: [] })).toEqual({ plays: [], racks: 0 })
})

test('leaving out leaveOf throws, even when the leave does not count', () => {
  const { leaveOf, ...rest } = position
  expect(() => simulateReplies({ ...rest, plays: top30 })).toThrow(TypeError)
  expect(() => simulateReplies({ ...rest, plays: [], phase: none })).toThrow('leaveOf')
})

test('the shipped strategy still ranks without replies', () => {
  expect(STRATEGY).toEqual({ blockWeight: 0.7, useReplies: false, useUnseenLeave: false })
})
