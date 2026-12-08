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
