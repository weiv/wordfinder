import { test, expect } from 'bun:test'
import {
  playGame, playPair, recordPositions, fitMiss, scoreRatio, summarize, verdict,
  resultLine, readResults, pairedDifferences,
} from './selfplay.js'
import { makeRanker } from './rankers.js'
import { createLexicon } from '../../src/crossplay/lexicon.js'
import { emptyBoard, applyPlay, replay } from '../../src/crossplay/board.js'
import { generateMoves } from '../../src/crossplay/movegen.js'
import { rankMoves, leaveValue } from '../../src/crossplay/ranking.js'
import { unseenTiles } from '../../src/crossplay/tiles.js'
import { TILE_COUNTS, RACK_SIZE } from '../../src/crossplay/rules.js'
import { WORDS } from '../../src/data/words.js'

const SLOW = 60000 // ms, for tests that play whole games

const lexicon = createLexicon(WORDS)
const shortWords = createLexicon(WORDS.filter(w => w.length <= 3)) // quick games that get stuck
const noWords = createLexicon(['QQQQQ'])
const current = makeRanker('current')

const ALL_TILES = Object.values(TILE_COUNTS).reduce((a, b) => a + b, 0)
const boardTiles = board => board.filter(Boolean).map(c => (c.blank ? '?' : c.letter))
const bagSize = board => Math.max(0, ALL_TILES - 2 * RACK_SIZE - boardTiles(board).length)
const overused = tiles => Object.keys(TILE_COUNTS)
  .filter(t => [...tiles].filter(x => x === t).length > TILE_COUNTS[t])

// `ranker`, noting everything it is told.
const spyOn = (ranker, seen) => view => { seen.push(view); return ranker(view) }

function checkGame({ scores, moves, racks }) {
  const { board, results, totals } = replay(moves)
  expect(results.filter(r => r.error)).toEqual([])
  expect([totals.me, totals.opp]).toEqual(scores)
  expect(overused([...boardTiles(board), ...racks.join('')])).toEqual([])
  expect(moves.map(m => m.player)).toEqual(moves.map((_, i) => (i % 2 ? 'opp' : 'me')))

  let scoreless = 0
  let emptiedAt = -1
  moves.forEach((move, i) => {
    expect(scoreless).toBeLessThan(4)
    scoreless = results[i].score > 0 ? 0 : scoreless + 1
    const bagBefore = bagSize(replay(moves.slice(0, i)).board)
    if (move.kind === 'swap') expect(bagBefore).toBeGreaterThanOrEqual(RACK_SIZE)
    if (move.kind === 'pass') expect(bagBefore).toBeLessThan(RACK_SIZE)
    if (emptiedAt === -1 && bagSize(replay(moves.slice(0, i + 1)).board) === 0) emptiedAt = i
  })
  if (emptiedAt === -1) expect(scoreless).toBe(4)
  else expect(moves.length - 1 - emptiedAt).toBe(2)
  return emptiedAt === -1 ? 'stuck' : 'bag emptied'
}

test('a ranker against itself averages zero', () => {
  for (let seed = 1; seed <= 5; seed++) expect(playPair(current, current, seed, lexicon)).toBe(0)
}, SLOW)

test('a pair margin is the first ranker\'s, averaged over both seatings', () => {
  const worst = ({ plays }) => plays.reduce((low, p) => (!low || p.score < low.score ? p : low), null)
  const asFirst = playGame({ first: current, second: worst, dealSeed: 3, lexicon: shortWords }).scores
  const asSecond = playGame({ first: worst, second: current, dealSeed: 3, lexicon: shortWords }).scores
  const margin = ((asFirst[0] - asFirst[1]) + (asSecond[1] - asSecond[0])) / 2
  expect(margin).toBeGreaterThan(0)
  expect(playPair(current, worst, 3, shortWords)).toBe(margin)
  expect(playPair(worst, current, 3, shortWords)).toBe(-margin)
}, SLOW)

