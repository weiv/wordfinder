import { test, expect, jest, spyOn } from 'bun:test'
import { canCheck, checkKey, pageAfter, needsCheck, shownMoves, createChecker, CHECK_MS, GRACE_MS } from './replyCheck.js'
import { replay } from '../crossplay/index.js'
import game from '../crossplay/fixtures/screenshot-game.json'

// canCheck

const ready = { rack: 'EGROFVI', bag: 67, editing: null, plays: [{ word: 'FORGIVER' }], overdrawn: [] }

test('canCheck: a full rack with plays, while nothing is being typed', () => {
  expect(canCheck(ready)).toBe(true)
  expect(canCheck({ ...ready, editing: 'rack' })).toBe(false)
  expect(canCheck({ ...ready, editing: 'move' })).toBe(false)
  expect(canCheck({ ...ready, plays: [] })).toBe(false)
  expect(canCheck({ ...ready, overdrawn: ['V'] })).toBe(false)
})

test('canCheck: a short rack only once the bag is empty, and never more than 7 tiles', () => {
  expect(canCheck({ ...ready, rack: 'EGROFV' })).toBe(false)
  expect(canCheck({ ...ready, rack: 'EGR', bag: 0 })).toBe(true)
  expect(canCheck({ ...ready, rack: 'EGROFVIS' })).toBe(false)
  expect(canCheck({ ...ready, rack: 'EGROFVIS', bag: 0 })).toBe(false)
})

// checkKey

const { board } = replay(game.moves)
const phase = { replyCounts: true, leaveCounts: true }
const key = checkKey(board, 'EGROFVI', phase)

test('checkKey: the same for equal contents', () => {
  expect(checkKey(structuredClone(board), 'EGROFVI', { ...phase })).toBe(key)
})

test('checkKey: changes with a tile, a blank, the rack or the phase', () => {
  const edited = change => {
    const copy = structuredClone(board)
    change(copy)
    return checkKey(copy, 'EGROFVI', phase)
  }
  const at = board.findIndex(Boolean)
  const others = [
    edited(b => { b[0] = { letter: 'A', blank: false } }),
    edited(b => { b[at].letter = 'Z' }),
    edited(b => { b[at].blank = true }),
    edited(b => { b[at + 1] = b[at]; b[at] = null }),
    checkKey(board, 'EGROFV', phase),
    checkKey(board, 'EGROFV?', phase),
    checkKey(board, 'EGROFVI', { ...phase, leaveCounts: false }),
    checkKey(board, 'EGROFVI', { ...phase, replyCounts: false }),
  ]
  expect(new Set([key, ...others]).size).toBe(others.length + 1)
})

// shownMoves

const base = [{ word: 'A' }, { word: 'B' }]
const result = { plays: [{ word: 'B', reply: 40 }, { word: 'A', reply: 50 }], racks: 30 }
const arrived = { base, result, resultKey: 'k', key: 'k', previewing: false, applied: null }

test('shownMoves: the first list until a result arrives, then the result', () => {
  expect(shownMoves({ ...arrived, result: null, resultKey: null })).toEqual({ plays: base, applied: null, held: false })
  expect(shownMoves(arrived)).toEqual({ plays: result.plays, applied: 'k', held: false })
})

test('shownMoves: a check that ended without a result leaves the first list', () => {
  expect(shownMoves({ ...arrived, result: null })).toEqual({ plays: base, applied: null, held: false })
})

test('shownMoves: a preview holds the order until it closes, but the replies come in', () => {
  const held = shownMoves({ ...arrived, previewing: true })
  expect(held).toEqual({ plays: [{ word: 'A', reply: 50 }, { word: 'B', reply: 40 }], applied: null, held: true })
  expect(shownMoves({ ...arrived, applied: held.applied }).plays).toBe(result.plays)
})

test('shownMoves: a result on screen stays when a preview opens', () => {
  expect(shownMoves({ ...arrived, previewing: true, applied: 'k' })).toEqual({ plays: result.plays, applied: 'k', held: false })
})

test("shownMoves: another position's result is never shown", () => {
  for (const previewing of [false, true]) {
    expect(shownMoves({ ...arrived, key: 'other', previewing, applied: 'k' })).toEqual({ plays: base, applied: null, held: false })
  }
})

// needsCheck, and the page being hidden and shown

const start = { visible: true, visit: 0 }
const hidden = pageAfter(start, false)
const back = pageAfter(hidden, true)
const none = { key: null, result: null, visit: null }
const failed = { key: 'k', result: null, visit: start.visit } // from a check started at `start`
const needs = (page, outcome, more) => needsCheck({ enabled: true, key: 'k', page, outcome, ...more })

test('needsCheck: a position without an outcome, if checking is enabled', () => {
  expect(needs(start, none)).toBe(true)
  expect(needs(start, { key: 'other', result, visit: 0 })).toBe(true)
  expect(needs(start, none, { enabled: false })).toBe(false)
})

