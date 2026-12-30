import { useMemo } from 'react'
import { STRATEGY, replySpots } from '../crossplay/index.js'
import { valueParts } from '../crossplay/explain.js'
import { rankReason, replyLines } from './playReasons.js'

const signed = n => (n < 0 ? `−${-n}` : n > 0 ? `+${n}` : '0')

function Row({ label, value }) {
  return (
    <div className="flex gap-2">
      <span className="flex-1 min-w-0">{label}</span>
      <span className="flex-shrink-0 w-8 text-right font-semibold tabular-nums">{value}</span>
    </div>
  )
}

// Why the tapped play is where it is in the list, with the button to play it.
// leaveOf: what kept tiles are worth now (rankMoves'). leaveCounts: gamePhase's.
// unchecked: what to say while there is no reply to show.
export default function MoveReasons({ play, plays, board, leaveOf, leaveCounts, unchecked, onPlay }) {
  const settings = { blockWeight: STRATEGY.blockWeight, leaveOf }
  const parts = valueParts(play, settings)
  const checked = parts.reply !== null
  const reason = rankReason(play, plays, settings)
  // A quick check's few racks are too few to say where the replies go.
  const quick = checked && plays.some(p => p.racks > play.racks)
  const lines = useMemo(() => (checked && !quick ? replyLines(replySpots(board, play)) : []), [board, play, checked, quick])
  const percent = Math.round(STRATEGY.blockWeight * 100)

  return (
    <div className="mx-2 mb-1 px-2 py-1.5 rounded-b bg-amber-50 border border-t-0 border-amber-200 text-xs text-gray-700 flex flex-col gap-1.5">
      <div className="flex items-start gap-2">
        <p className="flex-1 min-w-0 font-semibold">{reason ?? 'The only play to consider.'}</p>
        <button onClick={onPlay} className="flex-shrink-0 px-3 h-8 rounded bg-wordle-green text-white font-bold">Play</button>
      </div>
      <div>
        <Row label="You score" value={parts.score} />
        <Row label={!leaveCounts ? 'Tiles you keep: worth nothing on your last turn'
          : play.leave ? `Tiles you keep: ${play.leave}` : 'You keep no tiles'} value={signed(parts.keep)} />
        {checked && <Row label={`Their reply: about ${Math.round(play.reply)}, counted at ${percent}%`} value={`−${parts.reply}`} />}
        <div className="border-t border-amber-200 mt-0.5 pt-0.5 font-semibold"><Row label="Worth" value={parts.total} /></div>
      </div>
      {!checked && <p className="text-gray-500">{unchecked}</p>}
      {lines.length > 0 && (
        <div>
          <p className="font-semibold">Where they'd answer{play.racks > 1 && ` (${play.racks} random racks tried)`}</p>
          {lines.map(line => <p key={line}>{line}</p>)}
        </div>
      )}
    </div>
  )
}
