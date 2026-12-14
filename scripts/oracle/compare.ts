/**
 * Decorum against Subsurface on the dives of scripts/oracle/grid.ts: statistics as Markdown tables, and the
 * sample fixtures for test/oracle.test.ts. It compares the runtime, the stops, the gas, CNS and OTU.
 *
 * Usage (inside `nix develop`, after grid.ts and scripts/oracle/subsurface/run.sh have written their outputs):
 *   npx esbuild scripts/oracle/compare.ts --bundle --platform=node --format=cjs --outfile=.oracle/compare.cjs
 *   node .oracle/compare.cjs .oracle/decorum.out .oracle/subsurface.out [fixture.json "<source note>"]
 *   node .oracle/compare.cjs <decorum.out> <subsurface.out> control
 *   node .oracle/compare.cjs <decorum.out> <subsurface.out> settings [fixture.json "<source note>"]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { controlCases, gridCases, settingsCases, type GridCase } from './grid'

interface Row {
  runtime: number // minutes
  error: number
  switchDepth: string
  /** Stops as the driver prints them: depth_mm:seconds, the deepest first. */
  stops: string
  /** For each cylinder: [gas of the whole dive, gas of the ascent], litres at the surface. */
  gas: [number, number][]
  cns: number
  otu: number
}

function load(path: string): Map<string, Row> {
  const out = new Map<string, Row>()
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line) continue
    const [id, seconds, error, switchDepth, stops, gas, cns, otu] = line.split(' ')
    const pairs = gas === '-' ? [] : gas.split(',').map((g): [number, number] => [Number(g.split(':')[0]) / 1000, Number(g.split(':')[1]) / 1000])
    out.set(id, { runtime: Number(seconds) / 60, error: Number(error), switchDepth, stops, gas: pairs, cns: Number(cns), otu: Number(otu) })
  }
  return out
}

const decorum = load(process.argv[2])
const subsurface = load(process.argv[3])
const mode = process.argv[4] === 'control' || process.argv[4] === 'settings' ? process.argv[4] : 'grid'
const fixturePath = mode === 'grid' ? process.argv[4] : process.argv[5]
const sourceNote = (mode === 'grid' ? process.argv[5] : process.argv[6]) ?? ''
const cases = mode === 'control' ? controlCases() : mode === 'settings' ? settingsCases() : gridCases()

/** Stop time for each depth, minutes; depth in metres. */
const stopMap = (r: Row): Map<number, number> =>
  new Map(r.stops === '-' ? [] : r.stops.split(',').map((s): [number, number] => [Number(s.split(':')[0]) / 1000, Number(s.split(':')[1]) / 60]))

interface Pair {
  c: GridCase
  d: Row
  s: Row
  /** Decorum runtime − Subsurface runtime, minutes. Negative: the Decorum plan is shorter. */
  diff: number
  sameDepths: boolean
  /** Largest |Decorum − Subsurface| of the time at one stop, minutes. */
  stopDiff: number
  /** Largest |Decorum − Subsurface| of the stop time from the first stop to the end of a stop, minutes. */
  leaveDiff: number
}

function pair(c: GridCase, d: Row, s: Row): Pair {
  const a = stopMap(d)
  const b = stopMap(s)
  const depths = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => y - x)
  let stopDiff = 0
  let leaveDiff = 0
  let sum = 0
  for (const depth of depths) {
    const x = (a.get(depth) ?? 0) - (b.get(depth) ?? 0)
    sum += x
    stopDiff = Math.max(stopDiff, Math.abs(x))
    leaveDiff = Math.max(leaveDiff, Math.abs(sum))
  }
  return { c, d, s, diff: d.runtime - s.runtime, sameDepths: depths.every((x) => a.has(x) && b.has(x)), stopDiff, leaveDiff }
}

const pairs: Pair[] = []
/** Dives that Subsurface plans, with and without a Decorum plan: the fixture sample comes from these. */
const planned: { id: string; s: Row }[] = []
const skipped = { decorumNoPlan: 0, subsurfaceError: 0, switchDepth: 0, missing: 0, switchAboveLastStop: 0 }
// A deco gas with a switch depth above the last stop: Decorum does not use the gas, and Subsurface adds a stop at
// the switch depth. The two plans are not the same dive (DECISIONS.md).
const switchAboveLastStop = (c: GridCase, r: Row): boolean =>
  r.switchDepth !== '-' && r.switchDepth.split(',').some((mm) => Number(mm) < c.lastStop * 1000)
