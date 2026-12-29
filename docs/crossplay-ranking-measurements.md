# Crossplay ranking: what was measured

Results behind the settings in `src/crossplay/strategy.js`. Method: "Part 4" of
`docs/superpowers/specs/2026-12-28-crossplay-reply-ranking-design.md`. Self-play ran
2026-12-28 to 2026-12-29 with `scripts/selfplay.js`, engine hash `ed8b3a0b2847`.

## How much the opponent's reply counts: 0.8

From 24 exported games (185 opponent plays), opponents scored 82% of their average best
possible reply: 35.7 against 43.7 points. Resampling whole games gives a 95% range of 75% to
89%. Rounded to the nearest 0.05, `blockWeight` is 0.8. None of these games had stored
racks, so the average is over racks dealt from every tile not on the board. It fell during
the game: 87% in moves 1-7, 82% in 8-14, 73% from 15 on (47 plays). The ranking doesn't use
that.

## Self-play

Two rankers play the same deals with the seats swapped. Margins are points per game, with
the standard error in brackets. The human-like opponent overlooks words at random, just
often enough to score 80% of the best available.

| Matchup | Pairs of games | Margin |
|---|---|---|
| today's ranking vs human-like | 2000 | +75.9 (1.2) |
| last-turn rule vs today's | 2000 | +1.42 (0.07) |
| last-turn rule vs human-like | 2000 | +77.4 (1.2) |
| unseen-aware leaves vs today's | 2000 | +1.11 (0.75) |
| unseen-aware leaves vs human-like | 2000 | +76.7 (1.2) |
| simulated replies vs today's | 500 | +10.2 (2.3) |
| simulated replies vs human-like | 200 | +88.1 (3.3) |

A change is adopted when both gains are at least two standard errors above zero. "Against
human-like" is the gain over the baseline on the same deals. It uses only the deals both runs
share, so it differs from subtracting the margins in the table above.

| Change | Baseline | Head to head / against today's | Against human-like | Adopted |
|---|---|---|---|---|
| Last-turn rule: kept tiles count for nothing on a player's final turn | today's | +1.42 (0.07) | +1.51 (0.09) | yes |
| Unseen-aware leaves (`leaveValue` with unseen tiles) | today's | +1.11 (0.75) | +0.83 (0.79) | no: can't be told from luck |
| Simulated replies | today's | +10.2 (2.3) | +15.7 (4.2) | yes |
| Simulated replies | last-turn rule | +8.8 (2.3) | +13.8 (4.2) | yes |

Simulated replies include the last-turn rule, so they were also required to beat it. That
test was added before the long runs, when a review showed the rule alone was a gain. After
200 pairs, simulated replies vs today's was unclear (+7.3, 3.8) and was extended once to
500, as planned beforehand.

## Limits

- "Today's ranking" and the human-like opponent stand in for real ones. The gain in real
  games is likely, not measured.
- Self-play always finished the simulation (up to 30 racks a play). The app stops after 6
  seconds, so a slow phone gets part of the benefit.
- With no legal play, self-play swaps the whole rack if the bag has at least 7 tiles. No
  ranking weighs a swap against a play.
- On a final turn that still gets a reply, the app picks its 30 candidates by score, while
  the measured ranker picked them by score plus leave. In 150 such turns the top play
  differed in 4, each time with a higher value for the app's choice.
