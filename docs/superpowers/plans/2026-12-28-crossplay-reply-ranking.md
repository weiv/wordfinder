# Crossplay Reply Ranking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rank Crossplay's Best moves by simulating the opponent's replies from the unseen tiles, tuned with exported saved games and adopted only if self-play shows it wins more.

**Architecture:** A pure engine module (`simulate.js`) deals the opponent racks and finds their best replies. The app runs it in a Web Worker; Bun scripts use the same module to analyze exported games and to play rankers against each other. `strategy.js` holds the switches and the weight that measurement decides.

**Tech Stack:** React 18, Vite 5, Tailwind 3, Bun (`bun test`, Bun workers for scripts), plain ES modules.

**Spec:** `docs/superpowers/specs/2026-12-28-crossplay-reply-ranking-design.md` (Part 1, storing racks, is already merged in PR #6)

## Global Constraints

- `src/crossplay/` stays free of React, the DOM and `localStorage`. No new dependencies.
- Existing games, without stored racks, keep loading and working.
- `value = score + leaveValue(leave, unseen) - blockWeight x averageReply`; `blockWeight` starts at 0.7.
- Candidates: the top 30 by today's equity. 5 racks for all, then up to 25 more for the best 10. Every candidate faces the same racks.
- Same position, same result: the random generator is seeded from the position.
- In the app the simulation stops after 6 seconds.
- `leaveValue(leave)` without unseen tiles returns exactly today's values.
- Exports and self-play output live in `data/`, which is git-ignored: the repo is public and exports contain opponents' names.
- Blanks: `?` in a rack, a lowercase letter in a word.
- Every commit message contains `[skip netlify]` and ends with the session's attribution lines.
- Never merge or deploy without the user saying so.

## Review Focus

1. **A reopened saved game** repeats the original's moves under a new id: its turns must count once in the analysis. → Task 5.
2. **Closing the share sheet** without choosing anything must do nothing: no error, no surprise download. → Task 1.
3. **Coming back to the app** reloads games from storage, giving new arrays with the same contents: a finished check must stay on screen, not restart. → Task 8.
4. **An illegal play in a log** makes every later board wrong: analysis must stop at that move, and say so, not report nonsense. → Task 5.
5. **A mistyped rack** (more of a letter than exists): the simulation must not run on it, and sampling must not crash. → Tasks 4 and 8.

## File Structure

| File | Responsibility |
|---|---|
| `src/components/crossplayStorage.js` (modify) | `buildExport`, `exportFileName` |
| `src/components/exportFile.js` (create) | Share sheet or download |
| `src/crossplay/movegen.js` (modify) | Adds `createReplyFinder` (best score only) |
| `src/crossplay/ranking.js` (modify) | `leaveValue` with unseen tiles; `rankMoves` takes a leave function |
| `src/crossplay/simulate.js` (create) | Random racks, end-of-game rules, reply simulation |
| `src/crossplay/strategy.js` (create) | What the app uses: weight and on/off switches |
| `scripts/lib/analysis.js`, `scripts/analyze-games.js` (create) | Saved-game analysis |
| `scripts/lib/rankers.js`, `scripts/lib/selfplay.js`, `scripts/selfplay-worker.js`, `scripts/selfplay.js` (create) | Self-play |
| `src/components/replyCheck.js`, `replyWorker.js`, `useReplyCheck.js` (create) | Running the check in the app |
| `src/components/CrossplayHelper.jsx` (modify) | Export button; Best moves display |

---

### Task 1: Export games (released on its own)

**Files:**
- Modify: `src/components/crossplayStorage.js`, `src/components/CrossplayHelper.jsx` (`SavedGames`, Saved pill), `.gitignore`
- Create: `src/components/exportFile.js`
- Test: `src/components/crossplayStorage.test.js`, `src/components/exportFile.test.js`

**Interfaces:**
- Produces: `buildExport(games: Game[], archive: Game[], now?: Date) -> { version: 1, exportedAt: string, games, archive }`; `exportFileName(now?: Date) -> string`; `shareOrDownload(name: string, text: string, env?: { navigator, download }) -> Promise<'shared'|'downloaded'|'cancelled'>`

- [ ] **Step 1: Write the failing tests**

```js
test('buildExport keeps games as stored and leaves out empty ones', () => {
  const played = { ...newGame('A'), moves: [{ ...CAT, rack: 'CATERS?' }] }
  const out = buildExport([played, newGame('B')], [{ ...played, archivedAt: 'x' }], new Date('2026-12-28T12:00:00Z'))
  expect(out).toEqual({ version: 1, exportedAt: '2026-12-28T12:00:00.000Z', games: [played], archive: [{ ...played, archivedAt: 'x' }] })
})
test('exportFileName uses the local date', () => {
  expect(exportFileName(new Date(2026, 0, 5, 23, 30))).toBe('crossplay-games-2026-01-05.json')
})
```

`exportFile.test.js`, with a fake `navigator` and a `download` that records its calls:
- `canShare` returns true, `share` resolves → `'shared'`, no download.
- no `canShare`, or it returns false → `'downloaded'`.
- `share` rejects with `name: 'AbortError'` → `'cancelled'`, **no download** (Review Focus 2).
- `share` rejects with `name: 'NotAllowedError'` → `'downloaded'`.

- [ ] **Step 2: Run** `bun test src/components`. Expected: FAIL, missing exports.
- [ ] **Step 3: Implement** the three functions. Share a `File` of type `application/json`; the default `download` clicks a temporary `<a download>` with an object URL and revokes it afterwards.
- [ ] **Step 4: Add the button.** `SavedGames` gets an `onExport` prop and an **Export** button in its header, before ✕. The Saved pill shows when `archive.length > 0 || games.some(g => g.moves.length)`; with no saved games it reads `Saved 0` and the panel says "No saved games yet." Add `data/` to `.gitignore`. Add a help line: "**Export** (under Saved) writes all your games to one file for analysis."
- [ ] **Step 5: Run** `bun run test && bun run build`. Expected: all pass, build succeeds. Check the button in a browser (see the note under Task 8, Step 6).
- [ ] **Step 6: Commit** `Crossplay: export games to a file [skip netlify]`, open a PR for this task alone, and ask the user to merge, deploy, and send an export.

Later tasks don't wait for the export; only Task 7's weight uses it.

### Task 2: Fast best-reply search

**Files:** Modify `src/crossplay/movegen.js`; Test `src/crossplay/movegen.test.js`

**Interfaces:**
- Produces: `createReplyFinder(board, lexicon) -> (rack: string) => number`, the highest score any legal play makes, 0 if there is none. `generateMoves` keeps its signature and results.

- [ ] **Step 1: Write the failing test** `createReplyFinder matches generateMoves' best score`: on the empty board and on the board from `fixtures/screenshot-game.json`, for racks `EGROFVI`, `AEINRST`, `QVVUUII`, `?AEIRST`, `??AEIRS`, `E`, and the empty rack, expect `find(rack)` to equal the maximum `score` from `generateMoves` (0 if it returns nothing). Reuse one finder for all racks on a board, to prove no state leaks between calls.
- [ ] **Step 2: Run** `bun test src/crossplay/movegen.test.js`. Expected: FAIL, not exported.
- [ ] **Step 3: Implement.** Split `generateDir` into preparation that depends only on the board (cross-checks, cross-sums, anchors, once per direction) and the search, which takes a callback for each completed play. `generateMoves` builds its records in the callback; the finder computes only the score and keeps the maximum. Share the scoring code between them.
- [ ] **Step 4: Run** `bun run test`. Expected: all pass, including the existing move generator timings. Log the finder's average time over 200 random racks on the fixture board, and put it in the commit message. The probe averaged 16 ms with `generateMoves`.
- [ ] **Step 5: Commit** `Crossplay: fast best-reply search [skip netlify]`

### Task 3: Leave values that know what is unseen

**Files:** Modify `src/crossplay/ranking.js`; Test `src/crossplay/ranking.test.js`

**Interfaces:**
- Produces: `leaveValue(leave: string, unseen?: Record<string, number>) -> number`; `rankMoves(plays, limit = Infinity, leaveOf = leaveValue)`, where `leaveOf(leave) -> number`. `unseen` has the shape `unseenTiles` returns; missing keys count as 0.

- [ ] **Step 1: Write the failing tests**

```js
test('without unseen tiles, leave values are unchanged', () => {
  const now = { Q: -10, AEI: -0.5, BCD: -2.5, QU: -10, RT: 0, ERS: 10.5, UUV: -15.5, '?': 15 }
  for (const [leave, v] of Object.entries(now)) expect(leaveValue(leave)).toBe(v)
})
test('Q without U costs more once the U\'s and blanks are gone', () => {
  expect(leaveValue('Q', TILE_COUNTS)).toBe(-10)
  expect(leaveValue('Q', { ...TILE_COUNTS, U: 0, '?': 0 })).toBe(-13)
})
test('balance looks at the vowels likely to be drawn', () => {
  expect(leaveValue('AEI', TILE_COUNTS)).toBe(-0.1)
  expect(leaveValue('BCD', { A: 9, E: 12 })).toBe(-2.9)          // vowels coming: fine
  expect(leaveValue('BCD', { T: 6, N: 5, R: 6 })).toBe(-6.1)     // none coming: bad
})
test('rankMoves uses the leave function it is given', () => {
  const plays = [{ word: 'AA', score: 10, leave: 'S' }, { word: 'BB', score: 12, leave: 'Q' }]
  expect(rankMoves(plays, 30, () => 0).map(p => p.word)).toEqual(['BB', 'AA'])
})
```

- [ ] **Step 2: Run** `bun test src/crossplay/ranking.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**, when `unseen` is given:
  - Q without U: `Q_WITHOUT_U * (2 - share)`, where `share = (unseen.U + unseen['?']) / (TILE_COUNTS.U + TILE_COUNTS['?'])`.
  - Balance, still only for 2 or more kept letters: `drawn = min(7 - leave.length, max(0, totalUnseen - 7))`; `expected = vowels kept + drawn * unseenVowels / totalUnseen`; penalty `BALANCE_PENALTY * |expected - 0.4 * (leave.length + drawn)|`.
- [ ] **Step 4: Run** `bun run test`. Expected: all pass.
- [ ] **Step 5: Commit** `Crossplay: leave values that use the unseen tiles [skip netlify]`

### Task 4: Reply simulation

**Files:** Create `src/crossplay/simulate.js`, `src/crossplay/strategy.js`; Modify `src/crossplay/index.js` (export both); Test `src/crossplay/simulate.test.js`

**Interfaces:**
- Consumes: `createReplyFinder` (Task 2), `leaveValue` (Task 3), `unseenTiles`, `overdrawn`, `applyPlay`, `replay`.
- Produces:
  - `createRng(seed: number) -> () => number` in [0, 1); `positionSeed(board, rack) -> number`
  - `sampleRack(unseen, size, rng) -> string`
  - `phaseFrom(tilesAfter: number[], players: ('me'|'opp')[], player) -> { replyCounts: boolean, leaveCounts: boolean }`; `gamePhase(moves, player = 'me')`, the same computed from a move log
  - `simulateReplies({ board, rack, plays, lexicon, blockWeight, phase, leaveOf, deadline?, now? }) -> null | { plays: (GenPlay & { value, reply, racks })[], racks: number }`, best first
  - `STRATEGY = { blockWeight: 0.7, useReplies: false, useUnseenLeave: false }`

- [ ] **Step 1: Write the failing tests**
  - `sampleRack never deals a tile that isn't unseen`: 500 racks of 7 from the fixture position; every tile's count is at most its unseen count. Asking for 7 from `{ E: 2, '?': 1 }` returns exactly those 3 tiles.
  - `phaseFrom` (the bag is empty once 86 tiles, `100 - 2 x 7`, are on the board):

```js
const both = { replyCounts: true, leaveCounts: true }, none = { replyCounts: false, leaveCounts: false }
expect(phaseFrom([], [], 'me')).toEqual(both)
expect(phaseFrom([80, 85], ['me', 'opp'], 'me')).toEqual(both)
expect(phaseFrom([80, 87], ['me', 'opp'], 'me')).toEqual({ replyCounts: true, leaveCounts: false }) // opp emptied it: my final turn, then theirs
expect(phaseFrom([87, 90], ['me', 'opp'], 'me')).toEqual(none)       // I emptied it, they had theirs
expect(phaseFrom([80, 87], ['me', 'opp'], 'opp')).toEqual(none)      // out of order or over
```

  - `a play that opens the board ranks below one that doesn't`: fixture position, rack `EGROFVI`, plays GIVE (row 0, col 10, down) and VOG (row 4, col 5, down) from `generateMoves`, both overridden to `score: 20, leave: ''`, `blockWeight: 1`. VOG comes first, and GIVE's `reply` is at least 4 higher. (Checked: 8 to 12 higher in six independent samples of 30 racks.)
  - `same position, same result`: two runs are deeply equal.
  - `rounds`: 30 plays with no deadline → the first 10 have `racks: 30`, the other 20 have `racks: 5`, and each group is in descending `value`.
  - `out of time`: with a fake `now` that advances 1 per call, a deadline during round one returns `null`; one during round two returns a result whose first 10 plays all share one `racks` value between 5 and 29.
  - `known opponent rack`: when 7 or fewer tiles are unseen, `racks` is 1 and `reply` equals `createReplyFinder(applyPlay(board, play), lexicon)(allUnseen)`.
  - `phase`: `replyCounts: false` gives `reply: 0`; `leaveCounts: false` ignores the leave in `value`.
  - `mistyped rack` (Review Focus 5): rack `QQQEEEE` on an empty board returns `null`.
- [ ] **Step 2: Run** `bun test src/crossplay/simulate.test.js`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement.** One finder per candidate, kept for both rounds. Check the deadline before each rack; drop a rack that not every compared play finished. Average only over completed racks. `rack` is the full rack before playing, so it is excluded from the unseen tiles.
- [ ] **Step 4: Run** `bun run test`. Expected: all pass. Log the time of a full 30-play run on the fixture position.
- [ ] **Step 5: Commit** `Crossplay: simulate the opponent's replies [skip netlify]`

### Task 5: Analyze exported games

**Files:** Create `scripts/lib/analysis.js`, `scripts/analyze-games.js`; Modify `package.json` (`"test": "bun test src scripts"`), `CLAUDE.md` (test command); Test `scripts/lib/analysis.test.js`

**Interfaces:**
- Consumes: Task 1's file format, Task 4's module.
- Produces:
  - `readExport(text) -> Game[]`, open and saved games together; throws `Not a Crossplay export` unless `version === 1`
  - `opponentTurns(games, { lexicon, racks = 30, sample = sampleRack }) -> { turns: { game, index, actual, expected }[], skipped: Record<string, number> }`
  - `myTurns(games, { lexicon, blockWeight }) -> { turns: { game, index, played, oldRank, newRank, oldTop, newTop }[], skipped }`
  - `suggestWeight(turns) -> { ratio, count, settled }`, with `settled` true from 50 turns

- [ ] **Step 1: Write the failing tests**, building games from the fixture's moves:
  - `opponentTurns` finds 2 turns with actual scores 41 and 17, `expected` above 0; a move's `reported` score replaces the app's.
  - A stored rack narrows the pool: with `rack: '???'` on the opponent's move, no dealt rack has a blank (pass a recording `sample` function).
  - **Reopened game** (Review Focus 1): the same moves under two ids give the same turns as one. A turn's identity is every move up to and including it, ignoring `rack` and `reported`.
  - **Illegal play** (Review Focus 4): with move 3 (the user's COWPAT) made illegal, `opponentTurns` returns only move 2 and `skipped['after an illegal play']` is 1 (move 4).
  - `myTurns` skips `no rack`, `rack is missing tiles that were played`, and `incomplete rack` (under 7 with tiles in the bag), counting each.
  - A single tile logged as a down play matches the generator's across version: plays are compared by the squares, letters and blanks they place, not by direction and word.
  - `suggestWeight([{ actual: 20, expected: 40 }, { actual: 22, expected: 20 }])` → `{ ratio: 0.7, count: 2, settled: false }`.
- [ ] **Step 2: Run** `bun test scripts`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement** the library, then the command, which prints: the opponent ratio with its turn count and whether it is settled ("not settled: 12 of 50 opponent plays; keep 0.7"); one line per user turn (`game, move, played, old rank, new rank, old top, new top`); and skipped counts by reason. A play outside the 30 candidates shows new rank `-`.
- [ ] **Step 4: Run** `bun run test`, then the command on an export file made from the fixture game. Expected: all pass; 2 opponent turns, marked not settled.
- [ ] **Step 5: Commit** `Scripts: analyze exported Crossplay games [skip netlify]`

### Task 6: Self-play

**Files:** Create `scripts/lib/rankers.js`, `scripts/lib/selfplay.js`, `scripts/selfplay-worker.js`, `scripts/selfplay.js`; Test `scripts/lib/selfplay.test.js`

**Interfaces:**
- Consumes: Tasks 2 to 4.
- Produces:
  - A ranker is `({ board, rack, moves, player, plays, lexicon }) -> GenPlay | null`; `makeRanker(name, { blockWeight, miss })` for `current`, `replies`, `leave`, `both`, `human`
  - `playGame({ first, second, dealSeed, lexicon }) -> { scores: [number, number], moves }`; `playPair(a, b, dealSeed, lexicon) -> number`, a's margin averaged over both seatings
  - `fitMiss(ratio, positions, lexicon) -> number`; `summarize(margins) -> { count, mean, se, winRate }`

- [ ] **Step 1: Write the failing tests**
  - `a ranker against itself averages zero`: `playPair(current, current, seed)` is exactly 0 for seeds 1 to 5.
  - `games are legal and finish`: replaying `moves` gives no errors and the same totals; the board plus final racks never exceed `TILE_COUNTS`; once the bag empties, exactly two more turns are played.
  - `summarize([2, 4, 6])` → `{ count: 3, mean: 4, se: 1.155 (toBeCloseTo, 3 digits), winRate: 1 }`; a zero margin counts as half a win.
  - `human` with `miss: 0` picks what `current` picks. `fitMiss(0.7, ...)` on 40 self-play positions gives a miss rate whose measured ratio is within 0.03 of 0.7.
- [ ] **Step 2: Run** `bun test scripts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The bag is a seeded shuffle; both players draw from its front, so seat-swapped games share a tile order.
  - With no legal play, swap the whole rack if the bag has at least 7 tiles, otherwise pass. Swapped tiles go back at seeded random positions. The game also ends after 4 scoreless turns in a row.
  - `human` overlooks whole **words**, each with probability `miss`, using one seeded random number per word and position; then picks as `current` does. `fitMiss` bisects on total score picked divided by total best score available.
- [ ] **Step 4: Implement the command.**
  - `bun scripts/selfplay.js run <a> <b> --pairs 200 [--weight 0.7]`: deal seeds from 1, 4 Bun workers, one JSON line per pair appended to `data/selfplay/<a>-vs-<b>-w<weight>.jsonl`. Seeds already in the file are skipped, so a stopped run resumes and 200 extends to 500.
  - `bun scripts/selfplay.js report [--weight 0.7]`: mean, standard error and win rate per matchup, and for each new ranker the paired difference `(new vs human) - (current vs human)` over shared seeds, with PASS (at least 2 standard errors above zero), FAIL (at least 2 below) or UNCLEAR.
- [ ] **Step 5: Run** `bun run test`, then a 4-pair `run` of `replies current`, stop it halfway, and run it again. Expected: 4 distinct seeds in the file. Report the measured time per pair.
- [ ] **Step 6: Commit** `Scripts: self-play for Crossplay rankers [skip netlify]`

### Task 7: Measure and decide

**Files:** Modify `src/crossplay/strategy.js`; Create `docs/crossplay-ranking-measurements.md`

- [ ] **Step 1: Set the weight.** Run `analyze-games.js` on the user's export. If the ratio is settled, use it, rounded to 0.05; otherwise (or with no export yet) keep 0.7.
- [ ] **Step 2: Run** 200 pairs in the background for each of: `replies current`, `leave current`, `replies human`, `leave human`, `current human`. Extend UNCLEAR ones to 500; still UNCLEAR means not adopted.
- [ ] **Step 3: Decide.** A ranker passes only if it passes both head to head against `current` and on the paired difference against `human`. If `replies` and `leave` both pass, test `both` the same way; if `both` fails, keep the one with the larger head-to-head margin.
- [ ] **Step 4: Record** the weight and where it came from, pairs, margins, standard errors and decisions in the measurements doc. No opponent names. Set `STRATEGY` to match.
- [ ] **Step 5: Commit** `Crossplay: set the ranking strategy from self-play [skip netlify]`, and tell the user the numbers, including anything that failed.

If `replies` failed, Task 8 shrinks to its `useUnseenLeave` part and the docs. If both failed, only the docs remain.

### Task 8: Best moves in the app

**Files:** Create `src/components/replyCheck.js`, `replyWorker.js`, `useReplyCheck.js`; Modify `src/components/CrossplayHelper.jsx`, `docs/crossplay-move-ranking.md`, `CLAUDE.md`; Test `src/components/replyCheck.test.js`

**Interfaces:**
- Consumes: `simulateReplies`, `gamePhase`, `STRATEGY`, `rankMoves`, `leaveValue`.
- Produces:
  - `canCheck({ rack, bag, editing, plays, overdrawn }) -> boolean`
  - `checkKey(board, rack, phase) -> string`, from contents, not identity
  - `shownMoves({ base, result, resultKey, key, previewing, applied }) -> { plays, applied }`
  - `useReplyCheck({ board, rack, moves, plays, enabled, previewing }) -> { plays, status: 'idle' | 'checking' | 'done' }`

- [ ] **Step 1: Write the failing tests**
  - `canCheck`: true for 7 tiles, not editing, with plays. False while `editing` is `'rack'` or `'move'`; with 6 tiles while the bag has tiles; with no plays; and with any overdrawn letter (Review Focus 5). True for 3 tiles with the bag empty.
  - `checkKey`: equal for deep copies of a board (Review Focus 3); different when a tile, a blank, the rack or the phase changes.
  - `shownMoves`: `base` before a result; the result's order once it arrives; `base` while `previewing` is true and the result isn't applied yet, then the result when the preview closes; an applied result stays when a new preview opens; a result for another key is ignored.
- [ ] **Step 2: Run** `bun test src/components`. Expected: FAIL.
- [ ] **Step 3: Implement the pure functions, worker and hook.** Start the worker with `new Worker(new URL('./replyWorker.js', import.meta.url), { type: 'module' })`. It builds its own lexicon once and answers `{ key, result }`. The 6 seconds start when a check starts and include loading the dictionary. A changed key terminates a busy worker and starts a new one; an idle one is reused. A missing `Worker`, a worker error or a `null` result all mean `status: 'idle'` with `base`.
- [ ] **Step 4: Wire up the list.** The base list uses `leaveOf = l => leaveValue(l, unseen)` when `STRATEGY.useUnseenLeave`; the check runs only when `STRATEGY.useReplies`. Look up the previewed play in the shown list. The header reads `Best moves · checking replies…`, then `Best moves · replies checked`; each row gains `reply 44` (rounded, grey) before its score once checked.
- [ ] **Step 5: Run** `bun run test && bun run build`. Expected: all pass; the build emits a separate worker file.
- [ ] **Step 6: Check in a browser** against `bun run preview` on a spare port: the first list appears at once, then re-sorts; opening a preview while checking holds the order until it closes; changing the rack restarts the check; the page scrolls during a check. Headless Chromium on this machine hangs on http pages unless started with `--password-store=basic --disable-background-networking`.
- [ ] **Step 7: Update the docs.** `crossplay-move-ranking.md`: the new formula and pipeline, the measured results, and "What it does not consider" without the gaps now covered. `CLAUDE.md`: new modules and scripts. In-app help: what "reply" means.
- [ ] **Step 8: Commit** `Crossplay: Best moves weigh the opponent's replies [skip netlify]` and open a PR. Ask the user to time the check on their phone.
