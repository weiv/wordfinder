import { test, expect } from 'bun:test'
import { moveTarget, targetStillValid } from './moveEdit.js'

const mv = (word, row = 7) => ({ player: 'me', kind: 'play', row, col: 3, dir: 'across', word })
const game = (id, moves) => ({ id, moves })

test('stays valid when nothing relevant changed, including blank marking and a reported score', () => {
  const g = game('a', [mv('CAT'), mv('DOG', 8)])
  const t = moveTarget(g, 1)
  expect(targetStillValid(t, g)).toBe(true)
  expect(targetStillValid(t, game('a', [mv('CAT'), { ...mv('doG', 8), reported: 12 }]))).toBe(true)
  expect(targetStillValid(t, game('a', [mv('CAT'), mv('DOG', 8), mv('EEL', 9)]))).toBe(true)
})

test('ends on another game, even a longer one', () => {
  const t = moveTarget(game('a', [mv('CAT')]), 0)
  expect(targetStillValid(t, game('b', [mv('CAT'), mv('DOG', 8)]))).toBe(false)
})

test('ends when the log is shorter or a different move sits at the index', () => {
  const g = game('a', [mv('CAT'), mv('DOG', 8)])
  const t = moveTarget(g, 1)
  expect(targetStillValid(t, game('a', [mv('CAT')]))).toBe(false)
  expect(targetStillValid(t, game('a', [mv('CAT'), mv('EEL', 9)]))).toBe(false)
  expect(targetStillValid(t, game('a', []))).toBe(false)
  expect(targetStillValid(null, g)).toBe(false)
})

test('a target for a move not logged yet can be built from the move itself', () => {
  const g = game('a', [mv('CAT')])
  const t = moveTarget(g, 1, mv('DOG', 8))
  expect(targetStillValid(t, g)).toBe(false)
  expect(targetStillValid(t, game('a', [mv('CAT'), mv('DOG', 8)]))).toBe(true)
})
