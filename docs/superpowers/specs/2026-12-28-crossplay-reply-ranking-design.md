# Crossplay: rank moves by simulated replies, tuned from saved games — design

Date: 2026-12-28 · Status: approved by the user 2026-12-28; built, with results in docs/crossplay-ranking-measurements.md

Decisions marked **(user)** are what the user asked for or picked. Everything else is a
proposal made while writing this up.

## Intent

The user plays NYT Crossplay with this app open and logs games in it. They want to
**analyze saved games to improve the ranking algorithm (user)**, and want Best moves to
also weigh **blocking the opponent, and the probability of letters given the ones already
seen (user)**.

Today `rankMoves` orders plays by `score + leaveValue(leave)`. It knows nothing about what
a play opens up or which letters are left.

## Evidence so far

A throwaway probe on one real position (`fixtures/screenshot-game.json`, rack `EGROFVI`),
giving the opponent 60 random racks from the unseen tiles after each of the top 30 plays:

- The opponent's average best reply ranged from 44 to 58 points depending on the play, so
  the difference is often bigger than the leave differences that decide the list today.
- FORGAVE (22 points, today 16th) came 7th; FORGIVE at F5 down (32 points, today 5th) 13th.
- One reply search took 16 ms on average on the Pi (median 5, worst 239; racks with
  blanks are the slow ones). 30 plays x 15 racks is about 7 s of work.
- With 30 racks, a play's average moved by up to about 5 points between two samples.

It is one position. It shows that the effect is large enough to matter, not that the new
ranking wins more.

## Goals

1. **First (user): every logged move stores the user's rack**, so games played from now on
   can be analyzed. Ships on its own, before anything else here.
2. Saved games can be moved from the phone or tablet to the development machine.
3. Best moves accounts for the opponent's likely replies, using only unseen tiles.
4. The value of kept tiles depends on what is still unseen.
5. A change to the ranking is adopted only if measurement says it is better.

## Non-goals

- A turn-by-turn review screen in the app. Analysis is done with scripts here.
- Recovering racks for games already saved: that information was never recorded.
- Simulating the user's own next turn (approach 3), or solving the endgame exactly.
- Inferring the opponent's rack from how they play.
- Ranking swaps against plays.
- Server sync (separate draft, `2026-12-20-crossplay-sync-design.md`). The rack is just
  another field of a move, so sync would carry it without changes.

## Anti-goals

- Best moves appearing later than today, or the page freezing on a phone.
- The list reordering under a finger that is about to tap **Play**.
- Tuning to a handful of games and calling the noise an improvement.
- Saved games, which contain opponents' names, being committed to the public repo.

## Constraints

- `src/crossplay/` stays free of React, the DOM and `localStorage`. No new dependencies.
- Existing games, without stored racks, keep loading and working.
- Commits include `[skip netlify]`.

## Approaches considered

1. **Fixed rules**: penalties for opening triple-word lanes and hooks, scaled by unseen
   letters. Instant, but every penalty is a guess and cases get missed.
2. **Simulated replies (chosen by the user)**: deal the opponent racks from the unseen
   tiles, find their best reply, subtract it. Blocking and letter odds come out of one
   calculation. Costs seconds, so it runs in the background.
3. **Deeper lookahead**: also simulate the user's next turn. Probably strongest, several
   times slower. Can be built on 2 later.

## Design

### Part 1: store racks (ships first)

- A move gains an optional `rack`: **the user's rack at the moment the move was logged,
  before it was played**. `?` is a blank. Omitted when the rack is empty.
- Recorded on every move, including the opponent's plays, swaps and passes. On the
  opponent's moves it still says which tiles the opponent could not have had, and it stays
  correct if the move's player is later flipped.
- Both logging paths set it: `logMove` in `CrossplayHelper.jsx` is the one place they
  share. Undo, Reset, reopening a saved game, Shift, blank fixes and score corrections
  must carry it through unchanged.
- It is recorded as typed, never repaired. Analysis decides whether to trust it. A turn of
  the user's is **usable** when its rack contains the tiles the play used, and holds 7
  tiles or the bag was empty.
- Nothing changes on screen, except one line in the help: type your rack before logging a
  move so the game can be analyzed later.

### Part 2: export

- An **Export** button in the Saved panel produces one file,
  `crossplay-games-YYYY-MM-DD.json`: `{ version: 1, exportedAt, games, archive }`, with
  open and saved games as stored. It uses the share sheet where the browser can share
  files (iPhone, iPad) and a normal download elsewhere.
- The Saved button is shown when there are saved games **or** any open game has moves, so
  open games can be exported too.
- The user gets the file to this machine however they like (their uploader works). Exports
  live in `data/`, which is added to `.gitignore`.

### Part 3: the ranking

For each candidate play:

```
value = score + leaveValue(leave, unseen) - blockWeight x averageReply
```

