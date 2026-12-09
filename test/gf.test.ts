/**
 * The gradient factor rule (DECISIONS.md, ADR 2): GF Low applies at the deepest ceiling of the dive, and the
 * tolerated tissue pressure of each compartment is a straight line from there to GF High at the surface.
 * This is the rule of Subsurface (core/deco.cpp, tissue_tolerance_calc, commit 28ad7132).
 */
import { describe, expect, it } from 'vitest'
import { GF_LOW_MIN_PRESSURE, SURFACE_PRESSURE, ZHL16C, gfLowPressure, loadSegment, surfaceTissues, toleratedPressure, withinGF } from '../src/buhlmann'
import { planNormal, type Cylinder, type Settings } from '../src/planner'

const cyl = (o2: number): Cylinder => ({ typeId: 's15', o2, pressure: 232, active: true })

/** The settings of the check against Subsurface and the Perdix: descent 18, ascent 10 m/min, no switch stop. */
const settings = (depth: number, gfLow: number, gfHigh: number, lastStop: 3 | 6): Settings => ({
  depth, gfLow, gfHigh, lastStop, rmvBottom: 1, rmvDeco: 1, rmvStress: 1, stressMinutes: 0, reserve: 0,
  descentRate: 18, ascentRate: 10, stopAscentRate: 10, ppO2Bottom: 1.5, ppO2Deco: 1.6, switchStop: 0, doubleFailure: false,
})

/** The formula of Subsurface, copied term by term from core/deco.cpp lines 250–257 (nitrogen only). */
function subsurfaceTolerated(t: Float64Array, gfLow: number, gfHigh: number, anchor: number): number {
  const surface = SURFACE_PRESSURE
  let ret = 0
  for (let ci = 0; ci < 16; ci++) {
    const { a, b } = ZHL16C[ci]
    let tolerated = ret
    if ((surface / b + a - surface) * gfHigh + surface < (anchor / b + a - anchor) * gfLow + anchor) {
      tolerated =
        (-a * b * (gfHigh * anchor - gfLow * surface) - (1.0 - b) * (gfHigh - gfLow) * anchor * surface + b * (anchor - surface) * t[ci]) /
        (-a * b * (gfHigh - gfLow) + (1.0 - b) * (gfLow * anchor - gfHigh * surface) + b * (anchor - surface))
    }
    if (tolerated >= ret) ret = tolerated
  }
  return ret
}

