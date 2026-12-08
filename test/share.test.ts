import { describe, expect, it } from 'vitest'
import { decodePlan, encodePlan, type SharedPlan } from '../src/share'
import type { Settings } from '../src/planner'

const settings: Settings = {
  depth: 40, gfLow: 60, gfHigh: 80, lastStop: 6, rmvBottom: 18, rmvDeco: 16, rmvStress: 30, stressMinutes: 1,
  reserve: 40, descentRate: 20, ascentRate: 9, stopAscentRate: 3, ppO2Bottom: 1.4, ppO2Deco: 1.6, switchStop: 1,
  doubleFailure: false,
}
const plan: SharedPlan = {
  cylinders: [
    { typeId: 'al80', o2: 21, pressure: 207, active: true },
    { typeId: 'al80', o2: 21, pressure: 207, active: true },
    { typeId: 'al80', o2: 50, pressure: 200, active: true },
    { typeId: 'al40', o2: 100, pressure: 207, active: false },
  ],
  settings,
}

describe('plan link', () => {
  it('round-trips cylinders and settings through the URL hash', () => {
    const hash = encodePlan(plan)
    expect(hash).toMatch(/^#/)
    expect(decodePlan(hash, plan)).toEqual(plan)
  })

  it('keeps defaults for missing or broken fields', () => {
    const got = decodePlan('#depth=abc&gfLow=45&c2=al40.32.180.0&c9=x&lastStop=4', plan)!
    expect(got.settings.depth).toBe(40)
    expect(got.settings.gfLow).toBe(45)
    expect(got.settings.lastStop).toBe(6)
    expect(got.cylinders[1]).toEqual({ typeId: 'al40', o2: 32, pressure: 180, active: false })
    expect(got.cylinders[0]).toEqual(plan.cylinders[0])
  })

  it('keeps a fill pressure with decimals, as an imperial fill gives', () => {
    // 2900 psi = 199.95 bar. The cylinder fields are separated by dots too.
    const imperial: SharedPlan = { ...plan, cylinders: plan.cylinders.map((c) => ({ ...c, pressure: 199.95 })) }
    expect(encodePlan(imperial)).toContain('c1=al80.21.199.95.1')
    expect(decodePlan(encodePlan(imperial), plan)).toEqual(imperial)
  })

  it('returns null when the hash holds no plan', () => {
    expect(decodePlan('', plan)).toBeNull()
    expect(decodePlan('#', plan)).toBeNull()
  })
})
