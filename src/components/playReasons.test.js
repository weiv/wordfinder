import { test, expect } from 'bun:test'
import { rankReason, replyLines } from './playReasons.js'

const settings = { blockWeight: 0.8, leaveOf: leave => (leave === 'S' ? 6 : 0) }
const play = (word, score, reply, over) => {
  const p = { word, row: 1, col: 13, dir: 'down', score, leave: '', racks: 30, reply, ...over }
  return { ...p, value: p.score + settings.leaveOf(p.leave) - 0.8 * reply }
}
const reason = (p, ...others) => rankReason(p, [p, ...others], settings)

test('rankReason: the top play against the next best, and the rest against the top', () => {
  const asternal = play('ASTERNAL', 70, 46), sternal = play('STERNAL', 75, 56), low = play('RAT', 9, 40)
  expect(reason(asternal, low, sternal)).toBe('Ahead of STERNAL N2: gives them 10 less, but scores 5 less.')
  expect(reason(sternal, low, asternal)).toBe('Behind ASTERNAL N2: gives them 10 more, but scores 5 more.')
  expect(reason(low, asternal, sternal)).toBe('Behind ASTERNAL N2: scores 61 less, but gives them 6 less.')
})

test('rankReason: kept tiles, one-sided differences and near ties', () => {
  const plain = play('CAT', 20, 40)
  expect(reason(play('ACT', 24, 40, { leave: 'S' }), plain)).toBe('Ahead of CAT N2: scores 4 more and keeps better tiles.')
  expect(reason(play('ACT', 21, 40), plain)).toBe('About level with CAT N2: scores 1 more.')
  expect(reason(play('ACT', 20, 40), plain)).toBe('About level with CAT N2.')
  expect(reason(plain)).toBeNull()
})

test('rankReason: before the check only the score and kept tiles are compared', () => {
  const first = { word: 'ACT', row: 1, col: 13, dir: 'down', score: 20, leave: 'S', equity: 26 }
  const second = { word: 'CAT', row: 1, col: 13, dir: 'down', score: 22, leave: '', equity: 22 }
  expect(rankReason(first, [first, second], settings)).toBe('Ahead of CAT N2: keeps better tiles, but scores 2 less.')
})

test('rankReason: a play that only had the quick check says so, whatever its total', () => {
  const quick = play('ZAP', 90, 10, { racks: 5 })
  expect(reason(quick, play('CAT', 20, 40))).toBe("Fell behind in a quick check of 5 racks, so it wasn't checked further.")
  expect(reason(play('CAT', 20, 40), quick)).toBeNull() // and nothing is compared with it
})

const judy = { word: 'JUDY', row: 14, col: 11, dir: 'across', score: 54 }
const tokers = { word: 'tOKERS', row: 9, col: 11, dir: 'down', score: 71 }
const spots = {
  racks: 30, line: { dir: 'across', index: 14, count: 14, example: judy },
  triple: { row: 14, col: 11, count: 18 }, touching: 15, highest: tokers,
}

test('replyLines: where, the triple word, whether it is your doing, and the highest', () => {
  expect(replyLines(spots)).toEqual([
    'Most often in row 15 (14 of 30 racks), like JUDY 15L for 54.',
    'They reach the 3W at L15 with 18 of 30.',
    "15 of 30 use or touch the tiles you'd put down.",
    'Highest: TOKERS L10 for 71.',
  ])
})

test('replyLines: rare triples are left out, and untouched tiles say so', () => {
  const lines = replyLines({ ...spots, line: { ...spots.line, dir: 'down', index: 0 }, triple: { ...spots.triple, count: 5 }, touching: 0 })
  expect(lines).toHaveLength(3)
  expect(lines[0]).toStartWith('Most often in column A ')
  expect(lines[1]).toBe("None use the tiles you'd put down: these spots are open anyway.")
})

test('replyLines: a known rack is stated as a fact, and no reply at all is said', () => {
  expect(replyLines({ ...spots, racks: 1 })).toEqual(['The bag is empty, so their best reply is known: TOKERS L10 for 71.'])
  expect(replyLines(null)).toEqual(['They could not play at all.'])
})
