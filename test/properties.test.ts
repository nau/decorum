/**
 * Property tests of the deco and gas model. They need no other planner: each property is a rule that the plan
 * must keep for every dive in the region that Decorum is compared in (see DECISIONS.md):
 * depth 30–70 m, bottom time 10–60 min, GF Low 35–60, GF High 70–95, air with one optional deco gas.
 *
 * The dives are random with a fixed seed, so a failure names a dive that fails again on the next run.
 * The GF limit check follows the audit in arXiv:2612.05016, which tests four planners against their own GF line.
 */
import { describe, expect, it } from 'vitest'
import { SURFACE_PRESSURE, ZHL16C, depthToPressure } from '../src/buhlmann'
import { cylinderType, planNormal, type Cylinder, type ScenarioResult, type Settings } from '../src/planner'

/** mulberry32: a small seeded generator, enough for test dives. */
function generator(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Dive {
  depth: number
  bt: number
  gfLow: number
  gfHigh: number
  /** O2 % of the deco gas, or null for air only. */
  deco: number | null
  lastStop: 3 | 6
}

const DECO = [null, 32, 36, 40, 50, 60, 80, 100]

function randomDive(rnd: () => number): Dive {
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1))
  return {
    depth: int(30, 70), bt: int(10, 60), gfLow: int(35, 60), gfHigh: int(70, 95),
    deco: DECO[int(0, DECO.length - 1)], lastStop: rnd() < 0.5 ? 3 : 6,
  }
}

const name = (d: Dive): string => `${d.depth} m / ${d.bt} min, GF ${d.gfLow}/${d.gfHigh}, deco ${d.deco ?? 'none'}, last stop ${d.lastStop}`

/** The settings of the app, with air as the only bottom gas and a small RMV, so that no cylinder runs empty. */
function inputs(d: Dive, rmv = 2): { cylinders: Cylinder[]; settings: Settings } {
  const cyl = (o2: number): Cylinder => ({ typeId: 's15', o2, pressure: 232, active: true })
  return {
    cylinders: d.deco === null ? [cyl(21)] : [cyl(21), cyl(d.deco)],
    settings: {
      depth: d.depth, gfLow: d.gfLow, gfHigh: d.gfHigh, lastStop: d.lastStop,
      rmvBottom: rmv, rmvDeco: rmv, rmvStress: rmv, stressMinutes: 0, reserve: 0,
      descentRate: 20, ascentRate: 9, stopAscentRate: 3,
      ppO2Bottom: 0.21 * depthToPressure(d.depth) + 0.005, ppO2Deco: 1.6, switchStop: 1, doubleFailure: false,
    },
  }
}

const NEVER_ENDS = 'Deco stop longer than 10 hours'

/** The plan, or null when a stop is longer than 10 hours (see the first test). */
function plan(d: Dive, record = false): ScenarioResult | null {
  const { cylinders, settings } = inputs(d)
  try {
    return planNormal(cylinders, settings, d.bt, record)
  } catch (e) {
    if (e instanceof Error && e.message.startsWith(NEVER_ENDS)) return null
    throw e
  }
}

const dives = (seed: number, n: number): Dive[] => {
  const rnd = generator(seed)
  return Array.from({ length: n }, () => randomDive(rnd))
}

