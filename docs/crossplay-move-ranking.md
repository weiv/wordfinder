# How Crossplay picks its "Best moves"

This describes how the Crossplay tab chooses and orders the plays under **Best moves**:
what it weighs, what it ignores, and where to change it. Code in `src/crossplay/`:
`movegen.js` (finding plays), `ranking.js` (the first order), `simulate.js` (the opponent's
replies), `explain.js` (the reasons shown) and `strategy.js` (the settings).

## Pipeline

```
board (replayed from the move log) + your rack
        │
        ▼
generateMoves    ── every legal play: word, position, score, tiles used, leave
        │
        ▼
rankMoves        ── equity = score + leaveValue(leave), keep the top 30
        │
        ├──────────► list on screen at once
        ▼
simulateReplies  ── in a Web Worker, at most 6 seconds:
        │           value = score + leaveValue(leave) − 0.8 × averageReply
        ▼
the same 30 plays, sorted again, each with what "them" gets
```

1. **Generate every legal play.** `generateMoves` (Appel–Jacobson with cross-checks) finds
   every play the rack can make on the current board, including blank choices. Each play
   carries its Crossplay score (premiums, cross-words, +40 sweep for using all 7 tiles)
   and its **leave**: the rack tiles left after playing it.
2. **Rate each play by equity.** `equity = score + leaveValue(leave)`. The score is the
   points now; the leave value is a rough guess, in points, of how much the kept tiles
   help or hurt future turns.
3. **Keep the best 30 and show them.** Ties go to the higher raw score, then alphabetical
   order.
4. **Check the replies**, then sort the 30 again by value. See below.

The list shows the **raw score** (**you**) and the average reply (**them**), not the equity
or the value. So a play can sit above one with a higher score: it keeps better tiles, or
gives the opponent less. Tapping a play shows why.

## Why a play is where it is

Tapping a play opens `MoveReasons.jsx` under it (numbers from `explain.js`, words from
`playReasons.js`):

- **A comparison** with the top play, or with the next best if it is the top play. Values
  less than 2 points apart are called **about level**: with 30 racks the difference between
  two plays is typically about 1 point off (standard error), and up to 2.
- **The sum:** score + kept tiles − 80% of the average reply. Each part is rounded to whole
  points so that the sum adds up, so it can differ by a point from the value used to sort.
- **Where they'd answer**, from the best reply of each simulated rack: the row or column
  used most, a triple-word square that at least a fifth of the racks reach, how many replies
  use or touch your new tiles (few means the spot was open anyway), and the highest reply.

Plays below **Quick check only** met just 5 racks, so only their sum is shown.

## The opponent's reply

`simulateReplies` deals the opponent racks from the tiles you haven't seen (not on the board
or in your rack) and finds their highest-scoring reply to each play. The average is the
**them** column in the list, and 0.8 of it comes off the play's value. A rack that can't
play counts as 0.

- **Why 0.8.** Real opponents miss things. In 24 saved games they scored 82% of their
  average best reply.
- **The same racks for every play**, so differences come from the plays, not the deal. The
  deal depends only on the position: checking it again in full gives the same list.
- **Two rounds.** All 30 plays face 5 racks. The best 10 of those face 25 more and are
  listed first; the rest follow in their first-round order.
- **Empty bag.** The opponent's rack is then known, so one search per play is exact.

Self-play over 500 pairs of games put this about 10 points a game ahead of the ranking
without replies: `docs/crossplay-ranking-measurements.md`.

**In the app** (`replyCheck.js`, `useReplyCheck.js` and `replyWorker.js` in
`src/components/`):

- A check starts when the rack is complete (7 tiles, or fewer once the bag is empty) and no
  rack or move is being typed. A new position, or starting to type, abandons it. Corrected
  scores and new names don't, since they leave the board and rack as they were.
- It stops 6 seconds after it starts, loading the dictionary included, and uses the racks
  finished so far. If the first round isn't done, or the worker fails, the first list stays.
- Leaving the page (another app or tab) abandons a running check, because the phone may
  suspend it while the 6 seconds run on. Coming back starts it again, and also retries a
  check that ended without a result. While the page stays on screen, one that ran out of
  time isn't retried. A finished check stays.
- While a play is previewed the order holds, but its replies are filled in as soon as they
  are known; the header then says "checked, close to sort". The list is sorted when the
  preview closes.

## The last turn

Once the bag is empty each player has one turn left, and tiles you keep are not deducted.
So on your last turn the leave counts for nothing. If the opponent has no turn after yours,
there is no reply to check and the list is sorted by score alone. In self-play this rule
alone was worth 1.4 points a game.

