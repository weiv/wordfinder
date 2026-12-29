// An open "enter Crossplay's score" box or blank editor points at one logged move. It
// remembers which game and which move, so it can tell when the log changed under it.
const sig = m => [m.player, m.kind, m.row, m.col, m.dir, String(m.word ?? '').toUpperCase()].join('|')

export function moveTarget(game, index, move = game?.moves?.[index]) {
  return { gameId: game?.id, index, sig: move ? sig(move) : null }
}

// True while the target still names the same move in the same game. A different game, a
// shorter log (undo, reset) or another move at that index (undo then log) ends it.
// Blank marking (letter case) and the reported score do not change a move's identity.
export function targetStillValid(target, game) {
  const move = game?.moves?.[target?.index]
  return !!move && target.gameId === game.id && target.sig === sig(move)
}
