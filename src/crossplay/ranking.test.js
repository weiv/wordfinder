import { test, expect } from 'bun:test'
import { leaveValue, rankMoves } from './ranking.js'
import { TILE_COUNTS } from './rules.js'

test('leave values: blank > S > 0 > Q; awkward leaves rate below good ones', () => {
  expect(leaveValue('?')).toBeGreaterThan(leaveValue('S'))
  expect(leaveValue('S')).toBeGreaterThan(0)
  expect(leaveValue('Q')).toBeLessThan(0)
  expect(leaveValue('UUV')).toBeLessThan(leaveValue('ERS'))
  expect(leaveValue('')).toBe(0)
})

test('rankMoves weighs the leave: 30 keeping a blank beats 31 keeping QUV', () => {
  const ranked = rankMoves([
    { word: 'AAA', score: 31, leave: 'QUV' },
    { word: 'BBB', score: 30, leave: '?' },
  ])
  expect(ranked.map(p => p.word)).toEqual(['BBB', 'AAA'])
  expect(ranked[0].equity).toBe(30 + leaveValue('?'))
})

test('ties break by score, then word', () => {
  const ranked = rankMoves([
    { word: 'ZED', score: 10, leave: '' },
    { word: 'ADZ', score: 10, leave: '' },
  ])
  expect(ranked.map(p => p.word)).toEqual(['ADZ', 'ZED'])
})

test('rankMoves with a limit returns the same top plays as a full sort, quickly', async () => {
  const { generateMoves } = await import('./movegen.js')
  const { createLexicon } = await import('./lexicon.js')
  const { emptyBoard } = await import('./board.js')
  const { WORDS } = await import('../data/words.js')
  const plays = generateMoves(emptyBoard(), '??AEIRS', createLexicon(WORDS))
  const full = rankMoves(plays).slice(0, 30)
  const t0 = performance.now()
  const top = rankMoves(plays, 30)
  const ms = performance.now() - t0
  console.log(`rank ${plays.length} plays, top 30: ${ms.toFixed(0)} ms`)
  expect(top).toEqual(full)
  expect(ms).toBeLessThan(60)
})

test('without unseen tiles, leave values are unchanged', () => {
  const now = { Q: -10, AEI: -0.5, BCD: -2.5, QU: -10, RT: 0, ERS: 10.5, UUV: -15.5, '?': 15 }
  for (const [leave, v] of Object.entries(now)) expect(leaveValue(leave)).toBe(v)
})

test('Q without U costs more once the U\'s and blanks are gone', () => {
  expect(leaveValue('Q', TILE_COUNTS)).toBe(-10)
  expect(leaveValue('Q', { ...TILE_COUNTS, U: 0, '?': 0 })).toBe(-13)
})

test('balance looks at the vowels likely to be drawn', () => {
  expect(leaveValue('AEI', TILE_COUNTS)).toBe(-0.1)
  expect(leaveValue('BCD', { A: 9, E: 12 })).toBe(-2.9)          // vowels coming: fine
  expect(leaveValue('BCD', { T: 6, N: 5, R: 6 })).toBe(-6.1)     // none coming: bad
})

test('an empty unseen pool does not divide by zero', () => {
  expect(Number.isFinite(leaveValue('BCD', {}))).toBe(true)
})

test('rankMoves uses the leave function it is given', () => {
  const plays = [{ word: 'AA', score: 10, leave: 'S' }, { word: 'BB', score: 12, leave: 'Q' }]
  expect(rankMoves(plays, 30, () => 0).map(p => p.word)).toEqual(['BB', 'AA'])
})