test('games are legal and finish', () => {
  for (const dealSeed of [1, 2]) {
    expect(checkGame(playGame({ first: current, second: current, dealSeed, lexicon }))).toBe('bag emptied')
  }
}, SLOW)

test('games with few legal plays swap, pass and still finish', () => {
  const endings = new Set()
  const kinds = new Set()
  for (let dealSeed = 1; dealSeed <= 12; dealSeed++) {
    const game = playGame({ first: current, second: current, dealSeed, lexicon: shortWords })
    endings.add(checkGame(game))
    for (const m of game.moves) kinds.add(m.kind)
  }
  expect([...kinds].sort()).toEqual(['pass', 'play', 'swap'])
  expect(endings.has('bag emptied')).toBe(true)
}, SLOW)

test('a swap draws new tiles before the old ones go back', () => {
  for (let dealSeed = 1; dealSeed <= 50; dealSeed++) {
    const seen = []
    const watched = spyOn(current, seen)
    const { moves, scores, racks } = playGame({ first: watched, second: watched, dealSeed, lexicon: noWords })
    expect(moves).toEqual(['me', 'opp', 'me', 'opp'].map(player => ({ player, kind: 'swap' })))
    expect(scores).toEqual([0, 0])
    expect(overused(racks.join(''))).toEqual([])
    // The first swap's new tiles can't include any that were just handed back.
    expect(overused(seen[0].rack + seen[1].rack + seen[2].rack)).toEqual([])
  }
})

test('the deal depends on the seed alone, not on who sits where', () => {
  const openingRacks = (first, second, dealSeed) => {
    const seen = []
    playGame({ first: spyOn(first, seen), second: spyOn(second, seen), dealSeed, lexicon: noWords })
    return seen.map(v => v.rack)
  }
  const human = makeRanker('human', { miss: 0.5 })
  expect(openingRacks(current, human, 7)).toEqual(openingRacks(human, current, 7))
  expect(openingRacks(current, human, 7)).not.toEqual(openingRacks(current, human, 8))
})

test('a ranker sees only what its player can see', () => {
  const seen = []
  const watched = spyOn(current, seen)
  const { moves } = playGame({ first: watched, second: watched, dealSeed: 1, lexicon: shortWords })
  seen.forEach((view, i) => {
    expect(Object.keys(view).sort()).toEqual(['board', 'lexicon', 'moves', 'player', 'plays', 'rack'])
    expect(view.player).toBe(i % 2 ? 'opp' : 'me')
    expect(view.moves).toEqual(moves.slice(0, i))
    expect(view.board).toEqual(replay(view.moves).board)
    expect(view.plays).toEqual(generateMoves(view.board, view.rack, shortWords))
  })
  const logged = new Set(moves.flatMap(m => Object.keys(m)))
  expect([...logged].sort()).toEqual(['col', 'dir', 'kind', 'player', 'row', 'word'])
}, SLOW)

test('a ranker that finds nothing among legal plays is an error, not a pass', () => {
  expect(() => playGame({ first: () => null, second: current, dealSeed: 1, lexicon })).toThrow('no play')
})

// The two last turns of a game, where one exact reply decides `replies`.
const finalTurns = dealSeed => {
  const seen = []
  const watched = spyOn(current, seen)
  playGame({ first: watched, second: watched, dealSeed, lexicon })
  return seen.slice(-2)
}