for (const c of cases) {
  const d = decorum.get(c.id)
  const s = subsurface.get(c.id)
  if (!d || !s) skipped.missing++
  else if (s.error) skipped.subsurfaceError++
  else if (d.switchDepth !== s.switchDepth) skipped.switchDepth++
  else if (switchAboveLastStop(c, d)) skipped.switchAboveLastStop++
  else {
    planned.push({ id: c.id, s })
    if (d.error) skipped.decorumNoPlan++
    else pairs.push(pair(c, d, s))
  }
}

const quantile = (sorted: number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
const f = (x: number): string => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1)
const pct = (n: number, of: number): string => `${((100 * n) / of).toFixed(0)} %`
const pct1 = (n: number, of: number): string => `${((100 * n) / of).toFixed(1)} %`

function statRow(label: string, rows: Pair[]): string {
  if (!rows.length) return `| ${label} | 0 | | | | | | | |`
  const diffs = rows.map((r) => r.diff).sort((a, b) => a - b)
  const within = (m: number): number => diffs.filter((x) => Math.abs(x) <= m).length
  return `| ${label} | ${rows.length} | ${f(quantile(diffs, 0.5))} | ${f(quantile(diffs, 0.05))} | ${f(quantile(diffs, 0.95))} | ${f(diffs[0])} | ${f(diffs[diffs.length - 1])} | ${pct(within(1), rows.length)} | ${pct(within(3), rows.length)} |`
}

const HEAD = '| n | median | 5 % | 95 % | min | max | within 1 min | within 3 min |\n|---|---|---|---|---|---|---|---|---|'

function groupBy(key: (p: Pair) => string | number, rows: Pair[]): Map<string | number, Pair[]> {
  const groups = new Map<string | number, Pair[]>()
  for (const p of rows) {
    const k = key(p)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(p)
  }
  return groups
}

function table(title: string, key: (p: Pair) => string | number, order?: (string | number)[], rows: Pair[] = pairs): string {
  const groups = groupBy(key, rows)
  const keys = order ?? [...groups.keys()].sort((a, b) => Number(a) - Number(b))
  return `| ${title} ${HEAD}\n${keys.map((k) => statRow(String(k), groups.get(k) ?? [])).join('\n')}\n`
}

/** A table of the distribution of one number of a dive. `value` gives null for a dive that has no such number. */
function distTable(title: string, key: (p: Pair) => string | number, order: (string | number)[], value: (p: Pair) => number | null, digits = 1): string {
  const groups = groupBy(key, pairs)
  const g = (x: number): string => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(digits)
  const lines = order.map((k) => {
    const v = (groups.get(k) ?? []).map(value).filter((x): x is number => x !== null).sort((a, b) => a - b)
    if (!v.length) return `| ${k} | 0 | | | | | |`
    return `| ${k} | ${v.length} | ${g(quantile(v, 0.5))} | ${g(quantile(v, 0.05))} | ${g(quantile(v, 0.95))} | ${g(v[0])} | ${g(v[v.length - 1])} |`
  })
  return `| ${title} | n | median | 5 % | 95 % | min | max |\n|---|---|---|---|---|---|---|\n${lines.join('\n')}\n`
}

const gasClass = (p: Pair): string =>
  p.c.deco === 21 ? 'air only' : p.c.deco <= 40 ? 'air + EAN22–40' : p.c.deco < 100 ? 'air + EAN50–90' : 'air + O₂'
const runtimeClass = (p: Pair): string => (p.s.runtime < 60 ? '< 60' : p.s.runtime < 120 ? '60–120' : p.s.runtime < 240 ? '120–240' : '≥ 240')
const CLASSES = ['< 60', '60–120', '120–240', '≥ 240']
const variant = (p: Pair): string => p.c.id.split('-').pop()!
const gasSet = (p: Pair): string => p.c.id.split('-').slice(-2)[0]
/** The rows of the tables below: the runtime class on the grid, the variant for the settings dives. */
const rowKey = mode === 'settings' ? variant : runtimeClass
const rowOrder = mode === 'settings' ? ['base', 'rates', 'switch', 'po2', 'app'] : CLASSES
const rowTitle = mode === 'settings' ? 'Variant' : 'Subsurface runtime, min'

