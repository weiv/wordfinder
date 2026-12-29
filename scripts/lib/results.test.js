import { test, expect } from 'bun:test'
import {
  checkOrder, summarize, verdict, missingSeeds, resultLine, readResults, pairedGain, judge,
} from './results.js'
import { hashSources, isEngineSource } from './engine.js'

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

test('missingSeeds counts the gaps below the highest seed', () => {
  expect(missingSeeds([])).toBe(0)
  expect(missingSeeds([2, 1, 3])).toBe(0)
  expect(missingSeeds([5, 2, 1])).toBe(2)
  expect(missingSeeds([4])).toBe(3)
})

test('current goes last, and human after it', () => {
  for (const [a, b] of [
    ['replies', 'current'], ['final', 'human'], ['current', 'human'], ['replies', 'final'],
    ['current', 'current'], ['human', 'human'],
  ]) expect(() => checkOrder(a, b)).not.toThrow()
  expect(() => checkOrder('current', 'replies')).toThrow('run replies current')
  expect(() => checkOrder('human', 'leave')).toThrow('run leave human')
  expect(() => checkOrder('human', 'current')).toThrow('run current human')
})

const run = { a: 'current', b: 'human', weight: 0.7, miss: 0.25, engine: 'abc' }
const line = (seed, margin, over = {}) => resultLine({ ...run, seed, margin, ...over })

test('results are read back by seed, without a torn last line', () => {
  const whole = line(1, 12.5) + line(3, -4)
  const expected = { margins: new Map([[1, 12.5], [3, -4]]), miss: 0.25, engine: 'abc', wholeLength: whole.length }
  const next = line(2, 7)
  for (const torn of ['', next.slice(0, 1), next.slice(0, 20), next.slice(0, -1)]) {
    expect(readResults(whole + torn, run)).toEqual(expected)
  }
  expect(readResults('', run)).toEqual({ margins: new Map(), miss: null, engine: null, wholeLength: 0 })
  expect(readResults(next.slice(0, 20), run).margins.size).toBe(0)
})

test('results from another matchup, weight, miss rate or engine are refused', () => {
  for (const over of [{ a: 'replies' }, { b: 'current' }, { weight: 0.6 }, { engine: undefined }]) {
    expect(() => readResults(line(1, 1, over), run)).toThrow('line 1')
  }
  expect(() => readResults(line(1, 1) + line(2, 1, { miss: 0.3 }), run)).toThrow('line 2')
  expect(() => readResults(line(1, 1) + line(2, 1, { engine: 'def' }), run)).toThrow('line 2')
  expect(() => readResults('{"seed":1,\n' + line(2, 1), run)).toThrow('line 1')
  expect(() => readResults(line(1, NaN), run)).toThrow('line 1')
})

test('a seed run twice counts once, and must agree', () => {
  expect(readResults(line(1, 5) + line(1, 5), run).margins).toEqual(new Map([[1, 5]]))
  expect(() => readResults(line(1, 5) + line(1, 6), run)).toThrow('line 2')
})

const played = (margins, over = {}) => ({ margins: new Map(margins), miss: null, engine: 'abc', ...over })

test('a paired gain uses only the shared deals', () => {
  const newer = played([[1, 10], [2, 20], [4, 99]]), baseline = played([[2, 5], [1, 30], [3, 99]])
  expect(pairedGain(newer, baseline)).toEqual(new Map([[1, -20], [2, 15]]))
})

test('a paired gain needs the same human opponent and the same engine', () => {
  const newer = played([[1, 10]], { miss: 0.25 })
  expect(() => pairedGain(newer, played([[1, 5]], { miss: 0.3 }))).toThrow('different miss rates')
  expect(() => pairedGain(newer, played([[1, 5]], { miss: 0.25, engine: 'def' }))).toThrow('different source files')
})

test('judge compares each new ranker with the right baseline', () => {
  const deals = base => [[1, base], [2, base + 1], [3, base + 2]] // paired differences are constant
  const human = { miss: 0.25 }
  const rows = judge(new Map([
    ['final vs current', played(deals(1))],
    ['replies vs current', played(deals(5))],
    ['current vs human', played(deals(100), human)],
    ['final vs human', played(deals(102), human)],
    ['replies vs human', played(deals(90), human)],
    ['leave vs current', played([[1, 3], [4, 3]])],
  ]))
  const say = ({ ranker, over, against, summary, verdict, missing, problem }) =>
    [ranker, over, against, problem ?? `${summary.mean} ${verdict} ${missing}`].join(' | ')
  expect(rows.map(say)).toEqual([
    'final | current | current | 2 PASS 0',
    'final | current | human | 2 PASS 0',
    'leave | current | current | 3 PASS 2',
    'leave | current | human | needs leave vs human',
    'replies | current | current | 6 PASS 0',
    'replies | current | human | -10 FAIL 0',
    'replies | final | current | 4 PASS 0',
    'replies | final | human | -12 FAIL 0',
    'both | current | current | needs both vs current',
    'both | current | human | needs both vs human',
    'both | final | current | needs both vs current',
    'both | final | human | needs both vs human',
  ])
  expect(rows.every(r => r.refused === false)).toBe(true)
})

test('judge refuses a comparison across engines, and only that one', () => {
  const rows = judge(new Map([
    ['final vs current', played([[1, 1], [2, 2]], { engine: 'old' })],
    ['replies vs current', played([[1, 5], [2, 6]])],
  ]))
  const row = (ranker, over) => rows.find(r => r.ranker === ranker && r.over === over && r.against === 'current')
  expect(row('replies', 'final').refused).toBe(true)
  expect(row('replies', 'final').problem).toContain('different source files')
  expect(row('replies', 'current').verdict).toBe('PASS')
})

test('the engine hash covers the files that affect play', () => {
  const covered = [
    'src/crossplay/movegen.js', 'src/crossplay/simulate.js', 'src/crossplay/simulate.test.js', 'src/crossplay/strategy.js',
  ].filter(isEngineSource)
  expect(covered).toEqual(['src/crossplay/movegen.js', 'src/crossplay/simulate.js'])
})

test('the engine hash changes with any file\'s name or text, not with their order', () => {
  const a = { name: 'a.js', text: 'one' }, b = { name: 'b.js', text: 'two' }
  const hash = hashSources([a, b])
  expect(hash).toMatch(/^[0-9a-f]{12}$/)
  expect(hashSources([b, a])).toBe(hash)
  expect(hashSources([a, { ...b, text: 'two!' }])).not.toBe(hash)
  expect(hashSources([a, { ...b, name: 'c.js' }])).not.toBe(hash)
  expect(hashSources([a])).not.toBe(hash)
})
