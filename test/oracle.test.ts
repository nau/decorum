/**
 * Decorum against the Subsurface dive planner (truth oracle): runtime, stops, gas, CNS and OTU.
 *
 * test/fixtures/oracle-subsurface.json holds 1,951 dives of the comparison grid (scripts/oracle/grid.ts): every
 * 97th dive of the 185,328, and the 20 dives at each end of the runtime difference.
 * test/fixtures/oracle-subsurface-settings.json holds the 1,840 settings dives that the two planners can both
 * plan: other rates, a stop at a gas switch, a lower ppO2 limit, nitrox on the bottom, two deco gases.
 * The `source` field of a fixture names the Subsurface commit and the build. To make them again:
 * scripts/oracle/subsurface/run.sh and scripts/oracle/compare.ts.
 *
 * Decorum makes each stop a whole number of minutes, so the two plans are not equal. The limits below are the
 * measured differences on all the dives (DECISIONS.md, ADR 1 and ADR 2), rounded outward. A change to the deco
 * or gas logic that moves Decorum away from Subsurface fails here; a change that moves it closer lets us make the
 * limits smaller.
 */
import { describe, expect, it } from 'vitest'
import grid from './fixtures/oracle-subsurface.json'
import settings from './fixtures/oracle-subsurface-settings.json'
import { decorumInputs, gridCases, settingsCases, totals, type GridCase } from '../scripts/oracle/grid'
import { planNormal } from '../src/planner'

/** A fixture row: id, runtime s, stops "metres:seconds,…", [whole dive, ascent] litres for each cylinder, CNS %, OTU. */
type FixtureRow = [string, number, string, [number, number][], number, number]

const CASES = new Map<string, GridCase>([...gridCases(), ...settingsCases()].map((c) => [c.id, c]))

interface Compared {
  id: string
  c: GridCase
  /** Subsurface runtime, min. */
  subsurface: number
  /** Decorum runtime − Subsurface runtime, min. */
  diff: number
  /** Decorum first stop − Subsurface first stop, m. */
  firstStopDiff: number
  sameDepths: boolean
  /** Largest difference of the time at one stop, min. */
  stopDiff: number
  /** Largest difference of the time at which the diver leaves a stop, min. */
  leaveDiff: number
  /** Decorum − Subsurface, gas of the descent and the bottom, % of the Subsurface value. */
  bottomPhase: number
  /** Decorum − Subsurface, bottom gas cylinder in the whole dive, %. */
  bottomCylinder: number
  /** Gas of the ascent from all cylinders, L: Subsurface, and Decorum − Subsurface. */
  ascent: number
  ascentDiff: number
  /** Gas from the deco cylinders, L: Subsurface, and Decorum − Subsurface. */
  deco: number
  decoDiff: number
  /** Decorum − Subsurface. Subsurface gives whole numbers. */
  cnsDiff: number
  otuDiff: number
}

interface NoPlan { id: string; subsurface: number }

