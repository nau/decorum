/**
 * Bühlmann ZHL-16C dissolved-gas model with Gradient Factors (nitrogen only).
 *
 * Scope: open-circuit nitrox (air … O2). Helium is intentionally not modelled –
 * the planner targets air/nitrox sidemount dives, and keeping a single inert gas
 * keeps the maths easy to audit.
 *
 * All pressures are in bar (absolute), times in minutes, depths in metres.
 */

/** Surface pressure at sea level, bar. */
export const SURFACE_PRESSURE = 1.01325

/** Alveolar water-vapour pressure (Bühlmann value), bar. */
export const WATER_VAPOUR = 0.0627

/**
 * Pressure increase per metre of sea water, bar/m.
 * 1030 kg/m³ × 9.80665 m/s² = 0.10101 bar/m – the "salt" setting most dive computers use.
 */
export const BAR_PER_METRE = 0.10101

/** Inert fraction of air used for the initial (surface-saturated) tissue state. */
const AIR_N2 = 0.7902

/** One ZHL-16C nitrogen compartment: half-time and the M-value coefficients a/b. */
interface Compartment {
  readonly halfTime: number
  readonly a: number
  readonly b: number
}

/** ZHL-16C nitrogen coefficients (compartment 1b, as used by every C-variant computer). */
export const ZHL16C: readonly Compartment[] = [
  { halfTime: 5.0, a: 1.1696, b: 0.5578 },
  { halfTime: 8.0, a: 1.0, b: 0.6514 },
  { halfTime: 12.5, a: 0.8618, b: 0.7222 },
  { halfTime: 18.5, a: 0.7562, b: 0.7825 },
  { halfTime: 27.0, a: 0.62, b: 0.8126 },
  { halfTime: 38.3, a: 0.5043, b: 0.8434 },
  { halfTime: 54.3, a: 0.441, b: 0.8693 },
  { halfTime: 77.0, a: 0.4, b: 0.891 },
  { halfTime: 109.0, a: 0.375, b: 0.9092 },
  { halfTime: 146.0, a: 0.35, b: 0.9222 },
  { halfTime: 187.0, a: 0.3295, b: 0.9319 },
  { halfTime: 239.0, a: 0.3065, b: 0.9403 },
  { halfTime: 305.0, a: 0.2835, b: 0.9477 },
  { halfTime: 390.0, a: 0.261, b: 0.9544 },
  { halfTime: 498.0, a: 0.248, b: 0.9602 },
  { halfTime: 635.0, a: 0.2327, b: 0.9653 },
]

/** Rate constants k = ln2 / half-time, precomputed once. */
const K: readonly number[] = ZHL16C.map((c) => Math.LN2 / c.halfTime)

export const depthToPressure = (depth: number): number => SURFACE_PRESSURE + depth * BAR_PER_METRE
export const pressureToDepth = (p: number): number => (p - SURFACE_PRESSURE) / BAR_PER_METRE

/**
 * Maximum operating depth of a mix for a given ppO2 limit.
 * Returns a value ≤ 0 if the mix is already over the limit at the surface (pure O2 above ~1.0 bar limit).
 */
export const mod = (fO2: number, ppO2Limit: number): number => pressureToDepth(ppO2Limit / fO2)

/**
 * Deepest stop on the 3 m grid where a mix may be switched to. The MOD is rounded down with a 0.3 m
 * tolerance, as Subsurface does (core/dive.cpp gas_mod): O2 at 1.6 has a MOD of 5.8 m in salt water
 * (1.619 bar at 6 m), and a strict ppO2 check would never let the diver breathe it at a 6 m last stop.
 * Round-to-nearest is not used: it would allow EAN90 at 9 m (ppO2 1.73).
 */
export const switchDepth = (fO2: number, ppO2Limit: number): number => Math.floor(mod(fO2, ppO2Limit) / 3 + 0.1) * 3

/** Immutable snapshot of the 16 compartment nitrogen tensions. */
export type Tissues = Float64Array

/** Tissues saturated with air at sea level – the state before a non-repetitive dive. */
export function surfaceTissues(): Tissues {
  const p = (SURFACE_PRESSURE - WATER_VAPOUR) * AIR_N2
  return new Float64Array(ZHL16C.length).fill(p)
}

