// Self-play results: saving, reading back, and judging them. Pure functions; the command
// in scripts/selfplay.js does the I/O. A result is one matchup's { margins (by deal seed),
// miss, engine }.

// What each new ranker has to beat. `replies` and `both` also ignore kept tiles at the end
// of the game, as `final` does, so their gain over `final` is that of the simulation.
const BASELINES = {
  final: ['current'],
  leave: ['current'],
  replies: ['current', 'final'],
  both: ['current', 'final'],
}
const OPPONENTS = ['current', 'human']

const sum = numbers => numbers.reduce((a, b) => a + b, 0)

// Results are read as "a's margin over b", so the ranker being tested goes first.
export function checkOrder(a, b) {
  const place = name => OPPONENTS.indexOf(name) // new rankers, then current, then human
  if (place(a) > place(b)) {
    throw new Error(`Wrong order: current or human goes last, and human is always last. Use: run ${b} ${a}`)
  }
}

// Mean, standard error (NaN for fewer than two margins) and win rate, a zero counting half.
export function summarize(margins) {
  const count = margins.length
  const mean = sum(margins) / count
  const variance = sum(margins.map(m => (m - mean) ** 2)) / (count - 1)
  const wins = sum(margins.map(m => (m > 0 ? 1 : m === 0 ? 0.5 : 0)))
  return { count, mean, se: Math.sqrt(variance / count), winRate: wins / count }
}

export function verdict({ mean, se }) {
  if (mean > 0 && mean >= 2 * se) return 'PASS'
  if (mean < 0 && mean <= -2 * se) return 'FAIL'
  return 'UNCLEAR'
}

// How many of the seeds from 1 to the highest present are absent. A stopped run lacks the
// deals that were still being played, which are the slow ones.
export function missingSeeds(seeds) {
  return seeds.reduce((top, seed) => Math.max(top, seed), 0) - seeds.length
}

// A finished pair as a line of a results file. `miss` is null when `human` isn't playing.
export function resultLine({ seed, a, b, weight, miss, engine, margin }) {
  return JSON.stringify({ seed, a, b, weight, miss, engine, margin }) + '\n'
}

// The result in the text of a results file, which must all be for this matchup and weight,
// one miss rate and one engine. A last line cut short by a kill is ignored: whole lines end
// at `wholeLength`.
export function readResults(text, { a, b, weight }) {
  const wholeLength = text.lastIndexOf('\n') + 1
  const margins = new Map()
  let miss = null
  let engine = null
  text.slice(0, wholeLength).split('\n').slice(0, -1).forEach((line, i) => {
    const refuse = reason => { throw new Error(`line ${i + 1} ${reason}`) }
    let r
    try { r = JSON.parse(line) } catch { refuse('is damaged') }
    if (!Number.isInteger(r?.seed) || !Number.isFinite(r.margin)) refuse('is damaged')
    if (r.a !== a || r.b !== b || r.weight !== weight) {
      refuse(`is ${r.a} vs ${r.b} at weight ${r.weight}, not ${a} vs ${b} at weight ${weight}`)
    }
    if (!r.engine) refuse('does not say which engine played it; delete the file and run it again')
    if (i === 0) ({ miss, engine } = r)
    if (r.miss !== miss) refuse(`has miss rate ${r.miss}, not ${miss}`)
    if (r.engine !== engine) refuse(`was played by engine ${r.engine}, not ${engine}`)
    if (margins.has(r.seed) && margins.get(r.seed) !== r.margin) refuse(`disagrees with an earlier result for seed ${r.seed}`)
    margins.set(r.seed, r.margin)
  })
  return { margins, miss, engine, wholeLength }
}

// newer's margin minus the baseline's, by seed, on each deal that both played against the
// same opponent.
export function pairedGain(newer, baseline) {
  if (newer.engine !== baseline.engine) {
    throw new Error(`played with different source files (engines ${newer.engine} and ${baseline.engine}); ` +
      'delete the older results and run that matchup again')
  }
  if (newer.miss !== baseline.miss) {
    throw new Error(`faced human opponents with different miss rates (${newer.miss} and ${baseline.miss}); ` +
      'delete the older results and run that matchup again')
  }
  return new Map([...newer.margins]
    .filter(([seed]) => baseline.margins.has(seed))
    .map(([seed, margin]) => [seed, margin - baseline.margins.get(seed)]))
}

// Every comparison that decides whether a new ranker is adopted. `results` maps
// "a vs b" to a result. Each row is ranker's gain `over` a baseline, both playing `against`
// the same opponent (over current, against current is the head to head). It has either
// { summary, verdict, missing } or a `problem`, `refused` if the results can't be compared.
export function judge(results) {
  const rows = []
  for (const [ranker, baselines] of Object.entries(BASELINES)) {
    for (const over of baselines) {
      for (const against of OPPONENTS) {
        const row = { ranker, over, against, refused: false }
        rows.push(row)
        const headToHead = over === against
        const needed = headToHead ? [`${ranker} vs ${against}`] : [`${ranker} vs ${against}`, `${over} vs ${against}`]
        const absent = needed.filter(name => !results.has(name))
        if (absent.length > 0) { row.problem = `needs ${absent.join(' and ')}`; continue }
        const [newer, baseline] = needed.map(name => results.get(name))
        try {
          const gains = headToHead ? newer.margins : pairedGain(newer, baseline)
          row.summary = summarize([...gains.values()])
          row.verdict = verdict(row.summary)
          row.missing = missingSeeds([...gains.keys()])
        } catch (error) {
          row.problem = `not compared: ${error.message}`
          row.refused = true
        }
      }
    }
  }
  return rows
}