test('replies charges the weight times the opponent\'s best reply, for either player', () => {
  const bestScore = plays => Math.max(0, ...plays.map(p => p.score))
  const players = [10, 46].map(dealSeed => {
    const [beforeLast, last] = finalTurns(dealSeed)
    const valueOf = p => p.score - 0.7 * bestScore(generateMoves(applyPlay(beforeLast.board, p), last.rack, lexicon))
    const best = Math.max(...rankMoves(beforeLast.plays, 30).map(valueOf))
    // In these deals neither today's pick nor the highest score is right.
    expect(valueOf(current(beforeLast))).toBeLessThan(best)
    expect(valueOf(rankMoves(beforeLast.plays, 1, () => 0)[0])).toBeLessThan(best)
    for (const name of ['replies', 'both']) {
      const ranker = makeRanker(name, { blockWeight: 0.7 })
      expect(valueOf(ranker(beforeLast))).toBeCloseTo(best, 9)
      expect(ranker(last).score).toBe(bestScore(last.plays)) // nothing comes after it
    }
    return beforeLast.player
  })
  expect(players).toEqual(['opp', 'me'])
}, SLOW)

test('leave and both use the unseen tiles; current and replies do not', () => {
  const board = emptyBoard()
  const rack = 'UWMRHAI'
  const unseen = unseenTiles(board, rack)
  const plays = generateMoves(board, rack, lexicon)
  const best = leaveOf => plays.reduce((top, p) => (p.score + leaveOf(p.leave) > top.score + leaveOf(top.leave) ? p : top))
  const today = best(l => leaveValue(l)), withUnseen = best(l => leaveValue(l, unseen))
  const view = { board, rack, moves: [], player: 'me', plays: [today, withUnseen], lexicon }
  expect(today.word).not.toBe(withUnseen.word)
  const pick = name => makeRanker(name, { blockWeight: 0 })(view).word // weight 0: only the leave decides
  expect(pick('current')).toBe(today.word)
  expect(pick('replies')).toBe(today.word)
  expect(pick('leave')).toBe(withUnseen.word)
  expect(pick('both')).toBe(withUnseen.word)
}, SLOW)

test('makeRanker refuses unknown names and missing settings', () => {
  expect(() => makeRanker('best')).toThrow('Unknown ranker')
  expect(() => makeRanker('replies')).toThrow('blockWeight')
  expect(() => makeRanker('both', { miss: 0.5 })).toThrow('blockWeight')
  expect(() => makeRanker('human', { blockWeight: 0.7 })).toThrow('miss')
})

const made = (word, score) => ({ row: 7, col: 7, dir: 'across', word, score, tiles: word, leave: '' })
const humanPick = (miss, plays, rack = 'ABCDEFG') =>
  makeRanker('human', { miss })({ board: emptyBoard(), rack, moves: [], player: 'me', plays, lexicon }).word

test('human overlooks a word wherever and however it is played', () => {
  const plays = [made('CAT', 30), made('cAT', 20), made('DOG', 5), made('AT', 1)]
  const misses = Array.from({ length: 101 }, (_, i) => i / 100)
  const picks = misses.map(miss => humanPick(miss, plays))
  expect(picks[0]).toBe('CAT')
  expect(picks).not.toContain('cAT')
  expect(picks.at(-1)).toBe('AT') // everything overlooked: the lowest-scoring play
})

test('human overlooks repeatably, at the asked rate, and only more words as miss rises', () => {
  const racks = Array.from({ length: 400 }, (_, i) => String(i))
  const noticed = miss => racks.filter(rack => humanPick(miss, [made('CAT', 30), made('AT', 1)], rack) === 'CAT')
  const at30 = noticed(0.3)
  expect(noticed(0.3)).toEqual(at30)
  expect(Math.abs(at30.length / racks.length - 0.7)).toBeLessThan(0.08)
  const at60 = noticed(0.6)
  expect(at60.length).toBeLessThan(at30.length)
  expect(at60.every(rack => at30.includes(rack))).toBe(true)
  const words = Array.from({ length: 400 }, (_, i) => made(`W${i}`, 10))
  const byWord = words.filter(w => humanPick(0.3, [w, made('AT', 1)]) === w.word)
  expect(Math.abs(byWord.length / words.length - 0.7)).toBeLessThan(0.08)
})

