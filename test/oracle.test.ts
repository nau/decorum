/**
 * Decorum against the Subsurface dive planner (truth oracle).
 *
 * test/fixtures/oracle-subsurface.json holds 1,942 dives of the comparison grid (scripts/oracle/grid.ts): every
 * 97th dive of the 185,328, and the 20 dives at each end of the difference. Its `source` field names the
 * Subsurface commit and the build. To make it again: scripts/oracle/subsurface/run.sh and scripts/oracle/compare.ts.
 *
 * Decorum does not copy the Subsurface GF rule (DECISIONS.md, ADR 2), so the runtimes are not equal. The limits
 * below are the measured differences on the full grid, rounded outward. A change to the deco logic that moves
 * Decorum away from Subsurface fails here; a change that moves it closer lets us make the limits smaller.
 */
import { describe, expect, it } from 'vitest'
import fixture from './fixtures/oracle-subsurface.json'
import { decorumInputs, type GridCase } from '../scripts/oracle/grid'
import { planNormal } from '../src/planner'

function parse(id: string): GridCase {
  const m = /^d(\d+)-b(\d+)-g(\d+)\.(\d+)-o(\d+)-l([36])$/.exec(id)
  if (!m) throw new Error(`bad dive id ${id}`)
  const [depth, bt, gfLow, gfHigh, deco, lastStop] = m.slice(1).map(Number)
  return { id, depth, bt, gfLow, gfHigh, deco, lastStop: lastStop as 3 | 6 }
}

interface Compared {
  id: string
  /** Subsurface runtime, min. */
  subsurface: number
  /** Decorum runtime − Subsurface runtime, min. */
  diff: number
  /** Decorum first stop − Subsurface first stop, m. */
  firstStopDiff: number
  bt: number
  lastStop: number
}

/** Sample dives for which Decorum gives no plan (a stop longer than 10 hours): id and Subsurface runtime, min. */
const noPlan: { id: string; subsurface: number }[] = []

const compared: Compared[] = (fixture.cases as [string, number, number][]).flatMap(([id, seconds, firstStop]) => {
  const c = parse(id)
  const { cylinders, settings } = decorumInputs(c)
  let r
  try {
    r = planNormal(cylinders, settings, c.bt)
  } catch (e) {
    if (!(e instanceof Error && e.message.startsWith('Deco stop longer than 10 hours'))) throw e
    noPlan.push({ id, subsurface: seconds / 60 })
    return []
  }
  if (!r) throw new Error(`no Decorum plan for ${id}`)
  const own = r.stops.find((s) => !s.switchOnly)?.depth ?? 0
  return [{ id, subsurface: seconds / 60, diff: r.runtime - seconds / 60, firstStopDiff: own - firstStop, bt: c.bt, lastStop: c.lastStop }]
})

/** Limits of Decorum − Subsurface, min, for a class of Subsurface runtime. Measured on the full grid on 2026-12-09. */
const CLASSES: { name: string; from: number; to: number; min: number; max: number }[] = [
  { name: 'under 60 min', from: 0, to: 60, min: -2, max: 2.5 }, // measured −1.7 … +2.1
  { name: '60–120 min', from: 60, to: 120, min: -2, max: 4.5 }, // measured −1.8 … +4.1
  { name: '120–240 min', from: 120, to: 240, min: -3.5, max: 6.5 }, // measured −2.9 … +6.1
]

describe('Decorum against Subsurface 6.0.5504', () => {
  it('has the fixture dives', () => {
    expect(compared.length + noPlan.length).toBe(1942)
  })

  it('gives no plan only where the Subsurface plan is longer than 12 hours', () => {
    // Decorum stops at a 10 hour stop. On the full grid this is 899 of 185,328 dives: all with a last stop of
    // 6 m and a deco mix of 28 % or leaner. The shortest Subsurface plan among them is 722 min.
    expect(noPlan.length).toBeLessThan(20)
    for (const r of noPlan) expect(r.subsurface, r.id).toBeGreaterThan(720)
  })

  for (const k of CLASSES) {
    it(`stays inside the measured difference for a Subsurface runtime of ${k.name}`, () => {
      const rows = compared.filter((r) => r.subsurface >= k.from && r.subsurface < k.to)
      expect(rows.length).toBeGreaterThan(200)
      for (const r of rows) {
        expect(r.diff, r.id).toBeGreaterThanOrEqual(k.min)
        expect(r.diff, r.id).toBeLessThanOrEqual(k.max)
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
    for (const r of compared.filter((x) => x.subsurface >= 240)) {
      expect(Math.abs(r.diff) / (r.subsurface - r.bt), r.id).toBeLessThanOrEqual(0.12)
    }
  })

  it('has its first stop at the first stop of Subsurface, or one step of the grid from it', () => {
    // On the full grid the first stop is the same in 99 % of the dives. Decorum is shallower in 1,811 dives:
    // in each of them the first stop of Subsurface is shorter than 1 min. Decorum is deeper in 3 dives.
    // With a last stop of 6 m, one step is from 6 m to the surface.
    for (const r of compared) expect(Math.abs(r.firstStopDiff), r.id).toBeLessThanOrEqual(r.lastStop)
    expect(compared.filter((r) => r.firstStopDiff === 0).length / compared.length).toBeGreaterThanOrEqual(0.97)
  })
})