function compare(rows: FixtureRow[]): { compared: Compared[]; noPlan: NoPlan[] } {
  const compared: Compared[] = []
  /** Dives for which Decorum gives no plan (a stop longer than 10 hours). */
  const noPlan: NoPlan[] = []
  for (const [id, seconds, stopText, gas, cns, otu] of rows) {
    const c = CASES.get(id)
    if (!c) throw new Error(`unknown dive id ${id}`)
    const { cylinders, settings: s } = decorumInputs(c)
    let r
    try {
      r = planNormal(cylinders, s, c.bt)
    } catch (e) {
      if (!(e instanceof Error && e.message.startsWith('Deco stop longer than 10 hours'))) throw e
      noPlan.push({ id, subsurface: seconds / 60 })
      continue
    }
    if (!r) throw new Error(`no Decorum plan for ${id}`)

    const own = new Map(r.stops.filter((x) => !x.switchOnly).map((x) => [x.depth, x.minutes]))
    const ref = new Map(stopText ? stopText.split(',').map((x): [number, number] => [Number(x.split(':')[0]), Number(x.split(':')[1]) / 60]) : [])
    const depths = [...new Set([...own.keys(), ...ref.keys()])].sort((a, b) => b - a)
    let stopDiff = 0
    let leaveDiff = 0
    let sum = 0
    for (const depth of depths) {
      const x = (own.get(depth) ?? 0) - (ref.get(depth) ?? 0)
      sum += x
      stopDiff = Math.max(stopDiff, Math.abs(x))
      leaveDiff = Math.max(leaveDiff, Math.abs(sum))
    }

    const t = totals(cylinders, r)
    const sumOf = (g: [number, number][], from: number, part: 0 | 1): number => g.slice(from).reduce((a, x) => a + x[part], 0)
    const bottomPhase = (g: [number, number][]): number => g[0][0] - g[0][1]
    compared.push({
      id, c,
      subsurface: seconds / 60,
      diff: r.runtime - seconds / 60,
      firstStopDiff: Math.max(0, ...own.keys()) - Math.max(0, ...ref.keys()),
      sameDepths: depths.every((d) => own.has(d) && ref.has(d)),
      stopDiff, leaveDiff,
      bottomPhase: (100 * (bottomPhase(t.gas) - bottomPhase(gas))) / bottomPhase(gas),
      bottomCylinder: (100 * (t.gas[0][0] - gas[0][0])) / gas[0][0],
      ascent: sumOf(gas, 0, 1),
      ascentDiff: sumOf(t.gas, 0, 1) - sumOf(gas, 0, 1),
      deco: sumOf(gas, 1, 0),
      decoDiff: sumOf(t.gas, 1, 0) - sumOf(gas, 1, 0),
      cnsDiff: t.cns - cns,
      otuDiff: t.otu - otu,
    })
  }
  return { compared, noPlan }
}

const between = (value: number, [min, max]: readonly [number, number], id: string): void => {
  expect(value, id).toBeGreaterThanOrEqual(min)
  expect(value, id).toBeLessThanOrEqual(max)
}

