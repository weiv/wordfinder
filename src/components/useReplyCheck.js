import { useEffect, useRef, useState } from 'react'
import { checkKey, createChecker, shownMoves } from './replyCheck.js'

const startWorker = () => new Worker(new URL('./replyWorker.js', import.meta.url), { type: 'module' })

// Checks the opponent's replies to `plays` (the first list) in the background while
// `enabled`, and gives the list to show. `phase` is gamePhase's; `previewing` holds the
// order. status: 'checking' until the checked list is on screen, then 'done'; 'idle' when
// there is nothing to check or the check failed.
export default function useReplyCheck({ board, rack, phase, plays, enabled, previewing }) {
  const key = checkKey(board, rack, phase)
  const [outcome, setOutcome] = useState({ key: null, result: null }) // of the last check to end
  const appliedRef = useRef(null)
  const checkerRef = useRef(null)
  checkerRef.current ??= createChecker(startWorker)

  // The key stands for the board, rack, phase and plays, so only a new position starts or
  // abandons a check.
  const toCheck = enabled && outcome.key !== key ? key : null
  useEffect(() => {
    if (toCheck === null) return
    return checkerRef.current.start({ key: toCheck, board, rack, plays, phase }, setOutcome)
  }, [toCheck])
  useEffect(() => () => checkerRef.current.stop(), [])

  const shown = shownMoves({
    base: plays, result: outcome.result, resultKey: outcome.key, key, previewing, applied: appliedRef.current,
  })
  useEffect(() => { appliedRef.current = shown.applied })

  const waiting = toCheck !== null || (outcome.key === key && outcome.result !== null)
  return { plays: shown.plays, status: shown.applied ? 'done' : waiting ? 'checking' : 'idle' }
}