test('needsCheck: hiding the page abandons a running check, and showing it starts another', () => {
  expect(needs(hidden, none)).toBe(false)
  expect(needs(back, none)).toBe(true)
  expect(back.visit).not.toBe(start.visit) // so a check that ran on while hidden is replaced
})

test('needsCheck: a check that failed around a hidden page is retried on return', () => {
  expect(needs(hidden, failed)).toBe(false)
  expect(needs(back, failed)).toBe(true) // whether it ended before or just after the return
  expect(needs(pageAfter(start, true), failed)).toBe(true) // the hiding went unnoticed
})

test('needsCheck: a check that failed while visible is not retried', () => {
  expect(needs(start, failed)).toBe(false)
  expect(needs(back, { ...failed, visit: back.visit })).toBe(false) // nor is a failed retry
})

test('needsCheck: a finished result is kept through hiding and showing', () => {
  const finished = { key: 'k', result, visit: start.visit }
  for (const page of [start, hidden, back]) expect(needs(page, finished)).toBe(false)
})

// createChecker, with a stand-in for the worker

function setup() {
  const workers = []
  const checker = createChecker(() => {
    const worker = { sent: [], ended: false, postMessage(m) { this.sent.push(m) }, terminate() { this.ended = true } }
    workers.push(worker)
    return worker
  })
  const outcomes = []
  const start = key => checker.start({ key, rack: 'ABC' }, outcome => outcomes.push(outcome))
  const answer = (worker, key) => worker.onmessage({ data: { key, result } })
  return { checker, workers, outcomes, start, answer }
}

test('createChecker: sends the position with a deadline and passes on the answer', () => {
  const { workers, outcomes, start, answer } = setup()
  const before = Date.now()
  start('a')
  const [message] = workers[0].sent
  expect(message).toMatchObject({ key: 'a', rack: 'ABC' })
  expect(message.deadline).toBeGreaterThanOrEqual(before + CHECK_MS)
  expect(message.deadline).toBeLessThanOrEqual(Date.now() + CHECK_MS)
  answer(workers[0], 'a')
  expect(outcomes).toEqual([{ key: 'a', result }])
})

test('createChecker: an idle worker is reused, a busy one is replaced', () => {
  const { workers, outcomes, start, answer } = setup()
  const abandonA = start('a')
  answer(workers[0], 'a')
  abandonA() // already answered: nothing to abandon
  const abandonB = start('b')
  expect(workers).toHaveLength(1)
  abandonB()
  expect(workers[0].ended).toBe(true)
  start('c')
  expect(workers).toHaveLength(2)
  answer(workers[0], 'b') // was already on its way
  expect(outcomes.map(o => o.key)).toEqual(['a'])
  answer(workers[1], 'c')
  expect(outcomes.map(o => o.key)).toEqual(['a', 'c'])
})

// Runs `fn` and returns what it passed to console.warn.
function warningsFrom(fn) {
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  try { fn(); return warn.mock.calls } finally { warn.mockRestore() }
}

test('createChecker: a worker that fails ends without a result, and the next check gets a new one', () => {
  const { workers, outcomes, start } = setup()
  start('a')
  const warnings = warningsFrom(() => workers[0].onerror({ message: 'out of memory' }))
  expect(warnings).toEqual([['Reply check failed:', 'out of memory']])
  expect(outcomes).toEqual([{ key: 'a', result: null }])
  expect(workers[0].ended).toBe(true)
  start('b')
  expect(workers).toHaveLength(2)
})

test('createChecker: no result where workers cannot be started', () => {
  const outcomes = []
  const error = new ReferenceError('Worker is not defined')
  const checker = createChecker(() => { throw error })
  const warnings = warningsFrom(() => checker.start({ key: 'a' }, outcome => outcomes.push(outcome)))
  expect(warnings).toEqual([['Reply check failed:', error]])
  expect(outcomes).toEqual([{ key: 'a', result: null }])
})

test('createChecker: gives up on a worker that never answers', () => {
  jest.useFakeTimers()
  try {
    const { workers, outcomes, start } = setup()
    start('a')
    jest.advanceTimersByTime(CHECK_MS + GRACE_MS - 1)
    expect(outcomes).toEqual([])
    jest.advanceTimersByTime(1)
    expect(outcomes).toEqual([{ key: 'a', result: null }])
    expect(workers[0].ended).toBe(true)
  } finally { jest.useRealTimers() }
})

test('createChecker: stop ends an idle worker, and later checks still work', () => {
  const { checker, workers, outcomes, start, answer } = setup()
  start('a')
  answer(workers[0], 'a')
  checker.stop()
  expect(workers[0].ended).toBe(true)
  start('b') // as when React's StrictMode runs effects twice
  answer(workers[1], 'b')
  expect(outcomes.map(o => o.key)).toEqual(['a', 'b'])
})