describe('Decorum against Subsurface 6.0.5504, the grid', () => {
  const { compared, noPlan } = compare(grid.cases as FixtureRow[])

  /**
   * Limits for a class of Subsurface runtime, measured on the full grid on 2026-12-14 (runtime: 2026-12-09).
   * Times in min, gas in litres at a SAC of 20 L/min, CNS in points of %.
   */
  const CLASSES: {
    name: string; from: number; to: number
    runtime: [number, number]; stop: number; leave: number; ascentGas: [number, number]; decoGas: [number, number]; cns: [number, number]
  }[] = [
    // measured: runtime −1.7 … +2.1, one stop 1.7, leave 2.1, ascent gas −68 … +88, deco gas −47 … +63, CNS −2.6 … +13.7
    { name: 'under 60 min', from: 0, to: 60, runtime: [-2, 2.5], stop: 2, leave: 2.5, ascentGas: [-75, 95], decoGas: [-55, 70], cns: [-3, 14] },
    // measured: runtime −1.8 … +4.1, one stop 3.3, leave 4.1, ascent gas −81 … +153, deco gas −75 … +156, CNS −3.0 … +23.6
    { name: '60–120 min', from: 60, to: 120, runtime: [-2, 4.5], stop: 3.5, leave: 4.5, ascentGas: [-90, 165], decoGas: [-85, 165], cns: [-3.5, 24] },
    // measured: runtime −2.9 … +6.1, one stop 5.3, leave 6.1, ascent gas −150 … +216, deco gas −77 … +206, CNS −3.8 … +44.9
    { name: '120–240 min', from: 120, to: 240, runtime: [-3.5, 6.5], stop: 5.5, leave: 6.5, ascentGas: [-160, 230], decoGas: [-85, 220], cns: [-4, 45] },
  ]
  const inClass = (k: { from: number; to: number }): Compared[] => compared.filter((r) => r.subsurface >= k.from && r.subsurface < k.to)
  const long = compared.filter((r) => r.subsurface >= 240)

  it('has the fixture dives', () => {
    expect(compared.length + noPlan.length).toBe(1951)
  })

  it('gives no plan only where the Subsurface plan is longer than 12 hours', () => {
    // Decorum stops at a 10 hour stop. On the full grid this is 899 of 185,328 dives: all with a last stop of
    // 6 m and a deco mix of 28 % or leaner. The shortest Subsurface plan among them is 722 min.
    expect(noPlan.length).toBeLessThan(20)
    for (const r of noPlan) expect(r.subsurface, r.id).toBeGreaterThan(720)
  })

  for (const k of CLASSES) {
    it(`stays inside the measured runtime difference for a Subsurface runtime of ${k.name}`, () => {
      const rows = inClass(k)
      expect(rows.length).toBeGreaterThan(200)
      for (const r of rows) between(r.diff, k.runtime, r.id)
    })

    it(`stays inside the measured stop differences for a Subsurface runtime of ${k.name}`, () => {
      for (const r of inClass(k)) {
        expect(r.stopDiff, r.id).toBeLessThanOrEqual(k.stop)
        expect(r.leaveDiff, r.id).toBeLessThanOrEqual(k.leave)
      }
    })

    it(`stays inside the measured gas differences for a Subsurface runtime of ${k.name}`, () => {
      for (const r of inClass(k)) {
        between(r.ascentDiff, k.ascentGas, r.id)
        between(r.decoDiff, k.decoGas, r.id)
        between(r.bottomCylinder, [-3, 3], r.id) // measured −2.5 … +2.4 %
      }
    })

    it(`stays inside the measured CNS and OTU differences for a Subsurface runtime of ${k.name}`, () => {
      for (const r of inClass(k)) {
        between(r.cnsDiff, k.cns, r.id)
        between(r.otuDiff, [-3, 3.5], r.id) // measured −2.5 … +3.2
      }
    })
  }

  it('is within 1 min of Subsurface in at least 95 % of the dives with a runtime under 60 min', () => {
    const rows = compared.filter((r) => r.subsurface < 60)
    expect(rows.filter((r) => Math.abs(r.diff) <= 1).length / rows.length).toBeGreaterThanOrEqual(0.95)
  })

  it('is within 1 min of Subsurface in at least 85 % of the dives with a runtime of 60–120 min', () => {
    const rows = compared.filter((r) => r.subsurface >= 60 && r.subsurface < 120)
    expect(rows.filter((r) => Math.abs(r.diff) <= 1).length / rows.length).toBeGreaterThanOrEqual(0.85)
  })

  it('stays within 12 % of the Subsurface ascent time on dives of 4 hours and more', () => {
    // These are air dives with hours at the last stop. A small change of the tissue limit moves the end of the
    // stop by tens of minutes, so the limit is relative.
    for (const r of long) expect(Math.abs(r.diff) / (r.subsurface - r.c.bt), r.id).toBeLessThanOrEqual(0.12)
  })

  it('stays inside the measured gas, CNS and OTU differences on dives of 4 hours and more', () => {
    for (const r of long) {
      between((100 * r.ascentDiff) / r.ascent, [-2, 9], r.id) // measured −1.0 … +8.6 %
      if (r.deco > 0) between((100 * r.decoDiff) / r.deco, [-2, 7], r.id) // measured −0.8 … +5.9 %
      between(r.bottomCylinder, [-2, 7], r.id) // measured −1.1 … +6.7 %
      between(r.cnsDiff, [-5, 67], r.id) // measured −4.4 … +66.7
      between(r.otuDiff, [-3, 5], r.id) // measured −2.0 … +4.7
    }
  })

  it('has its first stop at the first stop of Subsurface, or one step of the grid from it', () => {
    // On the full grid the first stop is the same in 99 % of the dives. Decorum is shallower in 1,811 dives:
    // in each of them the first stop of Subsurface is shorter than 1 min. Decorum is deeper in 3 dives.
    // With a last stop of 6 m, one step is from 6 m to the surface.
    for (const r of compared) expect(Math.abs(r.firstStopDiff), r.id).toBeLessThanOrEqual(r.c.lastStop)
    expect(compared.filter((r) => r.firstStopDiff === 0).length / compared.length).toBeGreaterThanOrEqual(0.97)
  })

  it('has its stops at the stop depths of Subsurface in at least 97 % of the dives', () => {
    // Full grid: 98.1 % (runtime under 60 min) to 99.5 % (4 hours and more).
    expect(compared.filter((r) => r.sameDepths).length / compared.length).toBeGreaterThanOrEqual(0.97)
  })

  it('uses the gas of Subsurface on the descent and on the bottom', () => {
    // Full grid: −0.08 … −0.02 %. Both planners take the SAC at the mean pressure of a segment. The fixture
    // holds whole litres, which adds up to 0.1 % on the shortest dives.
    for (const r of compared) expect(Math.abs(r.bottomPhase), r.id).toBeLessThanOrEqual(0.2)
  })
})