test('human is fitted to a share of the best score', () => {
  const positions = recordPositions(40, lexicon)
  expect(positions).toHaveLength(40)
  const flawless = makeRanker('human', { miss: 0 })
  for (const p of positions) {
    const view = { ...p, plays: generateMoves(p.board, p.rack, lexicon), lexicon }
    expect(flawless(view)).toEqual(current(view))
  }
  const miss = fitMiss(0.7, positions, lexicon)
  expect(miss).toBeGreaterThan(0)
  expect(miss).toBeLessThan(1)
  expect(Math.abs(scoreRatio(makeRanker('human', { miss }), positions, lexicon) - 0.7)).toBeLessThan(0.03)
  expect(scoreRatio(current, positions, lexicon)).toBeLessThan(1)
  expect(fitMiss(1, positions, lexicon)).toBe(0) // even today's ranker gives up some points for its leave
}, SLOW)

test('summarize gives the mean, its standard error and the win rate', () => {
  const s = summarize([2, 4, 6])
  expect(s).toEqual({ count: 3, mean: 4, se: expect.any(Number), winRate: 1 })
  expect(s.se).toBeCloseTo(1.155, 3)
  expect(summarize([5, 0, -5, -5]).winRate).toBe(0.375)
})

test('verdict needs two standard errors either way', () => {
  expect(verdict({ mean: 2, se: 1 })).toBe('PASS')
  expect(verdict({ mean: 1.9, se: 1 })).toBe('UNCLEAR')
  expect(verdict({ mean: -1.9, se: 1 })).toBe('UNCLEAR')
  expect(verdict({ mean: -2, se: 1 })).toBe('FAIL')
  expect(verdict(summarize([9]))).toBe('UNCLEAR')    // one pair has no standard error
  expect(verdict(summarize([0, 0]))).toBe('UNCLEAR') // identical play is not better play
})

const run = { a: 'current', b: 'human', weight: 0.7, miss: 0.25 }
const line = (seed, margin, over = {}) => resultLine({ ...run, seed, margin, ...over })

test('results are read back by seed, without a torn last line', () => {
  const whole = line(1, 12.5) + line(3, -4)
  const expected = { margins: new Map([[1, 12.5], [3, -4]]), miss: 0.25, wholeLength: whole.length }
  const next = line(2, 7)
  for (const torn of ['', next.slice(0, 1), next.slice(0, 20), next.slice(0, -1)]) {
    expect(readResults(whole + torn, run)).toEqual(expected)
  }
  expect(readResults('', run)).toEqual({ margins: new Map(), miss: null, wholeLength: 0 })
  expect(readResults(next.slice(0, 20), run).margins.size).toBe(0)
})

test('results from another matchup, weight or miss rate are refused', () => {
  for (const over of [{ a: 'replies' }, { b: 'current' }, { weight: 0.6 }]) {
    expect(() => readResults(line(1, 1, over), run)).toThrow('line 1')
  }
  expect(() => readResults(line(1, 1) + line(2, 1, { miss: 0.3 }), run)).toThrow('line 2')
  expect(() => readResults('{"seed":1,\n' + line(2, 1), run)).toThrow('line 1')
  expect(() => readResults(line(1, NaN), run)).toThrow('line 1')
})

test('a seed run twice counts once, and must agree', () => {
  expect(readResults(line(1, 5) + line(1, 5), run).margins).toEqual(new Map([[1, 5]]))
  expect(() => readResults(line(1, 5) + line(1, 6), run)).toThrow('line 2')
})

test('paired differences use only the shared deals', () => {
  const newer = { margins: new Map([[1, 10], [2, 20], [4, 99]]), miss: 0.25 }
  const today = { margins: new Map([[2, 5], [1, 30], [3, 99]]), miss: 0.25 }
  expect(pairedDifferences(newer, today)).toEqual([-20, 15])
  expect(() => pairedDifferences(newer, { ...today, miss: 0.3 })).toThrow('different miss rates')
})
