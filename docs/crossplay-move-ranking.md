# How Crossplay picks its "Best moves"

This describes how the Crossplay tab chooses and orders the plays under **Best moves**:
what it weighs, what it ignores, and where to change it. Code: `src/crossplay/movegen.js`
(finding plays) and `src/crossplay/ranking.js` (ordering them).

## Pipeline

```
board (replayed from the move log) + your rack
        │
        ▼
generateMoves  ── every legal play: word, position, score, tiles used, leave
        │
        ▼
rankMoves      ── equity = score + leaveValue(leave), keep the top 30
        │
        ▼
Best moves list (shows score and "keeps …"; ordered by equity)
```

1. **Generate every legal play.** `generateMoves` (Appel–Jacobson with cross-checks) finds
   every play the rack can make on the current board, including blank choices. Each play
   carries its Crossplay score (premiums, cross-words, +40 sweep for using all 7 tiles)
   and its **leave**: the rack tiles left after playing it.
2. **Rate each play by equity.** `equity = score + leaveValue(leave)`. The score is the
   points now; the leave value is a rough guess, in points, of how much the kept tiles
   help or hurt future turns.
3. **Keep the best 30.** `rankMoves(plays, 30)` keeps the top 30 by equity. Ties go to the
   higher raw score, then alphabetical order.

The list shows the **raw score**, not the equity. So a play can sit above one with a
higher score: it scores slightly less but keeps much better tiles.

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

- **Board openings and defence.** It doesn't check whether a play opens a triple-word
  lane, a hook or a bingo line for the opponent.
- **What is still unseen.** The leave table is fixed. It doesn't use the unseen-tile
  count (for example, that all the U's are already out, which makes keeping Q worse).
- **Swaps and passes.** Only plays are ranked. If nothing is found the list says
  "none found (swap?)". It never weighs a swap against a weak play. A rough guide: when
  the best equity is low (say under 10) and the rack is clogged, consider swapping.
- **The endgame.** When the bag is empty or nearly empty, the leave matters less and
  going out first matters more. The ranking doesn't change for this, so late in the game
  look at raw scores and at what the opponent can still do.
- **Lookahead or simulation.** It looks one move ahead. It doesn't model the opponent's
  rack or replies.

## Changing it

- Tile values and penalties are constants at the top of `src/crossplay/ranking.js`
  (`TILE_LEAVE`, `DUPLICATE_PENALTY`, `BALANCE_PENALTY`, `Q_WITHOUT_U`).
- `rankMoves` only needs each play's `score` and `leave`, so `leaveValue` can be swapped
  for a better model (a learned leave table, or one that uses the unseen pool) without
  touching move generation.
- `src/crossplay/ranking.test.js` covers the intended behaviour: blank > S > 0 > Q; a
  30-point play keeping a blank beats 31 keeping `QUV`; ties break by score then word;
  ranking the top 30 matches a full sort and stays fast.
- The list size is `MAX_SUGGESTIONS` (30) in `src/components/CrossplayHelper.jsx`.