describe('Decorum against Subsurface 6.0.5504, the settings dives', () => {
  const { compared, noPlan } = compare(settings.cases as FixtureRow[])
  const variant = (r: Compared): string => r.id.split('-').pop()!

  /**
   * Limits for each variant of scripts/oracle/grid.ts, measured on 2026-12-14 on these same dives. In `rates`,
   * `switch` and `app` the two planners follow different rules (DECISIONS.md), so the limits are wider.
   * With a switch stop the leave limit is 1 min above the runtime limit: the two planners do not count the
   * minute of the switch at the same stop, and the runtime range is that of `base`.
   */
  const VARIANTS: Record<string, { runtime: [number, number]; leave: number; ascentGas: [number, number]; otu: [number, number] }> = {
    base: { runtime: [-1.5, 3.5], leave: 3.5, ascentGas: [-70, 125], otu: [-3, 4] }, // −1.0 … +3.1, 3.1, −63 … +116, −2.4 … +3.5
    rates: { runtime: [-4, 5], leave: 3.5, ascentGas: [-190, 170], otu: [-4, 6] }, // −3.5 … +4.4, 3.3, −179 … +160, −3.5 … +5.7
    switch: { runtime: [-1.5, 3.5], leave: 4.5, ascentGas: [-70, 125], otu: [-3, 3.5] }, // −1.0 … +3.1, 4.1, −63 … +116, −2.4 … +2.9
    po2: { runtime: [-1.5, 4.5], leave: 4.5, ascentGas: [-50, 150], otu: [-2.5, 3] }, // −0.9 … +4.1, 4.1, −42 … +139, −2.0 … +2.5
    app: { runtime: [-3.5, 5], leave: 4.5, ascentGas: [-180, 170], otu: [-4.5, 3.5] }, // −3.2 … +4.4, 4.3, −172 … +160, −3.9 … +3.1
  }

  it('has a Decorum plan for each of the fixture dives', () => {
    expect(noPlan.length).toBe(0)
    expect(compared.length).toBe(1840)
  })

  for (const [name, k] of Object.entries(VARIANTS)) {
    it(`stays inside the measured differences for the variant ${name}`, () => {
      const rows = compared.filter((r) => variant(r) === name)
      expect(rows.length).toBeGreaterThan(300)
      for (const r of rows) {
        between(r.diff, k.runtime, r.id)
        expect(r.leaveDiff, r.id).toBeLessThanOrEqual(k.leave)
        between(r.ascentDiff, k.ascentGas, r.id)
        between(r.otuDiff, k.otu, r.id)
        between(r.cnsDiff, [-4, 50], r.id) // measured −3.7 … +48.6
        expect(Math.abs(r.bottomPhase), r.id).toBeLessThanOrEqual(0.2)
      }
    })
  }

  it('has the stop depths of Subsurface where the two planners follow the same rules', () => {
    // base 100 %, po2 99.0 %. With the other variants the slow ascent of Subsurface starts deeper, and the
    // first short stops are not the same.
    const rows = compared.filter((r) => ['base', 'po2'].includes(variant(r)))
    expect(rows.filter((r) => r.sameDepths).length / rows.length).toBeGreaterThanOrEqual(0.99)
  })
})
