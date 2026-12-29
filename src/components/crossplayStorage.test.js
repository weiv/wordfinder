import { test, expect } from 'bun:test'
import {
  newGame, loadGames, saveGames, undoLastMove, addMove, setReported, setMoveWord, GAMES_KEY, ACTIVE_KEY,
  loadArchive, archiveGame, removeArchived, reopenArchived, ARCHIVE_KEY, ARCHIVE_MAX, flipMovePlayer,
  buildExport, exportFileName,
} from './crossplayStorage.js'

function memoryStorage(init = {}) {
  const data = { ...init }
  return {
    getItem: k => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v) },
    removeItem: k => { delete data[k] },
  }
}

for (const [name, raw] of [['bad JSON', '{bad'], ['empty array', '[]'], ['missing', undefined]]) {
  test(`loadGames recovers from ${name}`, () => {
    const s = memoryStorage(raw === undefined ? {} : { [GAMES_KEY]: raw })
    const { games, activeId } = loadGames(s)
    expect(games.length).toBe(1)
    expect(games[0].moves).toEqual([])
    expect(activeId).toBe(games[0].id)
  })
}

test('loadGames falls back to the first game for an unknown active id', () => {
  const g = newGame('RudiB')
  const s = memoryStorage({ [GAMES_KEY]: JSON.stringify([g]), [ACTIVE_KEY]: 'nope' })
  expect(loadGames(s).activeId).toBe(g.id)
})

test('save then load round-trips', () => {
  const s = memoryStorage()
  const g = { ...newGame('Ann'), rack: 'ABC', moves: [{ player: 'opp', kind: 'pass' }] }
  saveGames(s, [g], g.id)
  expect(loadGames(s)).toEqual({ games: [g], activeId: g.id })
})

test('undo of my play returns its tiles to the rack', () => {
  const g = {
    ...newGame('RudiB'),
    rack: 'GRO',
    moves: [{ player: 'me', kind: 'play', row: 7, col: 6, dir: 'across', word: 'FIvE' }],
  }
  const u = undoLastMove(g)
  expect(u.moves).toEqual([])
  expect(u.rack).toBe('GROFI?E')
})

test("undo of the opponent's play leaves the rack alone", () => {
  const g = {
    ...newGame('RudiB'),
    rack: 'GRO',
    moves: [{ player: 'opp', kind: 'play', row: 7, col: 6, dir: 'across', word: 'FIVE' }],
  }
  expect(undoLastMove(g)).toMatchObject({ moves: [], rack: 'GRO' })
})

test('undo never overfills the rack', () => {
  const g = {
    ...newGame('RudiB'),
    rack: 'ABCDEF',
    moves: [{ player: 'me', kind: 'play', row: 7, col: 6, dir: 'across', word: 'FIVE' }],
  }
  expect(undoLastMove(g).rack.length).toBe(7)
})

test('loadGames drops malformed moves and nameless games instead of crashing later', () => {
  const good = newGame('Ann')
  const bad = { ...newGame('Bob'), moves: [null, { kind: 'play' }, { player: 'me', kind: 'pass' }] }
  const nameless = { ...newGame('X'), name: undefined }
  const s = memoryStorage({ [GAMES_KEY]: JSON.stringify([good, bad, nameless]) })
  const { games } = loadGames(s)
  expect(games.map(g => g.name)).toEqual(['Ann', 'Bob'])
  expect(games[1].moves).toEqual([{ player: 'me', kind: 'pass' }])
})

test('setReported records, changes and clears the Crossplay score of a move', () => {
  const g = { ...newGame('Ann'), moves: [{ player: 'me', kind: 'play', row: 7, col: 6, dir: 'across', word: 'CAT' }] }
  const a = setReported(g, 0, 7)
  expect(a.moves[0].reported).toBe(7)
  const b = setReported(a, 0, null)
  expect('reported' in b.moves[0]).toBe(false)
  expect(g.moves[0].reported).toBeUndefined() // original untouched
})

test('setMoveWord replaces the word of a logged play (e.g. marking a blank) and keeps other fields', () => {
  const g = { ...newGame('Luke'), moves: [
    { player: 'me', kind: 'play', row: 3, col: 7, dir: 'down', word: 'HERONRY' },
    { player: 'opp', kind: 'play', row: 4, col: 5, dir: 'across', word: 'QUERY', reported: 44 },
  ] }
  const u = setMoveWord(g, 1, 'QuERY')
  expect(u.moves[1]).toEqual({ player: 'opp', kind: 'play', row: 4, col: 5, dir: 'across', word: 'QuERY', reported: 44 })
  expect(u.moves[0]).toBe(g.moves[0])
  expect(g.moves[1].word).toBe('QUERY')
})

const someMoves = [{ player: 'me', kind: 'play', row: 7, col: 7, dir: 'across', word: 'CAT' }]

test('archiveGame saves a copy newest-first, skipping empty games', () => {
  const s = memoryStorage()
  expect(archiveGame(s, newGame('A'))).toEqual([])
  expect(s.getItem(ARCHIVE_KEY)).toBe(null)
  const a = { ...newGame('A'), moves: someMoves, rack: 'XYZ' }
  const b = { ...newGame('B'), moves: someMoves }
  archiveGame(s, a, new Date('2026-12-01T00:00:00Z'))
  archiveGame(s, b, new Date('2026-12-02T00:00:00Z'))
  const list = loadArchive(s)
  expect(list.map(g => g.name)).toEqual(['B', 'A'])
  expect(list[1]).toMatchObject({ rack: 'XYZ', moves: someMoves, archivedAt: '2026-12-01T00:00:00.000Z' })
})

