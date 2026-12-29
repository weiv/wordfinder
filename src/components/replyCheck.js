// Checking the opponent's replies to the best moves: when to check, which list to show, and
// the worker that does it. No React here, so it can be tested without a browser.

import { RACK_SIZE } from '../crossplay/rules.js'

export const CHECK_MS = 6000 // a check stops itself after this, loading the dictionary included
export const GRACE_MS = 2000 // then this long for its answer to arrive before giving up on it

// Is this a finished turn to check, or is something still being typed or impossible?
// `overdrawn`: letters the rack has too many of.
export function canCheck({ rack, bag, editing, plays, overdrawn }) {
  const complete = rack.length === RACK_SIZE || (rack.length < RACK_SIZE && bag === 0)
  return complete && !editing && plays.length > 0 && overdrawn.length === 0
}

// Identifies what a check depends on by its contents: reloading a game from storage or
// correcting a score makes new objects for the same position.
export function checkKey(board, rack, phase) {
  const squares = board.map(c => (!c ? '.' : c.blank ? c.letter.toLowerCase() : c.letter)).join('')
  return [squares, rack, phase.replyCounts, phase.leaveCounts].join('|')
}

// The list to show: `base` until there is a result for this position. An open preview holds
// the order, so that nothing moves under a finger about to tap Play. `applied` is the key of
// the result on screen, or null; pass back what the last call returned.
export function shownMoves({ base, result, resultKey, key, previewing, applied }) {
  const show = result !== null && resultKey === key && (!previewing || applied === key)
  return show ? { plays: result.plays, applied: key } : { plays: base, applied: null }
}

// Runs one check at a time in a worker, which is kept for the next check while idle.
export function createChecker(startWorker) {
  let worker = null
  // For when no check is running: abandon a running one first.
  const stop = () => {
    worker?.terminate()
    worker = null
  }

  // Calls onDone({ key, result }) once; result is null if the check failed or ran out of
  // time. Returns a function that abandons the check if it is still running.
  function start(request, onDone) {
    let running = true
    const finish = result => {
      if (!running) return
      running = false
      clearTimeout(timer)
      onDone({ key: request.key, result })
    }
    const fail = () => {
      if (running) stop()
      finish(null)
    }
    const timer = setTimeout(fail, CHECK_MS + GRACE_MS)
    try {
      worker ??= startWorker()
      worker.onmessage = e => { if (e.data.key === request.key) finish(e.data.result) }
      worker.onerror = fail
      worker.postMessage({ ...request, deadline: Date.now() + CHECK_MS })
    } catch {
      fail()
    }
    return () => {
      if (!running) return
      running = false
      clearTimeout(timer)
      stop()
    }
  }

  return { start, stop }
}
