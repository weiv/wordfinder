import { useEffect, useMemo, useRef, useState } from 'react'
import { checkKey, createChecker, needsCheck, pageAfter, shownMoves } from './replyCheck.js'

const startWorker = () => new Worker(new URL('./replyWorker.js', import.meta.url), { type: 'module' })

const isVisible = () => document.visibilityState === 'visible'

// Whether the page is on screen, and which visit this is (see pageAfter).
function usePage() {
  const [page, setPage] = useState(() => ({ visible: isVisible(), visit: 0 }))
  useEffect(() => {
    const onVisibility = () => setPage(p => pageAfter(p, isVisible()))
    // Only a return from the back/forward cache: pageshow also ends every normal load.
    const onPageShow = e => { if (e.persisted) onVisibility() }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [])
  return page
}

// Checks the opponent's replies to `plays` (the first list) in the background while
// `enabled`, and gives the list to show. `phase` is gamePhase's; `previewing` holds the
// order. status: 'checking' until there is a result, 'held' while a preview keeps the old
// order, 'done' once the list is sorted by it; 'idle' when there is nothing to check or the
// check failed.
export default function useReplyCheck({ board, rack, phase, plays, enabled, previewing }) {
  const key = checkKey(board, rack, phase)
  const [outcome, setOutcome] = useState({ key: null, result: null, visit: null }) // of the last check to end
  const page = usePage()
  const appliedRef = useRef(null)
  const checkerRef = useRef(null)
  checkerRef.current ??= createChecker(startWorker)

  // The key stands for the board, rack, phase and plays, so a check is only started or
  // abandoned for a new position, or when the page is hidden or shown.
  const toCheck = needsCheck({ enabled, key, page, outcome }) ? key : null
  useEffect(() => {
    if (toCheck === null) return
    return checkerRef.current.start({ key: toCheck, board, rack, plays, phase },
      ended => setOutcome({ ...ended, visit: page.visit }))
  }, [toCheck, page.visit])
  useEffect(() => () => checkerRef.current.stop(), [])

  // Memoized so that the plays, and what is worked out from them, stay the same objects
  // between renders. `applied` only changes along with the other inputs.
  const applied = appliedRef.current
  const shown = useMemo(
    () => shownMoves({ base: plays, result: outcome.result, resultKey: outcome.key, key, previewing, applied }),
    [plays, outcome, key, previewing, applied],
  )
  useEffect(() => { appliedRef.current = shown.applied })

  const status = shown.applied ? 'done' : shown.held ? 'held' : toCheck !== null ? 'checking' : 'idle'
  return { plays: shown.plays, status }
}