## The leave value

`leaveValue(leave)` adds up four things.

**Per-tile value** (`TILE_LEAVE`): roughly what keeping one copy of a tile is worth.

| Keep | Value | Keep | Value | Keep | Value |
|---|---|---|---|---|---|
| `?` blank | +15 | N T L D C M | +0.5 | B F | −1.5 |
| S | +6 | P | 0 | G | −2 |
| E X | +3 | I Y | −0.5 | W | −2.5 |
| Z | +2 | O K J | −1 | U | −3 |
| R | +1.5 | | | V | −4.5 |
| A H | +1 | | | Q | −7 |

Blanks and S are the most valuable tiles to keep because they make bingos and hooks.
Q, V, U and W clog a rack. V is worse here than in Scrabble because Crossplay gives it 6
points and it is hard to unload.

**Duplicate penalty:** −3 for each extra copy of a letter (`EE` → −3, `III` → −6).
Duplicates cut the number of words a rack can make. Blanks are exempt.

**Vowel balance:** −2 for each vowel away from about 40% vowels among the kept letters
(blanks don't count; leaves of one letter are not checked). For 5 kept letters the
target is 2 vowels, so `AEIOU` pays −6 and `BCDFG` pays −4.

**Q without U:** a further −3 if the leave has a Q and no U.

The result is rounded to 0.1.

### Examples

| Leave | Value | Why |
|---|---|---|
| (none) | 0 | |
| `?` | +15 | blank |
| `ERS` | +10.5 | good tiles, balanced |
| `EST` | +9.5 | |
| `S` | +6 | |
| `AEINRT` | +4 | strong tiles, but 3 vowels of 6 is one over target |
| `RT` | 0 | +2 for the tiles, −2 for no vowels |
| `EEE` | −1 | +9 for the tiles, −6 duplicates, −4 vowel-heavy |
| `OO` | −7 | |
| `BCDFG` | −8 | all consonants |
| `Q` | −10 | bad tile, no U |
| `QU` | −10 | |
| `IIU` | −11 | |
| `UUV` | −15.5 | |

### What that means in practice

- **Blanks are kept unless spending them pays.** A play that uses a blank needs to score
  about 15 more than the best play that keeps it, minus whatever the rest of the leave is
  worth. A bingo (+40) usually clears that easily.
- **Ditching bad tiles is rewarded.** Playing 22 and leaving `ERS` (equity 32.5) ranks
  above 28 that leaves `UUV` (equity 12.5).
- **Leave value is small next to score.** Most leaves fall between −15 and +15, so a much
  higher score still wins. The leave mostly decides between plays that score within a
  few points of each other.

## What it does not consider

These are known gaps. Use your own judgement for them.

- **Anything after the opponent's reply.** It looks at your play and their answer, not at
  your next turn. The leave value is the only stand-in for it.
- **What your opponent's moves say about their rack.** Every unseen tile is equally likely
  to be theirs, whatever they just played or swapped.
- **What is still unseen, in the leave value.** The leave table is fixed: keeping Q costs
  the same when all the U's are out. A version that used the unseen tiles was tested, and
  its gain couldn't be told from luck, so the app doesn't use it.
- **Plays outside the first 30.** Only those get their replies checked.
- **Swaps and passes.** Only plays are ranked. If nothing is found the list says
  "none found (swap?)". It never weighs a swap against a weak play. A rough guide: when
  the best equity is low (say under 10) and the rack is clogged, consider swapping.

## Changing it

- `src/crossplay/strategy.js` holds the weight of the reply (`blockWeight`) and the switch
  for the check (`useReplies`). Measure a change with `scripts/selfplay.js`, and learn from
  exported games with `scripts/analyze-games.js`.
- The number of racks and finalists are constants at the top of `src/crossplay/simulate.js`;
  the 6 seconds is `CHECK_MS` in `src/components/replyCheck.js`.
- Tile values and penalties are constants at the top of `src/crossplay/ranking.js`
  (`TILE_LEAVE`, `DUPLICATE_PENALTY`, `BALANCE_PENALTY`, `Q_WITHOUT_U`).
- `rankMoves` only needs each play's `score` and `leave`, so `leaveValue` can be swapped
  for a better model (such as a learned leave table) without touching move generation.
- `src/crossplay/ranking.test.js` covers the intended behaviour: blank > S > 0 > Q; a
  30-point play keeping a blank beats 31 keeping `QUV`; ties break by score then word;
  ranking the top 30 matches a full sort and stays fast.
- The list size is `MAX_SUGGESTIONS` (30) in `src/components/CrossplayHelper.jsx`.
