import { describe, expect, it } from 'vitest'
import { depthToPressure, loadSegment, surfaceTissues, toleratedPressure } from '../src/buhlmann'
import { planAt, solve, type Cylinder, type Settings } from '../src/planner'

const cyl = (typeId: string, o2: number, pressure: number, active = true): Cylinder => ({ typeId, o2, pressure, active })

/** Settings from the original ChatGPT sanity check (Rosalie Moller, 45 m). */
const rosalie: Settings = {
  depth: 45, gfLow: 50, gfHigh: 80, lastStop: 6, rmvBottom: 18, rmvDeco: 18, rmvStress: 18, stressMinutes: 0,
  reserve: 40, descentRate: 20, ascentRate: 10, stopAscentRate: 10, ppO2Bottom: 1.4, ppO2Deco: 1.4, switchStop: 0,
  doubleFailure: false,
}
const rack = [cyl('x11', 21, 200), cyl('x11', 21, 200), cyl('x11', 32, 200), cyl('al40', 50, 207, false)]

describe('ZHL-16C', () => {
  it('gives the textbook ~16 min no-stop limit at 30 m on air with GF 100/100', () => {
    let ndl = 0
    for (let t = 1; t < 60; t++) {
      const tissues = loadSegment(surfaceTissues(), 30, 30, t, 0.79)
      if (toleratedPressure(tissues, 1) <= depthToPressure(0)) ndl = t
    }
    expect(ndl).toBe(16)
  })
})

describe('gas envelope solver', () => {
  it('limits the single-failure dive by lost deco gas (~21–22 min)', () => {
    const sol = solve(rack, rosalie)
    expect(sol.maxBT).toBeGreaterThanOrEqual(20)
    expect(sol.maxBT).toBeLessThanOrEqual(23)
    expect(sol.bottleneck?.kind).toBe('lostDeco')
  })

  it('shortens the dive when double failure is required (~17–18 min)', () => {
    const sol = solve(rack, { ...rosalie, doubleFailure: true })
    expect(sol.maxBT).toBeGreaterThanOrEqual(16)
    expect(sol.maxBT).toBeLessThanOrEqual(18)
  })

  it('keeps every remaining cylinder above reserve at the max bottom time', () => {
    const { maxBT } = solve(rack, rosalie)
    for (const r of planAt(rack, rosalie, maxBT!)) expect(r.ok).toBe(true)
  })

  it('reports an error when no mix is breathable at depth', () => {
    expect(solve([cyl('x11', 50, 200), ...rack.slice(1).map((c) => ({ ...c, active: false }))], rosalie).errors).not.toHaveLength(0)
  })
})

/**
 * Reference plans: salt water, descent 20 m/min, ascent 10 m/min, 1 min switch stops, ppO2 deco 1.6.
 * GasPlanner (github.com/jirkapok/GasPlanner, commit ff48b60) and Subsurface (core/dive.cpp gas_mod)
 * round the MOD to the 3 m stop grid, so O2 (MOD 5.8 m at 1.6) is breathed at 6 m.
 */
const deco: Settings = {
  ...rosalie, ppO2Bottom: 1.4, ppO2Deco: 1.6, switchStop: 1, rmvBottom: 10, rmvDeco: 10, rmvStress: 10, reserve: 0,
}
const big = (o2: number): Cylinder => cyl('s15', o2, 232)

describe('gas switches on the stop grid', () => {
  it('switches to O2 at 6 m: 45 m / 25 min air + O2, GF 50/80, last stop 6 → TTS ~28 min', () => {
    // Source: Python port of GasPlanner's algorithm (ff48b60) gives TTS 28.3 min; the MOD rule is Subsurface core/dive.cpp:2571.
    const normal = planAt([big(21), big(21), big(100), cyl('s15', 21, 0, false)], { ...deco, gfLow: 50, gfHigh: 80, lastStop: 6 }, 25)[0]
    expect(normal.stops.some((st) => st.depth === 6 && st.o2 === 100)).toBe(true)
    expect(normal.tts).toBeGreaterThanOrEqual(27)
    expect(normal.tts).toBeLessThanOrEqual(30)
  })

  it('uses EAN50 at 21 m and O2 at 6 m: 30 m / 10 min, last stop 3', () => {
    // Source: GasPlanner BuhlmannAlgorithm.spec.ts:374 (ff48b60): switch stops at 21 m and 6 m.
    const normal = planAt([big(21), big(21), big(50), big(100)], { ...deco, depth: 30, lastStop: 3 }, 10)[0]
    expect(normal.stops.some((st) => st.depth === 21 && st.o2 === 50)).toBe(true)
    expect(normal.stops.some((st) => st.depth === 6 && st.o2 === 100)).toBe(true)
  })
})