/**
 * Load tissues over a linear depth change (Schreiner equation).
 * A constant-depth segment is the special case startDepth == endDepth (rate R = 0,
 * which reduces to the Haldane equation), so one function covers every segment.
 *
 * @param fN2 inert fraction of the breathing gas
 * @returns new tissue state; the input is not mutated
 */
export function loadSegment(t0: Tissues, startDepth: number, endDepth: number, minutes: number, fN2: number): Tissues {
  if (minutes <= 0) return t0
  const out = new Float64Array(t0.length)
  // Inspired inert pressure at the segment start and its rate of change (bar/min).
  const pi0 = (depthToPressure(startDepth) - WATER_VAPOUR) * fN2
  const r = ((endDepth - startDepth) * BAR_PER_METRE * fN2) / minutes
  for (let i = 0; i < t0.length; i++) {
    const k = K[i]
    out[i] = pi0 + r * (minutes - 1 / k) - (pi0 - t0[i] - r / k) * Math.exp(-k * minutes)
  }
  return out
}

/**
 * Lowest tolerated ambient pressure for the given gradient factor:
 * the GF-reduced Bühlmann M-value line solved for ambient pressure, maximised over compartments.
 * gf is a fraction (0.8 for "80").
 */
export function toleratedPressure(t: Tissues, gf: number): number {
  let worst = 0
  for (let i = 0; i < t.length; i++) {
    const { a, b } = ZHL16C[i]
    const tol = (t[i] - a * gf) / (gf / b - gf + 1)
    if (tol > worst) worst = tol
  }
  return worst
}

/**
 * GF Low never applies shallower than this pressure below the surface, bar (about 10 m).
 * Subsurface: gf_low_position_min in core/deco.cpp.
 */
export const GF_LOW_MIN_PRESSURE = 1.0

/**
 * The ambient pressure at which GF Low applies: the GF Low ceiling of the tissues, but not shallower than
 * GF_LOW_MIN_PRESSURE below the surface, and not shallower than `previous`. The planner takes it at the start
 * of the ascent (Subsurface: gf_low_pressure_this_dive).
 */
export function gfLowPressure(t: Tissues, gfLow: number, previous = SURFACE_PRESSURE + GF_LOW_MIN_PRESSURE): number {
  return Math.max(previous, toleratedPressure(t, gfLow))
}

/**
 * True if the tissues tolerate the ambient pressure `p` with the GF rule of Subsurface (core/deco.cpp,
 * tissue_tolerance_calc). For each compartment the tolerated tissue pressure is a straight line in ambient
 * pressure: from the GF High limit at the surface to the GF Low limit at `anchor` (see gfLowPressure).
 * gfLow and gfHigh are fractions. `eps` is the tolerance, bar.
 *
 * With GF Low far below GF High (for example 10/85) the line of a fast compartment falls with depth: the
 * compartment tolerates less at the anchor than at the surface. Subsurface then sets no limit for it. Decorum
 * keeps the line between the surface and the anchor, and uses GF Low below the anchor.
 */
export function withinGF(t: Tissues, p: number, gfLow: number, gfHigh: number, anchor: number, eps = 0): boolean {
  for (let i = 0; i < t.length; i++) {
    const { a, b } = ZHL16C[i]
    const atSurface = SURFACE_PRESSURE + gfHigh * (a + SURFACE_PRESSURE / b - SURFACE_PRESSURE)
    const atAnchor = anchor + gfLow * (a + anchor / b - anchor)
    const slope = (atAnchor - atSurface) / (anchor - SURFACE_PRESSURE)
    if (slope > 0) {
      // The usual case, as Subsurface: the line gives the lowest ambient pressure that the compartment tolerates.
      if (SURFACE_PRESSURE + (t[i] - atSurface) / slope > p + eps) return false
    } else {
      const limit = p >= anchor ? p + gfLow * (a + p / b - p) : atSurface + slope * (p - SURFACE_PRESSURE)
      if (t[i] > limit + eps) return false
    }
  }
  return true
}

/**
 * Current gradient factor relative to ambient pressure `pAmb` (Shearwater "GF99" when pAmb is
 * the current depth, "SurfGF" when pAmb is the surface). Returned as a percentage.
 */
export function currentGF(t: Tissues, pAmb: number): number {
  let worst = 0
  for (let i = 0; i < t.length; i++) {
    const { a, b } = ZHL16C[i]
    const mValue = a + pAmb / b
    const gf = (t[i] - pAmb) / (mValue - pAmb)
    if (gf > worst) worst = gf
  }
  return worst * 100
}
