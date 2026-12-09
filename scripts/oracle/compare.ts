/**
 * Decorum against Subsurface on the grid of scripts/oracle/grid.ts: statistics as Markdown tables, and the
 * sample fixture for test/oracle.test.ts.
 *
 * Usage (inside `nix develop`, after grid.ts and scripts/oracle/subsurface/run.sh have written their outputs):
 *   npx esbuild scripts/oracle/compare.ts --bundle --platform=node --format=cjs --outfile=.oracle/compare.cjs
 *   node .oracle/compare.cjs .oracle/decorum.out .oracle/subsurface.out [fixture.json "<source note>"]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { controlCases, gridCases, type GridCase } from './grid'

interface Row {
  runtime: number // minutes
  error: number
  switchDepth: string
  stops: string
}

function load(path: string): Map<string, Row> {
  const out = new Map<string, Row>()
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line) continue
    const [id, seconds, error, switchDepth, stops] = line.split(' ')
    out.set(id, { runtime: Number(seconds) / 60, error: Number(error), switchDepth, stops })
  }
  return out
}

const decorum = load(process.argv[2])
const subsurface = load(process.argv[3])

interface Pair {
  c: GridCase
  d: Row
  s: Row
  /** Decorum runtime − Subsurface runtime, minutes. Negative: the Decorum plan is shorter. */
  diff: number
}

const pairs: Pair[] = []
const skipped = { decorumNoPlan: 0, subsurfaceError: 0, switchDepth: 0, missing: 0 }
// A third argument "control" compares the control dives of grid.ts (GF Low = GF High) and writes no fixture.
const control = process.argv[4] === 'control'
for (const c of control ? controlCases() : gridCases()) {
  const d = decorum.get(c.id)
  const s = subsurface.get(c.id)
  if (!d || !s) skipped.missing++
  else if (d.error) skipped.decorumNoPlan++
  else if (s.error) skipped.subsurfaceError++
  else if (d.switchDepth !== s.switchDepth) skipped.switchDepth++
  else pairs.push({ c, d, s, diff: d.runtime - s.runtime })
}

const quantile = (sorted: number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
const f = (x: number): string => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1)
const pct = (n: number, of: number): string => `${((100 * n) / of).toFixed(0)} %`

function statRow(label: string, rows: Pair[]): string {
  if (!rows.length) return `| ${label} | 0 | | | | | | | |`
  const diffs = rows.map((r) => r.diff).sort((a, b) => a - b)
  const within = (m: number): number => diffs.filter((x) => Math.abs(x) <= m).length
  return `| ${label} | ${rows.length} | ${f(quantile(diffs, 0.5))} | ${f(quantile(diffs, 0.05))} | ${f(quantile(diffs, 0.95))} | ${f(diffs[0])} | ${f(diffs[diffs.length - 1])} | ${pct(within(1), rows.length)} | ${pct(within(3), rows.length)} |`
}

const HEAD = '| n | median | 5 % | 95 % | min | max | within 1 min | within 3 min |\n|---|---|---|---|---|---|---|---|---|'

function table(title: string, key: (p: Pair) => string | number, order?: (string | number)[], rows: Pair[] = pairs): string {
  const groups = new Map<string | number, Pair[]>()
  for (const p of rows) {
    const k = key(p)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(p)
  }
  const keys = order ?? [...groups.keys()].sort((a, b) => Number(a) - Number(b))
  return `| ${title} ${HEAD}\n${keys.map((k) => statRow(String(k), groups.get(k) ?? [])).join('\n')}\n`
}

const gasClass = (p: Pair): string =>
  p.c.deco === 21 ? 'air only' : p.c.deco <= 40 ? 'air + EAN22–40' : p.c.deco < 100 ? 'air + EAN50–90' : 'air + O₂'