console.log(`Dives compared: ${pairs.length} of ${cases.length}. Not compared: ${JSON.stringify(skipped)}\n`)
console.log('Difference = Decorum runtime − Subsurface runtime, minutes. Negative: the Decorum plan is shorter.\n')
console.log(`| All dives ${HEAD}\n${statRow('all', pairs)}\n`)
if (mode === 'settings') {
  console.log(table('Variant', variant, rowOrder))
  console.log(table('Gas set', gasSet, ['a50', 'a50o', 'n28']))
  for (const v of rowOrder) console.log(table(`Variant ${v}: Subsurface runtime, min`, runtimeClass, CLASSES, pairs.filter((p) => variant(p) === v)))
} else {
  console.log(table('Deco gas', gasClass, ['air only', 'air + EAN22–40', 'air + EAN50–90', 'air + O₂']))
  console.log(table('GF Low', (p) => p.c.gfLow))
  console.log(table('GF High', (p) => p.c.gfHigh))
  console.log(table('Depth, m', (p) => p.c.depth))
  console.log(table('Bottom time, min', (p) => p.c.bt))
  console.log(table('Last stop, m', (p) => p.c.lastStop))
  console.log(table('Subsurface runtime, min', runtimeClass, CLASSES))
  // Mixes of 22–40 % are 73 % of the grid, and they are not the deco gases that divers carry. The same table for
  // the usual gases alone: no deco gas, EAN50, EAN80, oxygen.
  const usual = pairs.filter((p) => [21, 50, 80, 100].includes(p.c.deco))
  console.log(table('Usual gases (none, 50, 80, 100): Subsurface runtime, min', runtimeClass, CLASSES, usual))
  console.log(table('Usual gases: deco gas O2 %', (p) => p.c.deco, undefined, usual))
  console.log(table('Usual gases, runtime under 120 min: GF Low', (p) => p.c.gfLow, undefined, usual.filter((p) => p.s.runtime < 120)))
}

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

// ───────────── Stops ─────────────
// "One stop": the largest difference of the time at one stop of a dive. "Leave": the largest difference of the
// stop time counted from the first stop to the end of a stop, which is the difference of the time at which the
// diver leaves that stop (the two planners travel between the stops in the same time).
{
  const groups = groupBy(rowKey, pairs)
  const lines = rowOrder.map((k) => {
    const rows = groups.get(k) ?? []
    if (!rows.length) return `| ${k} | 0 | | | | | | | |`
    const one = rows.map((r) => r.stopDiff).sort((a, b) => a - b)
    const leave = rows.map((r) => r.leaveDiff).sort((a, b) => a - b)
    return `| ${k} | ${rows.length} | ${pct1(rows.filter((r) => r.sameDepths).length, rows.length)} | ${pct1(one.filter((x) => x <= 1 + 1e-9).length, rows.length)} | ${quantile(one, 0.95).toFixed(1)} | ${one[one.length - 1].toFixed(1)} | ${pct1(leave.filter((x) => x <= 1 + 1e-9).length, rows.length)} | ${quantile(leave, 0.95).toFixed(1)} | ${leave[leave.length - 1].toFixed(1)} |`
  })
  console.log(`| Stops. ${rowTitle} | n | same stop depths | every stop within 1 min | one stop, 95 % | one stop, max | every leave time within 1 min | leave, 95 % | leave, max |\n|---|---|---|---|---|---|---|---|---|\n${lines.join('\n')}\n`)
}

