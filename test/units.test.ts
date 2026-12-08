import { describe, expect, it } from 'vitest'
import { defaultUnits, stopDepth, toDisplay, toMetric, unitLabel } from '../src/units'

describe('unit conversion', () => {
  // Reference: Subsurface core/units.h (mm_to_feet, to_PSI, ml_to_cuft) and the definitions of the units.
  it('converts metric to imperial with the standard factors', () => {
    expect(toDisplay('imperial', 'depth', 30.48)).toBeCloseTo(100, 9)
    expect(toDisplay('imperial', 'pressure', 200)).toBeCloseTo(2900.75, 2)
    expect(toDisplay('imperial', 'pressure', 206.84)).toBeCloseTo(3000, 0)
    expect(toDisplay('imperial', 'volume', 28.3168466)).toBeCloseTo(1, 9)
    expect(toDisplay('imperial', 'rate', 9)).toBeCloseTo(29.53, 2)
  })

  // Reference: Shearwater Perdix 2 manual, 0.61 cuft/min is a typical RMV; 15 L/min = 0.53 cu ft/min.
  // A planner that only swaps the label shows "15 cu ft/min" here (Submersion issue 1823).
  it('converts RMV, not only its label', () => {
    expect(toDisplay('imperial', 'rmv', 15)).toBeCloseTo(0.53, 2)
    expect(unitLabel('imperial', 'rmv')).toBe('cu ft/min')
  })

  it('leaves metric values unchanged and inverts the conversion', () => {
    expect(toDisplay('metric', 'depth', 40)).toBe(40)
    for (const q of ['depth', 'pressure', 'volume', 'rmv', 'rate'] as const) {
      expect(toMetric('imperial', q, toDisplay('imperial', q, 37.5))).toBeCloseTo(37.5, 9)
    }
  })

  // Reference: Shearwater manuals pair the stops as "10ft/3m" and "20ft/6m".
  it('names the 3 m stop grid as the 10 ft grid', () => {
    expect([3, 6, 9, 21, 45, 60, 90].map((m) => stopDepth('imperial', m))).toEqual([10, 20, 30, 70, 150, 200, 300])
    expect(stopDepth('metric', 6)).toBe(6)
  })
})

describe('default units on a first visit', () => {
  it('gives imperial for a language with the US region', () => {
    expect(defaultUnits('en-US')).toBe('imperial')
    expect(defaultUnits('es-US')).toBe('imperial')
  })

  it('gives metric for every other language, and for a language with no region', () => {
    expect(defaultUnits('en')).toBe('metric')
    expect(defaultUnits('en-GB')).toBe('metric')
    expect(defaultUnits('en-CA')).toBe('metric')
    expect(defaultUnits('uk-UA')).toBe('metric')
    expect(defaultUnits(undefined)).toBe('metric')
    expect(defaultUnits('not a locale')).toBe('metric')
  })
})
