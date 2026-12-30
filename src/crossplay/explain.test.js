import { test, expect } from 'bun:test'
import { valueParts, replySpots } from './explain.js'
import { replay } from './board.js'

const down = (word, row, col, score) => ({ word, row, col, dir: 'down', score })
const across = (word, row, col, score) => ({ word, row, col, dir: 'across', score })

// CAT in the middle; my play is CATS.
const { board } = replay([{ player: 'opp', kind: 'play', row: 7, col: 6, dir: 'across', word: 'CAT' }])
const cats = across('CATS', 7, 6, 8) // puts an S on J8

test('valueParts: whole points that add up, with the reply weighted', () => {
  const settings = { blockWeight: 0.8, leaveOf: leave => (leave === 'ERS' ? 10.5 : 0) }
  expect(valueParts({ score: 30, leave: 'ERS', reply: 46.4 }, settings)).toEqual({ score: 30, keep: 11, reply: 37, total: 4 })
  expect(valueParts({ score: 70, leave: '' }, settings)).toEqual({ score: 70, keep: 0, reply: null, total: 70 })
})

test('replySpots: the line used most, a typical reply there, and the highest one', () => {
  const replies = [down('SIT', 7, 9, 10), down('SAID', 7, 9, 20), down('SOAPIER', 7, 9, 60), across('AX', 6, 7, 70), null]
  const spots = replySpots(board, { ...cats, replies })
  expect(spots.racks).toBe(5)
  expect(spots.line).toEqual({ dir: 'down', index: 9, count: 3, example: replies[1] }) // average 30
  expect(spots.highest).toBe(replies[3])
})

test('replySpots: touching counts replies through, beside and not near the new tiles', () => {
  const through = down('SIT', 7, 9, 10)
  const beside = across('AX', 6, 9, 10)     // its A sits on top of the new S
  const oldTile = down('CAR', 7, 6, 10)     // uses the C that was already there
  expect(replySpots(board, { ...cats, replies: [through, beside, oldTile] }).touching).toBe(2)
})

test('replySpots: triple-word squares count only when a reply covers them with a new tile', () => {
  const far = down('SEVENTHS', 7, 9, 10)
  expect(replySpots(board, { ...cats, replies: [far] }).triple).toBeNull()
  const toEdge = across('CATSUITED', 7, 6, 50) // row 8 has no triple word
  const corner = across('TRIPLE', 0, 0, 40)
  const top = across('TEN', 0, 1, 12) // covers D1, not A1
  expect(replySpots(board, { ...cats, replies: [toEdge, corner, top] }).triple).toEqual({ row: 0, col: 3, count: 2 })
  const { board: taken } = replay([{ player: 'opp', kind: 'play', row: 7, col: 7, dir: 'down', word: 'AT' }])
  taken[3] = { letter: 'P', blank: false }
  expect(replySpots(taken, { ...across('ATE', 7, 7, 3), replies: [top] }).triple).toBeNull() // D1 was filled
})

test('replySpots: null when no rack can reply', () => {
  expect(replySpots(board, { ...cats, replies: [null, null] })).toBeNull()
})