- **Candidates:** the top 30 by today's equity.
- **averageReply:** the opponent's best-scoring reply, averaged over sampled racks. Racks
  are drawn without replacement from the unseen tiles (everything not on the board or in
  the user's rack), 7 tiles, or all of them if fewer remain. A rack with no legal play
  counts as 0.
- **Every candidate faces the same racks**, so differences between plays come from the
  plays rather than the deal. The random generator is seeded from the position, so the
  same position always gives the same list.
- **Two rounds:** 5 racks for all candidates, then up to 25 more for the best 10. The
  result is those 10 in order of value, then the rest in order of their first-round value.
- **blockWeight** reflects that real opponents miss plays. It starts at 0.7 as a
  placeholder and is set in Part 4.
- **leaveValue with unseen tiles:**
  - The extra penalty for Q without U scales with how many U's and blanks are unseen
    relative to the start of the game: more than today's when they are gone.
  - Vowel balance is judged on the rack expected after drawing: vowels kept plus tiles to
    draw x the vowel share of the unseen tiles, against 40% of 7. Keeping consonants
    costs less when mostly vowels remain.
  - Called without unseen tiles, it returns exactly today's values.
- **End of the game** (one final turn each once the bag is empty; leftover tiles are not
  deducted). When the bag is empty the opponent's rack is known, so there is one exact
  reply instead of a sample. The leave counts for 0 if the user has no turn after this
  one. The reply counts for 0 if the opponent has none. If the user's final turn is still
  to come, the leave counts as usual.
- The code goes in a new engine module, `src/crossplay/simulate.js`, usable from both the
  app and the scripts.

**On screen**

- Today's list appears immediately, as now. The simulation runs in a Web Worker, so the
  page stays responsive. The header says "checking replies…" until it finishes, then the
  list re-sorts once and each row gains the average reply:

```
Best moves · replies checked
FORGIVER  A4 across              reply 50   109
FORGAVE   L4 down     keeps I    reply 44    22
```

- If a play is being previewed when the result arrives, the re-sort waits until the
  preview is closed.
- Any change to the board or rack abandons the running simulation. It starts only once
  the rack is complete (7 tiles, or fewer when the bag is empty) and not while a rack or
  move is being typed.
- It stops after 6 seconds and uses the racks completed for every compared play. If the
  first round isn't done by then, or workers aren't available, today's list stays.

### Part 4: analysis and tuning (scripts, on this machine)

**`scripts/analyze-games.js <export.json>`** reports:

- **How well opponents reply:** for each opponent play, its actual score against the
  average best reply to that position. The ratio of the two totals is the suggested
  `blockWeight`. This works on **games already saved**, because it needs no user rack; a
  stored rack just narrows the unseen tiles.
- **The user's turns** with a usable rack: what was played, where the old and new rankings
  put it, and each ranking's top choice.
- How many turns each figure rests on, and how many were skipped and why. Below 50
  opponent plays it says the weight is not settled, and 0.7 stays.

**`scripts/selfplay.js`** plays two rankers against each other:

- Deals are played in pairs with the same tile order and the seats swapped, so luck of
  the draw largely cancels. It uses the Pi's 4 cores, and reports the average margin per
  pair with its standard error, and the win rate.
- Two opponents: today's ranker, and a "human-like" one that overlooks plays at random
  often enough to match the measured opponent ratio.
- **Adopting a change** takes both of these, each by at least two standard errors:
  - It beats today's ranker head to head (average margin above zero).
  - Against the human-like opponent, it wins by more than today's ranker does on the
    same deals. (Beating that opponent alone proves nothing; today's ranker does too.)
- Start with 200 pairs and go up to 500 if unclear; still unclear means not adopted. From
  the probe's timing, 200 pairs should take a few hours per matchup, run in the background.
- Reply simulation and the new leave values are tested **separately**, so one can't hide
  the other being harmful. If both pass, the combination is tested the same way against
  today's ranker before it ships. If the combination fails, only the one with the larger
  head-to-head margin ships.

If reply simulation fails the test, it does not become the default, and the user is told
what was measured.

### Order of work

1. Store racks. Release.
2. Export. Release.
3. The simulation module and both scripts. Measure and tune.
4. The Best moves change on screen, only for what passed. Update
   `docs/crossplay-move-ranking.md`, `CLAUDE.md` and the help text.

### Testing

- Racks: both logging paths store it; undo, reset, reopen, flip, shift, blank and score
  fixes keep it; games without it still load.
- Simulation: same position gives the same result; sampled racks never contain a tile
  that isn't unseen; a play opening a triple-word lane ranks below an equal play that
  doesn't; empty-bag cases use the exact rack and the right final-turn values; a time
  limit still gives every compared play the same number of racks.
- Leave: unchanged without unseen tiles; Q costs more once the U's and blanks are gone.
- Scripts: self-play of a ranker against itself averages zero; analysis skips unusable
  racks and says so.

## Left to the builder

- Making reply search faster (only the best score is needed, not the list of plays).
- The worker's message format, and how it loads the dictionary.
- Exact wording and styling of the new labels, following the existing list.
- How the human-like opponent's miss rate is fitted.
