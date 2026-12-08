/**
 * Display units. The model (buhlmann.ts, planner.ts), the saved state and the plan link are always metric:
 * metres, bar, litres. This file converts a metric value to the unit the diver reads, and back.
 * No DOM code here.
 *
 * Factors as in Subsurface core/units.h: 1 ft = 0.3048 m, 1 bar = 14.5037738 psi, 1 cu ft = 28.3168466 L.
 */

export type UnitSystem = 'metric' | 'imperial'

/** What a number measures. `rate` is a depth per minute, `rmv` a surface volume per minute. */
export type Quantity = 'depth' | 'pressure' | 'volume' | 'rmv' | 'rate'

const M_PER_FT = 0.3048
const PSI_PER_BAR = 14.5037738
const L_PER_CUFT = 28.3168466

const FACTOR: Record<Quantity, number> = {
  depth: 1 / M_PER_FT,
  rate: 1 / M_PER_FT,
  pressure: PSI_PER_BAR,
  volume: 1 / L_PER_CUFT,
  rmv: 1 / L_PER_CUFT,
}

const LABEL: Record<UnitSystem, Record<Quantity, string>> = {
  metric: { depth: 'm', rate: 'm/min', pressure: 'bar', volume: 'L', rmv: 'L/min' },
  imperial: { depth: 'ft', rate: 'ft/min', pressure: 'psi', volume: 'cu ft', rmv: 'cu ft/min' },
}

/** Multiply a metric value by this to get the displayed value. */
export const factor = (sys: UnitSystem, q: Quantity): number => (sys === 'imperial' ? FACTOR[q] : 1)

export const toDisplay = (sys: UnitSystem, q: Quantity, metric: number): number => metric * factor(sys, q)
export const toMetric = (sys: UnitSystem, q: Quantity, shown: number): number => shown / factor(sys, q)
export const unitLabel = (sys: UnitSystem, q: Quantity): string => LABEL[sys][q]

/**
 * A depth on the 3 m stop grid, as the diver names it. The model keeps the 3 m grid in both systems, and
 * imperial shows it as the 10 ft grid: 3 m → 10 ft, 6 m → 20 ft. Dive computers pair the two the same way.
 * The real depth of the "20 ft" stop is 6 m (19.7 ft). Measured with this planner: against a true 10 ft grid
 * the max bottom time is equal and the TTS differs by 0.1 min at most near it.
 */
export const stopDepth = (sys: UnitSystem, metres: number): number =>
  sys === 'imperial' ? Math.round(metres / M_PER_FT / 10) * 10 : metres

/**
 * Unit system for a first visit, from the browser language. Imperial needs an explicit US region ("en-US",
 * "es-US"). A bare "en" has no region and must not be maximised to "en-US".
 */
export function defaultUnits(locale: string | undefined): UnitSystem {
  if (!locale) return 'metric'
  try {
    return new Intl.Locale(locale).region === 'US' ? 'imperial' : 'metric'
  } catch {
    return 'metric'
  }
}