// ───────────── Gas ─────────────
// Litres at the surface with the SAC of grid.ts. Differences in % of the Subsurface value; a dive counts only when
// that value is 50 L or more.
const sumOf = (r: Row, from: number, part: 0 | 1): number => r.gas.slice(from).reduce((sum, g) => sum + g[part], 0)
const bottomPhase = (r: Row): number => r.gas[0][0] - r.gas[0][1]
const rel = (a: number, b: number): number | null => (b >= 50 ? (100 * (a - b)) / b : null)
console.log(distTable(`Gas of the descent and the bottom, %. ${rowTitle}`, rowKey, rowOrder, (p) => rel(bottomPhase(p.d), bottomPhase(p.s)), 2))
console.log(distTable(`Gas of the ascent, all cylinders, %. ${rowTitle}`, rowKey, rowOrder, (p) => rel(sumOf(p.d, 0, 1), sumOf(p.s, 0, 1))))
console.log(distTable(`Gas of the ascent, all cylinders, L. ${rowTitle}`, rowKey, rowOrder, (p) => sumOf(p.d, 0, 1) - sumOf(p.s, 0, 1), 0))
console.log(distTable(`Bottom gas cylinder, whole dive, %. ${rowTitle}`, rowKey, rowOrder, (p) => rel(p.d.gas[0][0], p.s.gas[0][0])))
console.log(distTable(`Bottom gas cylinder, ascent only, L. ${rowTitle}`, rowKey, rowOrder, (p) => p.d.gas[0][1] - p.s.gas[0][1], 0))
console.log(distTable(`Deco gas cylinders, %. ${rowTitle}`, rowKey, rowOrder, (p) => (p.d.gas.length > 1 ? rel(sumOf(p.d, 1, 0), sumOf(p.s, 1, 0)) : null)))
console.log(distTable(`Deco gas cylinders, L. ${rowTitle}`, rowKey, rowOrder, (p) => (p.d.gas.length > 1 ? sumOf(p.d, 1, 0) - sumOf(p.s, 1, 0) : null), 0))

// ───────────── Oxygen ─────────────
console.log(distTable(`CNS, Decorum − Subsurface, points of %. ${rowTitle}`, rowKey, rowOrder, (p) => p.d.cns - p.s.cns))
console.log(distTable(`CNS, % of the Subsurface value (5 % or more). ${rowTitle}`, rowKey, rowOrder, (p) => (p.s.cns >= 5 ? (100 * (p.d.cns - p.s.cns)) / p.s.cns : null)))
console.log(distTable(`OTU, Decorum − Subsurface. ${rowTitle}`, rowKey, rowOrder, (p) => p.d.otu - p.s.otu))
console.log(distTable(`OTU, % of the Subsurface value (10 or more). ${rowTitle}`, rowKey, rowOrder, (p) => (p.s.otu >= 10 ? (100 * (p.d.otu - p.s.otu)) / p.s.otu : null)))

const worst = [...pairs].sort((a, b) => a.diff - b.diff)
const show = (p: Pair): string => `| ${p.c.id} | ${p.d.runtime.toFixed(1)} | ${p.s.runtime.toFixed(1)} | ${f(p.diff)} | ${p.d.stops} | ${p.s.stops} |`
console.log('| Dive | Decorum | Subsurface | diff | Decorum stops (mm:s) | Subsurface stops (mm:s) |\n|---|---|---|---|---|---|')
console.log([...worst.slice(0, 5), ...worst.slice(-5)].map(show).join('\n'))

// The sample fixture. Grid: every 97th dive that Subsurface plans (97 is prime to the sizes of the grid axes, so
// the sample walks through all of them), plus the 20 dives at each end of the difference. Settings: every dive.
if (fixturePath && mode !== 'control') {
  const picked = new Map<string, Row>()
  planned.forEach((p, i) => { if (mode === 'settings' || i % 97 === 0) picked.set(p.id, p.s) })
  if (mode === 'grid') for (const p of [...worst.slice(0, 20), ...worst.slice(-20)]) picked.set(p.c.id, p.s)
  const stops = (r: Row): string => (r.stops === '-' ? '' : r.stops.split(',').map((s) => `${Number(s.split(':')[0]) / 1000}:${s.split(':')[1]}`).join(','))
  const rows = [...picked.entries()].map(([id, r]) => [id, Math.round(r.runtime * 60), stops(r), r.gas.map((g) => g.map(Math.round)), r.cns, r.otu])
  const columns = 'dive id (scripts/oracle/grid.ts), Subsurface runtime in seconds, Subsurface stops as metres:seconds, for each cylinder [gas of the whole dive, gas of the ascent] in litres at a SAC of 20 L/min, CNS in %, OTU'
  writeFileSync(fixturePath, `{"source": ${JSON.stringify(sourceNote)},\n"columns": ${JSON.stringify(columns)},\n"cases": [\n${rows.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`)
  console.error(`wrote ${fixturePath}: ${rows.length} dives`)
}