describe('lost back gas with two different back-gas mixes', () => {
  it('never breathes the mix of the lost cylinder', () => {
    // 40 m, air + EAN28 back gas, ppO2 deco 1.2 (EAN28 usable from 30 m). Losing the air cylinder
    // must leave the diver on EAN28 for the whole ascent. Source: mass balance – gas must come from a cylinder.
    const s: Settings = { ...deco, depth: 40, ppO2Bottom: 1.6, ppO2Deco: 1.2, lastStop: 3 }
    const rack2 = [cyl('x11', 21, 200), cyl('x11', 28, 200), cyl('x11', 21, 200, false), cyl('x11', 21, 200, false)]
    const lostAir = planAt(rack2, s, 15).find((r) => r.kind === 'lostBack' && r.lost.includes(0))!
    expect(lostAir).toBeDefined()
    for (const st of lostAir.stops) expect(st.o2).toBeGreaterThanOrEqual(28)
  })
})

describe('air deco, last stop 6 m', () => {
  it('40 m / 19 min air, GF 40/85 → runtime ~40 min', () => {
    // Source: Python port of GasPlanner's algorithm (ff48b60), ascent 9 m/min, last stop 6 m:
    // 12 m 65 s, 9 m 123 s, 6 m 783 s, runtime 39.6 min (40.7 with whole-minute stops).
    // We ascend between stops at 3 m/min, so the 12 m and 9 m stops become travel time; the runtime must agree.
    const s: Settings = { ...deco, depth: 40, gfLow: 40, gfHigh: 85, lastStop: 6, ascentRate: 9, stopAscentRate: 3 }
    const normal = planAt([big(21), big(21), cyl('s15', 21, 0, false), cyl('s15', 21, 0, false)], s, 19)[0]
    expect(normal.runtime).toBeGreaterThanOrEqual(38.6)
    expect(normal.runtime).toBeLessThanOrEqual(41.7)
  })
})

describe('dive profile', () => {
  it('runs from the surface to the planned depth and back, and agrees with the runtime and the stops', () => {
    // Source: consistency with the schedule of the same plan (no external reference; the profile is a trace of it).
    const normal = planAt(rack, rosalie, 20)[0]
    const p = normal.profile
    expect(p[0]).toEqual({ runtime: 0, depth: 0, o2: 0 })
    expect(Math.max(...p.map((q) => q.depth))).toBe(45)
    expect(p[p.length - 1].depth).toBe(0)
    expect(p[p.length - 1].runtime).toBeCloseTo(normal.runtime, 9)
    for (let i = 1; i < p.length; i++) expect(p[i].runtime).toBeGreaterThan(p[i - 1].runtime)
    // Every stop appears as a flat segment at its depth that ends at the stop's leave time.
    for (const st of normal.stops) {
      expect(p.some((q, i) => i > 0 && q.depth === st.depth && p[i - 1].depth === st.depth && Math.abs(q.runtime - st.leaveRuntime) < 1e-9)).toBe(true)
    }
  })
})

describe('samples of a plan', () => {
  const air: Settings = { ...rosalie, depth: 30, gfLow: 100, gfHigh: 100, reserve: 0 }
  const twins = [cyl('s12', 21, 232), cyl('s12', 21, 232)]

  it('end on the values of the plan, and pass the turn pressures at the end of the bottom time', () => {
    for (const r of planAt(rack, rosalie, 20)) {
      const last = r.samples[r.samples.length - 1]
      expect(last.runtime).toBeCloseTo(r.runtime, 9)
      expect(last.depth).toBe(0)
      expect(last.surfGF).toBeCloseTo(r.surfaceGF, 9)
      expect(last.gf99).toBeCloseTo(last.surfGF, 9)
      r.endPressures.forEach((p, i) => { if (!r.lost.includes(i)) expect(last.pressures[i]).toBeCloseTo(p, 9) })
      const turn = r.samples.find((x) => Math.abs(x.runtime - 20) < 1e-9)!
      turn.pressures.forEach((p, i) => { if (!r.lost.includes(i)) expect(p).toBeCloseTo(r.turnPressures[i], 9) })
      for (let i = 1; i < r.samples.length; i++) {
        expect(r.samples[i].runtime - r.samples[i - 1].runtime).toBeLessThanOrEqual(0.5 + 1e-9)
      }
    }
  })

  // Reference: the 16 min no-stop limit at 30 m on air, GF 100/100 (test "ZHL-16C" above). SurfGF 100 % is the
  // no-stop limit by definition, so SurfGF at the end of the bottom time is below 100 at 16 min and above at 17.
  it('show SurfGF below 100 % at the no-stop limit and above 100 % one minute later', () => {
    const surfGFAtTurn = (bt: number): number =>
      planAt(twins, air, bt)[0].samples.find((x) => Math.abs(x.runtime - bt) < 1e-9)!.surfGF
    expect(surfGFAtTurn(16)).toBeLessThan(100)
    expect(surfGFAtTurn(16)).toBeGreaterThan(95)
    expect(surfGFAtTurn(17)).toBeGreaterThan(100)
  })

  it('do not change the plan: solve (no samples) and planAt (samples) agree', () => {
    const sol = solve(rack, rosalie)
    const plan = planAt(rack, rosalie, sol.maxBT! + 1).reduce((a, b) => (b.margin < a.margin ? b : a))
    expect(plan.margin).toBe(sol.bottleneck!.margin)
    expect(plan.tts).toBe(sol.bottleneck!.tts)
  })
})
