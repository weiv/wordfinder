// Crossplay games in browser storage. Functions take a Storage-like object
// ({ getItem, setItem }) so they can be tested without a browser.
//
// Game = { id, name, opponent, rack, moves: Move[], createdAt }

import { replay, evaluatePlay } from '../crossplay/board.js'
import { RACK_SIZE, BLANK } from '../crossplay/rules.js'

export const GAMES_KEY = 'crossplayGames'
export const ACTIVE_KEY = 'crossplayActiveGameId'

export function newGame(opponent = 'Opponent') {
  const name = opponent.trim() || 'Opponent'
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    opponent: name,
    rack: '',
    moves: [],
    createdAt: new Date().toISOString(),
  }
}

const isGame = g => g && typeof g.id === 'string' && typeof g.name === 'string'
  && Array.isArray(g.moves) && typeof g.rack === 'string'
const isMove = m => m && (m.player === 'me' || m.player === 'opp')
  && (m.kind === 'swap' || m.kind === 'pass'
    || (m.kind === 'play' && typeof m.word === 'string' && Number.isInteger(m.row) && Number.isInteger(m.col)))

export function loadGames(storage) {
  let games = null
  try { games = JSON.parse(storage.getItem(GAMES_KEY)) } catch { games = null }
  if (!Array.isArray(games)) games = []
  games = games.filter(isGame).map(g => ({ ...g, moves: g.moves.filter(isMove) }))
  if (games.length === 0) games = [newGame()]
  const stored = storage.getItem(ACTIVE_KEY)
  const activeId = games.some(g => g.id === stored) ? stored : games[0].id
  return { games, activeId }
}

export function saveGames(storage, games, activeId) {
  storage.setItem(GAMES_KEY, JSON.stringify(games))
  storage.setItem(ACTIVE_KEY, activeId)
}

// Log a move, with my rack as it was before the move (kept for later analysis). It is
// stored on the opponent's moves too: it says which tiles they couldn't have had.
// Omitted when no rack was entered. `rackAfter` is my rack afterwards, if it changed.
export function addMove(game, move, rackAfter = game.rack) {
  const logged = game.rack ? { ...move, rack: game.rack } : move
  return { ...game, moves: [...game.moves, logged], rack: rackAfter }
}

// Remove the last move. If it was my play, put its tiles back on the rack (up to 7).
export function undoLastMove(game) {
  if (!game.moves.length) return game
  const moves = game.moves.slice(0, -1)
  const last = game.moves[game.moves.length - 1]
  let rack = game.rack
  if (last.player === 'me' && last.kind === 'play') {
    const { board } = replay(moves)
    const r = evaluatePlay(board, last)
    if (r.ok) {
      const back = r.placed.map(t => (t.blank ? BLANK : t.letter)).join('')
      rack = (rack + back).slice(0, RACK_SIZE)
    }
  }
  return { ...game, moves, rack }
}

// Record (or clear, with null) the score Crossplay showed for move `index`.
export function setReported(game, index, value) {
  const moves = game.moves.map((m, i) => {
    if (i !== index) return m
    const { reported, ...rest } = m
    return value == null ? rest : { ...rest, reported: value }
  })
  return { ...game, moves }
}

// Replace the word of logged play `index` — used to mark or unmark blanks after the fact.
export function setMoveWord(game, index, word) {
  return { ...game, moves: game.moves.map((m, i) => (i === index ? { ...m, word } : m)) }
}

// ── Saved (archived) games ──────────────────────────────────────────────────
// Reset copies the game here before clearing it, so finished games can be
// reopened and analyzed later. Newest first, capped at ARCHIVE_MAX.

export const ARCHIVE_KEY = 'crossplayArchive'
export const ARCHIVE_MAX = 100

export function loadArchive(storage) {
  let list = null
  try { list = JSON.parse(storage.getItem(ARCHIVE_KEY)) } catch { list = null }
  if (!Array.isArray(list)) return []
  return list.filter(isGame).map(g => ({ ...g, moves: g.moves.filter(isMove) }))
}

// Save a copy of `game` (only if it has moves). Returns the new archive.
export function archiveGame(storage, game, now = new Date()) {
  const list = loadArchive(storage)
  if (!game.moves.length) return list
  const entry = { ...game, archivedAt: now.toISOString() }
  const next = [entry, ...list].slice(0, ARCHIVE_MAX)
  storage.setItem(ARCHIVE_KEY, JSON.stringify(next))
  return next
}

export function removeArchived(storage, index) {
  const next = loadArchive(storage).filter((_, i) => i !== index)
  storage.setItem(ARCHIVE_KEY, JSON.stringify(next))
  return next
}

// A fresh, editable game (new id) with the archived game's moves and rack.
export function reopenArchived(entry) {
  const g = newGame(entry.opponent ?? entry.name)
  return { ...g, rack: entry.rack, moves: entry.moves }
}

// Fix who made a move: flip move `index` between me and the opponent, or (index null) every move.
const other = p => (p === 'me' ? 'opp' : 'me')
export function flipMovePlayer(game, index = null) {
  return { ...game, moves: game.moves.map((m, i) => (index == null || i === index ? { ...m, player: other(m.player) } : m)) }
}

// Everything worth analysing, as one JSON-able object. Games are exported as stored
// (including each move's rack); games with no moves are left out.
export function buildExport(games, archive, now = new Date()) {
  return { version: 1, exportedAt: now.toISOString(), games: games.filter(g => g.moves.length), archive }
}

export function exportFileName(now = new Date()) {
  const p = n => String(n).padStart(2, '0')
  return `crossplay-games-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`
}