describe('properties of the normal plan', () => {
  it('gives a plan for every dive, except where a 6 m stop on air is longer than 10 hours', () => {
    // On air at 6 m the slow compartments lose nitrogen very slowly, or not at all with a low GF High.
    // The model stops at 10 hours and gives no plan (899 of the 185,328 dives of the grid, all with last stop 6 m).
    const failed = dives(1, 600).filter((d) => plan(d) === null)
    for (const d of failed) {
      expect(d.lastStop, name(d)).toBe(6)
      expect(d.deco, name(d)).toBeNull()
      expect(d.depth * d.bt, name(d)).toBeGreaterThan(1500)
    }
    expect(failed.length).toBeLessThan(20)
  })

  it('has stops on the 3 m grid, deepest first, in whole minutes, not above the last stop', () => {
    for (const d of dives(2, 400)) {
      const r = plan(d)
      if (!r) continue
      const depths = r.stops.map((s) => s.depth)
      for (const s of r.stops) {
        expect(s.depth % 3, name(d)).toBe(0)
        expect(s.depth, name(d)).toBeGreaterThanOrEqual(d.lastStop)
        expect(Number.isInteger(s.minutes) && s.minutes >= 1, name(d)).toBe(true)
      }
      expect([...depths].sort((a, b) => b - a), name(d)).toEqual(depths)
      expect(new Set(depths).size, name(d)).toBe(depths.length)
      expect(r.runtime, name(d)).toBeCloseTo(d.bt + r.tts, 9)
    }
  })

  it('never gives a shorter runtime for a longer bottom time', () => {
    for (const d of dives(3, 300)) {
      const a = plan(d)
      const b = plan({ ...d, bt: d.bt + 5 })
      if (a && b) expect(b.runtime, name(d)).toBeGreaterThanOrEqual(a.runtime)
    }
  })

  it('never gives a shorter runtime for a deeper dive', () => {
    for (const d of dives(4, 300)) {
      if (d.depth > 65) continue
      const a = plan(d)
      const b = plan({ ...d, depth: d.depth + 5 })
      if (a && b) expect(b.runtime, name(d)).toBeGreaterThanOrEqual(a.runtime)
    }
  })

  it('never gives a longer runtime for a higher GF High', () => {
    for (const d of dives(5, 300)) {
      if (d.gfHigh > 90) continue
      const a = plan(d)
      const b = plan({ ...d, gfHigh: d.gfHigh + 5 })
      if (a && b) expect(b.runtime, name(d)).toBeLessThanOrEqual(a.runtime)
    }
  })

  it('keeps its own GF limit: at each stop depth and at the surface no compartment is above its line', () => {
    let checked = 0
    for (const d of dives(6, 300)) {
      const r = plan(d, true)
      if (!r) continue
      // The limit of a compartment is a straight line in tissue pressure: GF High at the surface, GF Low at the
      // depth that the plan reports (gfLowDepth). As a gradient factor at ambient pressure p this is
      // (limit − p) / (M-value − p). GF99 is the highest gradient factor of all compartments, so it cannot be
      // above the highest of these limits.
      const anchor = depthToPressure(r.gfLowDepth)
      const limit = (depth: number): number => {
        const p = depthToPressure(depth)
        let worst = 0
        for (const { a, b } of ZHL16C) {
          const m = (x: number, gf: number): number => x + (gf / 100) * (a + x / b - x)
          const atSurface = m(SURFACE_PRESSURE, d.gfHigh)
          const line = atSurface + ((m(anchor, d.gfLow) - atSurface) * (p - SURFACE_PRESSURE)) / (anchor - SURFACE_PRESSURE)
          worst = Math.max(worst, (100 * (line - p)) / (a + p / b - p))
        }
        return worst
      }
      expect(r.gfLowDepth, name(d)).toBeGreaterThanOrEqual(1.0 / 0.10101 - 1e-9)
      for (const s of r.samples) {
        if (s.runtime < d.bt || s.depth === 0) continue
        const onGrid = Math.abs(s.depth / 3 - Math.round(s.depth / 3)) < 1e-9
        if (!onGrid || s.depth < d.lastStop) continue
        expect(s.gf99, `${name(d)} at ${s.depth} m, runtime ${s.runtime}`).toBeLessThanOrEqual(limit(s.depth) + 0.01)
        expect(s.gf99, `${name(d)} at ${s.depth} m, runtime ${s.runtime}`).toBeLessThanOrEqual(d.gfHigh + 0.01)
        checked++
      }
      expect(r.surfaceGF, name(d)).toBeLessThanOrEqual(d.gfHigh + 0.01)
    }
    // The test must look at many points: a filter that matches nothing would pass too.
    expect(checked).toBeGreaterThan(5000)
  })

  it('takes from the cylinders exactly the gas that the profile uses', () => {
    for (const d of dives(7, 300)) {
      const rmv = 2
      const { cylinders } = inputs(d, rmv)
      const r = plan(d)
      if (!r) continue
      let used = 0
      for (let i = 1; i < r.profile.length; i++) {
        const a = r.profile[i - 1]
        const b = r.profile[i]
        const mean = (depthToPressure(a.depth) + depthToPressure(b.depth)) / 2
        used += rmv * (mean / SURFACE_PRESSURE) * (b.runtime - a.runtime)
      }
      const taken = cylinders.reduce((sum, c, i) => sum + (c.pressure - r.endPressures[i]) * cylinderType(c.typeId).volume, 0)
      expect(taken, name(d)).toBeCloseTo(used, 6)
    }
  })
})