test('archiving the same game twice (reset, replay, reset) keeps both copies', () => {
  const s = memoryStorage()
  const a = { ...newGame('A'), moves: someMoves }
  archiveGame(s, a, new Date('2026-12-01T00:00:00Z'))
  archiveGame(s, a, new Date('2026-12-03T00:00:00Z'))
  expect(loadArchive(s).length).toBe(2)
})

test('archive is capped', () => {
  const s = memoryStorage()
  const a = { ...newGame('A'), moves: someMoves }
  for (let i = 0; i < ARCHIVE_MAX + 5; i++) archiveGame(s, a, new Date(Date.UTC(2026, 0, 1, 0, 0, i)))
  expect(loadArchive(s).length).toBe(ARCHIVE_MAX)
})

test('loadArchive recovers from bad JSON; removeArchived drops by index', () => {
  expect(loadArchive(memoryStorage({ [ARCHIVE_KEY]: '{bad' }))).toEqual([])
  const s = memoryStorage()
  archiveGame(s, { ...newGame('A'), moves: someMoves }, new Date('2026-12-01T00:00:00Z'))
  archiveGame(s, { ...newGame('B'), moves: someMoves }, new Date('2026-12-02T00:00:00Z'))
  expect(removeArchived(s, 0).map(g => g.name)).toEqual(['A'])
  expect(loadArchive(s).map(g => g.name)).toEqual(['A'])
})

test('reopenArchived makes a new editable game with the same moves', () => {
  const entry = { ...newGame('A'), moves: someMoves, rack: 'QI', archivedAt: 'x' }
  const g = reopenArchived(entry)
  expect(g.id).not.toBe(entry.id)
  expect(g).toMatchObject({ name: 'A', rack: 'QI', moves: someMoves })
  expect(g.archivedAt).toBeUndefined()
})

test('flipMovePlayer flips one move, or all moves, and the totals follow', async () => {
  const { replay } = await import('../crossplay/board.js')
  const g = { ...newGame('Mike Z'), moves: [
    { player: 'me', kind: 'play', row: 7, col: 7, dir: 'across', word: 'CAT' },
    { player: 'opp', kind: 'pass' },
  ] }
  const one = flipMovePlayer(g, 0)
  expect(one.moves.map(m => m.player)).toEqual(['opp', 'opp'])
  expect(g.moves[0].player).toBe('me') // not mutated
  const { totals } = replay(one.moves)
  expect(totals).toEqual({ me: 0, opp: replay(g.moves).totals.me })
  expect(flipMovePlayer(g).moves.map(m => m.player)).toEqual(['opp', 'me'])
})

const CAT = { player: 'me', kind: 'play', row: 7, col: 7, dir: 'across', word: 'CAT' }

test('addMove stores the rack held before the move, on either player\'s moves', () => {
  let g = { ...newGame('A'), rack: 'CATERS?' }
  g = addMove(g, CAT, 'ERS?')
  expect(g.moves).toEqual([{ ...CAT, rack: 'CATERS?' }])
  expect(g.rack).toBe('ERS?')
  g = addMove(g, { player: 'opp', kind: 'swap' })
  expect(g.moves[1]).toEqual({ player: 'opp', kind: 'swap', rack: 'ERS?' })
  expect(g.rack).toBe('ERS?') // unchanged unless a new rack is given
})

test('addMove: playing the last tiles empties the rack; no rack means no rack field', () => {
  const g = addMove({ ...newGame('A'), rack: 'CAT' }, CAT, '')
  expect(g.rack).toBe('')
  const next = addMove(g, { player: 'opp', kind: 'pass' })
  expect('rack' in next.moves[1]).toBe(false)
})

test('stored racks survive fixes, saving, archiving and reopening; undo still works', async () => {
  const { shiftMoves } = await import('../crossplay/board.js')
  const g = addMove({ ...newGame('A'), rack: 'CATERS?' }, CAT, 'ERS?')
  const racks = game => game.moves.map(m => m.rack)
  expect(racks(flipMovePlayer(g))).toEqual(['CATERS?'])
  expect(racks(setReported(g, 0, 9))).toEqual(['CATERS?'])
  expect(racks(setReported(setReported(g, 0, 9), 0, null))).toEqual(['CATERS?'])
  expect(racks(setMoveWord(g, 0, 'CaT'))).toEqual(['CATERS?'])
  expect(shiftMoves(g.moves, 1, 0)[0].rack).toBe('CATERS?')
  const s = memoryStorage()
  saveGames(s, [g], g.id)
  expect(racks(loadGames(s).games[0])).toEqual(['CATERS?'])
  archiveGame(s, g)
  expect(racks(reopenArchived(loadArchive(s)[0]))).toEqual(['CATERS?'])
  expect(undoLastMove(g).moves).toEqual([])
  expect([...undoLastMove(g).rack].sort().join('')).toBe([...'CATERS?'].sort().join(''))
})

test('buildExport keeps games as stored and leaves out empty ones', () => {
  const played = { ...newGame('A'), moves: [{ ...CAT, rack: 'CATERS?' }] }
  const out = buildExport([played, newGame('B')], [{ ...played, archivedAt: 'x' }], new Date('2026-12-28T12:00:00Z'))
  expect(out).toEqual({ version: 1, exportedAt: '2026-12-28T12:00:00.000Z', games: [played], archive: [{ ...played, archivedAt: 'x' }] })
})

test('exportFileName uses the local date', () => {
  expect(exportFileName(new Date(2026, 0, 5, 23, 30))).toBe('crossplay-games-2026-01-05.json')
})