console.log(`Dives compared: ${pairs.length} of ${(control ? controlCases() : gridCases()).length}. Not compared: ${JSON.stringify(skipped)}\n`)
console.log('Difference = Decorum runtime − Subsurface runtime, minutes. Negative: the Decorum plan is shorter.\n')
console.log(`| All dives ${HEAD}\n${statRow('all', pairs)}\n`)
console.log(table('Deco gas', gasClass, ['air only', 'air + EAN22–40', 'air + EAN50–90', 'air + O₂']))
console.log(table('GF Low', (p) => p.c.gfLow))
console.log(table('GF High', (p) => p.c.gfHigh))
console.log(table('Depth, m', (p) => p.c.depth))
console.log(table('Bottom time, min', (p) => p.c.bt))
console.log(table('Last stop, m', (p) => p.c.lastStop))
const runtimeClass = (p: Pair): string => (p.s.runtime < 60 ? '< 60' : p.s.runtime < 120 ? '60–120' : p.s.runtime < 240 ? '120–240' : '≥ 240')
const CLASSES = ['< 60', '60–120', '120–240', '≥ 240']
console.log(table('Subsurface runtime, min', runtimeClass, CLASSES))
// Mixes of 22–40 % are 73 % of the grid, and they are not the deco gases that divers carry. The same table for
// the usual gases alone: no deco gas, EAN50, EAN80, oxygen.
const usual = pairs.filter((p) => [21, 50, 80, 100].includes(p.c.deco))
console.log(table('Usual gases (none, 50, 80, 100): Subsurface runtime, min', runtimeClass, CLASSES, usual))
console.log(table('Usual gases: deco gas O2 %', (p) => p.c.deco, undefined, usual))
console.log(table('Usual gases, runtime under 120 min: GF Low', (p) => p.c.gfLow, undefined, usual.filter((p) => p.s.runtime < 120)))

const relative = pairs.filter((p) => p.s.runtime - p.c.bt > 5).map((p) => (100 * p.diff) / (p.s.runtime - p.c.bt)).sort((a, b) => a - b)
console.log(`Difference as a share of the Subsurface ascent time (dives with more than 5 min of ascent, n = ${relative.length}): median ${f(quantile(relative, 0.5))} %, 5 % ${f(quantile(relative, 0.05))} %, 95 % ${f(quantile(relative, 0.95))} %\n`)

// First stop: the deepest stop of each plan, metres (0: no stop).
const firstStop = (r: Row): number => (r.stops === '-' ? 0 : Number(r.stops.split(',')[0].split(':')[0]) / 1000)
const first = { same: 0, decorumDeeper: 0, decorumShallower: 0 }
for (const p of pairs) {
  const a = firstStop(p.d)
  const b = firstStop(p.s)
  if (a === b) first.same++
  else if (a > b) first.decorumDeeper++
  else first.decorumShallower++
}
console.log(`First stop, dives: same ${first.same}, Decorum deeper ${first.decorumDeeper}, Decorum shallower ${first.decorumShallower}`)
console.log(`First stop: same depth in ${pct(first.same, pairs.length)} of the dives, Decorum deeper in ${pct(first.decorumDeeper, pairs.length)}, Decorum shallower in ${pct(first.decorumShallower, pairs.length)}\n`)

const worst = [...pairs].sort((a, b) => a.diff - b.diff)
const show = (p: Pair): string => `| ${p.c.id} | ${p.d.runtime.toFixed(1)} | ${p.s.runtime.toFixed(1)} | ${f(p.diff)} | ${p.d.stops} | ${p.s.stops} |`
console.log('| Dive | Decorum | Subsurface | diff | Decorum stops (mm:s) | Subsurface stops (mm:s) |\n|---|---|---|---|---|---|')
console.log([...worst.slice(0, 5), ...worst.slice(-5)].map(show).join('\n'))

// The sample fixture: every 97th compared dive (97 is prime to the sizes of the grid axes, so the sample walks
// through all of them), plus the 20 dives at each end of the difference.
if (process.argv[4] && !control) {
  const picked = new Map<string, Pair>()
  pairs.forEach((p, i) => { if (i % 97 === 0) picked.set(p.c.id, p) })
  for (const p of [...worst.slice(0, 20), ...worst.slice(-20)]) picked.set(p.c.id, p)
  const cases = [...picked.values()].map((p) => [p.c.id, Math.round(p.s.runtime * 60), firstStop(p.s)])
  const head = { source: process.argv[5] ?? '', columns: 'dive id (scripts/oracle/grid.ts), Subsurface runtime in seconds, Subsurface first stop in metres' }
  writeFileSync(process.argv[4], `{"source": ${JSON.stringify(head.source)},\n"columns": ${JSON.stringify(head.columns)},\n"cases": [\n${cases.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`)
  console.error(`wrote ${process.argv[4]}: ${cases.length} dives`)
}