describe('GF rule of Subsurface', () => {
  it('tolerates a pressure exactly where the formula in core/deco.cpp does', () => {
    let checked = 0
    for (const depth of [20, 30, 45, 60, 70]) {
      for (const minutes of [5, 20, 60]) {
        const t = loadSegment(surfaceTissues(), depth, depth, minutes, 0.79)
        for (const [lo, hi] of [[0.35, 0.7], [0.4, 0.85], [0.6, 0.95], [0.7, 0.7], [0.3, 0.7]]) {
          const anchor = gfLowPressure(t, lo)
          const ceiling = subsurfaceTolerated(t, lo, hi, anchor)
          expect(withinGF(t, ceiling + 1e-9, lo, hi, anchor)).toBe(true)
          expect(withinGF(t, ceiling - 1e-9, lo, hi, anchor)).toBe(false)
          checked++
        }
      }
    }
    expect(checked).toBe(75)
  })

  it('puts GF Low at the GF Low ceiling, and not shallower than 1 bar below the surface', () => {
    // Subsurface: gf_low_position_min = 1.0 bar (core/deco.cpp).
    expect(GF_LOW_MIN_PRESSURE).toBe(1.0)
    expect(gfLowPressure(surfaceTissues(), 0.4)).toBeCloseTo(SURFACE_PRESSURE + 1.0, 12)
    const deep = loadSegment(surfaceTissues(), 60, 60, 20, 0.79)
    expect(gfLowPressure(deep, 0.4)).toBeCloseTo(toleratedPressure(deep, 0.4), 12)
    expect(gfLowPressure(deep, 0.4)).toBeGreaterThan(SURFACE_PRESSURE + 1.0)
  })

  it('tolerates GF Low at the anchor and GF High at the surface', () => {
    const t = loadSegment(surfaceTissues(), 45, 45, 25, 0.79)
    const anchor = gfLowPressure(t, 0.4)
    // At the moment the anchor is set, the ceiling is the anchor itself.
    expect(withinGF(t, anchor + 1e-9, 0.4, 0.85, anchor)).toBe(true)
    expect(withinGF(t, anchor - 1e-9, 0.4, 0.85, anchor)).toBe(false)
    // A tissue at the GF High limit of the surface has its ceiling at the surface.
    const { a, b } = ZHL16C[4]
    const atLimit = new Float64Array(16).fill(0.5)
    atLimit[4] = SURFACE_PRESSURE + 0.85 * (a + SURFACE_PRESSURE / b - SURFACE_PRESSURE)
    expect(withinGF(atLimit, SURFACE_PRESSURE + 1e-9, 0.4, 0.85, anchor)).toBe(true)
    expect(withinGF(atLimit, SURFACE_PRESSURE - 1e-9, 0.4, 0.85, anchor)).toBe(false)
  })

  it('agrees with Subsurface 6.0.5504 within 1 min on the eight dives of the manual check', () => {
    // Reference: Subsurface 6.0.5504 run by scripts/oracle (DECISIONS.md, ADR 2, the table of the Perdix check).
    const dives: [number, number, number, number, 3 | 6, number[], number][] = [
      [30, 40, 40, 85, 3, [21], 4518], [40, 25, 40, 85, 3, [21], 3558], [40, 25, 40, 85, 3, [21, 50], 2718],
      [45, 25, 40, 85, 6, [21, 100], 3276], [45, 30, 30, 70, 3, [21, 50], 4578], [50, 20, 40, 85, 6, [21, 50, 100], 2376],
      [60, 20, 30, 70, 6, [21, 50, 100], 3516], [30, 60, 50, 80, 6, [32, 100], 4776],
    ]
    for (const [depth, bt, lo, hi, last, mixes, seconds] of dives) {
      const r = planNormal(mixes.map(cyl), settings(depth, lo, hi, last), bt)!
      expect(Math.abs(r.runtime - seconds / 60), `${depth} m / ${bt} min`).toBeLessThanOrEqual(1.0)
    }
  })

  it('has no stop where Subsurface has none: 30 m / 10 min air, GF 35/70', () => {
    // Reference: Subsurface 6.0.5504, grid dive d30-b10-g35.70-o21-l3: runtime 802 s, no stop.
    const s = { ...settings(30, 35, 70, 3), ascentRate: 9, stopAscentRate: 9 }
    expect(planNormal([cyl(21)], s, 10)!.stops).toEqual([])
  })

  describe('with GF Low far below GF High', () => {
    // The line of a fast compartment then falls with depth. Subsurface sets no limit for such a compartment.
    // Decorum keeps the line between the surface and the anchor, and GF Low below the anchor.
    const app = (depth: number, lo: number, hi: number, last: 3 | 6): Settings => ({ ...settings(depth, lo, hi, last), descentRate: 20, ascentRate: 9, stopAscentRate: 3 })

    it('keeps SurfGF at or below GF High', () => {
      for (const [lo, hi] of [[10, 100], [30, 95], [10, 70]]) {
        for (const [depth, bt] of [[20, 30], [40, 25], [60, 20]]) {
          const r = planNormal([cyl(21)], settings(depth, lo, hi, 3), bt)!
          expect(r.surfaceGF, `GF ${lo}/${hi}, ${depth} m`).toBeLessThanOrEqual(hi + 0.01)
        }
      }
    })

    it('gives a plan where GF Low = GF High gives one, and no jump of the runtime between steps of GF Low', () => {
      let checked = 0
      for (const last of [3, 6] as const) {
        for (const [depth, bt] of [[10, 20], [15, 40], [20, 20], [30, 20], [40, 20]]) {
          for (const hi of [70, 85, 100]) {
            let previous = planNormal([cyl(21)], app(depth, 35, hi, last), bt)!.runtime
            for (let lo = 30; lo >= 10; lo -= 5) {
              const runtime = planNormal([cyl(21)], app(depth, lo, hi, last), bt)!.runtime
              const id = `${depth} m / ${bt} min, GF ${lo}/${hi}, last stop ${last}`
              // One step of GF Low moves these short plans by a few minutes, not by tens of minutes.
              expect(runtime - previous, id).toBeLessThan(10)
              expect(runtime - previous, id).toBeGreaterThan(-1)
              previous = runtime
              checked++
            }
          }
        }
      }
      expect(checked).toBe(150)
    })
  })
})
