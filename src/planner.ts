/**
 * Gas-constrained decompression envelope solver.
 *
 * Question it answers: "What is the longest bottom time at depth D such that, in the normal plan
 * and in every selected failure scenario, every cylinder I still have ends the dive with at least
 * the reserve pressure?" – plus turn pressures, TTS and the full schedule for any bottom time.
 *
 * Model assumptions (shown in the UI as well):
 *  - ZHL-16C + GF, nitrogen only, open circuit.
 *  - Ideal gas: litres = water volume × bar (no compressibility correction, slightly optimistic above ~230 bar).
 *  - Bottom time includes the descent. Descent and bottom are breathed from all bottom-capable cylinders,
 *    balanced by pressure drop (sidemount alternation).
 *  - On the ascent the richest available mix is breathed from its switch depth: the MOD at the deco ppO2
 *    limit, rounded down to the 3 m grid with a 0.3 m tolerance (O2 at 6 m), then an optional switch stop.
 *  - GF rule of Subsurface: GF Low applies at the GF Low ceiling at the start of the ascent (at least 1 bar
 *    below the surface). For each compartment the limit is a straight line from there to GF High at the
 *    surface. Stops are on the 3 m grid in whole minutes. See DECISIONS.md, ADR 2.
 *  - Lost deco gas: the cylinder is unavailable for the whole ascent (planning assumption).
 *  - Lost bottom-gas cylinder: lost at the worst moment – at the end of the bottom phase – followed by a
 *    problem-solving period at depth on the stress RMV; its contents are gone.
 */

import {
  currentGF,
  depthToPressure,
  gfLowPressure,
  loadSegment,
  pressureToDepth,
  switchDepth,
  SURFACE_PRESSURE,
  surfaceTissues,
  withinGF,
  type Tissues,
} from './buhlmann'

// ───────────────────────────── Public input types ─────────────────────────────

export interface CylinderType {
  readonly id: string
  /** Short name drawn on the cylinder. */
  readonly label: string
  /** Water volume, litres. */
  readonly volume: number
  /** Working (default fill) pressure, bar. */
  readonly workingPressure: number
}

/** Cylinder catalogue, ordered by size so a horizontal swipe walks smaller ↔ bigger. */
export const CYLINDER_TYPES: readonly CylinderType[] = [
  { id: 's3', label: '3 L', volume: 3, workingPressure: 232 },
  { id: 'al40', label: 'AL40', volume: 5.7, workingPressure: 207 },
  { id: 's7', label: '7 L', volume: 7, workingPressure: 232 },
  { id: 'al63', label: 'AL63', volume: 9, workingPressure: 207 },
  { id: 's10', label: '10 L', volume: 10, workingPressure: 232 },
  { id: 'al80', label: 'AL80', volume: 11.1, workingPressure: 207 },
  { id: 'x11', label: '11 L', volume: 11, workingPressure: 200 },
  { id: 's12', label: '12 L', volume: 12, workingPressure: 232 },
  { id: 's15', label: '15 L', volume: 15, workingPressure: 232 },
]

export const cylinderType = (id: string): CylinderType => CYLINDER_TYPES.find((t) => t.id === id) ?? CYLINDER_TYPES[0]

export interface Cylinder {
  typeId: string
  /** Oxygen percentage, 21…100. */
  o2: number
  /** Fill pressure, bar. */
  pressure: number
  active: boolean
}

export interface Settings {
  depth: number
  gfLow: number
  gfHigh: number
  lastStop: 3 | 6
  /** Surface RMV on the bottom, L/min. */
  rmvBottom: number
  /** Surface RMV during ascent and deco, L/min. */
  rmvDeco: number
  /** Surface RMV while solving a gas-loss problem at depth, L/min. */
  rmvStress: number
  /** Minutes spent at depth sorting out a lost cylinder before starting up. */
  stressMinutes: number
  /** Minimum pressure every remaining cylinder must have on surfacing, bar. */
  reserve: number
  descentRate: number
  /** Ascent rate from the bottom to the first stop, m/min. */
  ascentRate: number
  /** Ascent rate between stops and from the last stop to the surface, m/min. */
  stopAscentRate: number
  ppO2Bottom: number
  ppO2Deco: number
  /** Extra minutes held at a gas-switch depth. */
  switchStop: number
  /** Also require surviving lost deco gas AND a lost bottom-gas cylinder at the same time. */
  doubleFailure: boolean
}

// ───────────────────────────── Public output types ─────────────────────────────

export type ScenarioKind = 'normal' | 'lostDeco' | 'lostBack' | 'double'

export interface Stop {
  depth: number
  minutes: number
  /** Runtime when leaving this stop. */
  leaveRuntime: number
  o2: number
  /** True if this stop exists only because of a gas switch. */
  switchOnly: boolean
}

/** One vertex of the dive profile. */
export interface ProfilePoint {
  runtime: number
  depth: number
  /** O2 % of the gas breathed on the segment that ends at this point (0 for the start point). */
  o2: number
}

/**
 * State of the dive at one moment: every half minute or less, and at every vertex of the profile.
 * For graphs and readouts only: the plan itself does not read the samples.
 */
export interface Sample {
  runtime: number
  depth: number
  /** O2 % of the gas breathed up to this moment (0 for the start sample). */
  o2: number
  /** Gradient factor at the current depth, % (Shearwater "GF99"). 0 while no compartment is supersaturated. */
  gf99: number
  /** Gradient factor if the diver were at the surface now, % (Shearwater "SurfGF"). */
  surfGF: number
  /** Pressure of every cylinder, bar. A lost cylinder keeps the value it had when it was lost. */
  pressures: number[]
}

export interface ScenarioResult {
  kind: ScenarioKind
  label: string
  /** Indices of cylinders that are lost in this scenario. */
  lost: number[]
  stops: Stop[]
  /** Time to surface from the moment the ascent (or problem solving) begins. */
  tts: number
  runtime: number
  /** Pressure of every cylinder at the end of the bottom phase (before any loss). */
  turnPressures: number[]
  /** Pressure of every cylinder on surfacing (lost cylinders keep their turn value for reference). */
  endPressures: number[]
  /** Smallest (end pressure − reserve) over cylinders that are still available; negative = fails. */
  margin: number
  /** Index of the cylinder that sets the margin. */
  limitingCylinder: number
  ok: boolean
  cns: number
  otu: number
  firstStop: number
  /** Depth at which GF Low applies, m: the GF Low ceiling at the start of the ascent, at least 1 bar below the surface. */
  gfLowDepth: number
  /** SurfGF on arrival at the surface, %. */
  surfaceGF: number
  /** Depth over runtime, from the surface back to the surface. Consecutive points are joined by straight lines. */
  profile: ProfilePoint[]
  /** Empty in the scenarios that `solve` runs: only `planAt` records samples. */
  samples: Sample[]
}

export interface EnvelopePoint {
  bt: number
  /** Worst margin per scenario family, bar (absent when the family does not apply). */
  margins: Partial<Record<ScenarioKind, number>>
}

export interface Solution {
  /** Configuration problems that prevent planning (no bottom gas, …). */
  errors: string[]
  /** Non-blocking remarks (no redundancy, gas never used, …). */
  warnings: string[]
  /** Largest bottom time that satisfies every scenario, or null if even the shortest dive fails. */
  maxBT: number | null
  minBT: number
  /** Scenario that fails first right after maxBT – what limits the dive. */
  bottleneck: ScenarioResult | null
  envelope: EnvelopePoint[]
  /** Cylinder roles: true = breathed on the bottom. */
  bottomCapable: boolean[]
}

// ───────────────────────────── Simulation core ─────────────────────────────

const EPS = 1e-9
/** Hard cap on a single stop – protects the UI from runaway profiles. */
const MAX_STOP_MINUTES = 600
/** Longest time between two samples of a segment, minutes. */
const SAMPLE_STEP = 0.5
/** Longest bottom time the solver explores. */
export const MAX_BT = 180

interface Tank {
  readonly volume: number
  readonly fO2: number
  pressure: number
  lost: boolean
  readonly present: boolean
}

/** Mutable dive state for one scenario run. */
class Dive {
  tissues: Tissues = surfaceTissues()
  depth = 0
  runtime = 0
  cns = 0
  otu = 0
  profile: ProfilePoint[] = [{ runtime: 0, depth: 0, o2: 0 }]

  samples: Sample[] = []

  constructor(readonly tanks: Tank[], readonly record = false) {
    if (record) this.samples.push(this.sample(0, 0, 0, this.tissues, tanks.map((t) => t.pressure)))
  }

  private sample(runtime: number, depth: number, fO2: number, tissues: Tissues, pressures: number[]): Sample {
    return {
      runtime,
      depth,
      o2: Math.round(fO2 * 100),
      gf99: currentGF(tissues, depthToPressure(depth)),
      surfGF: currentGF(tissues, SURFACE_PRESSURE),
      pressures,
    }
  }

  /**
   * Samples inside the segment that `breathe` is about to apply. Each one is computed from the start of the
   * segment (the Schreiner equation is exact for a part of a linear segment), so the dive state is not touched
   * and the plan is the same with and without samples.
   */
  private recordSegment(toDepth: number, minutes: number, fO2: number, from: number[], rmv: number): void {
    const n = Math.ceil(minutes / SAMPLE_STEP - EPS)
    const groupVolume = from.reduce((sum, i) => sum + this.tanks[i].volume, 0)
    for (let k = 1; k <= n; k++) {
      const t = (minutes * k) / n
      const depth = this.depth + ((toDepth - this.depth) * k) / n
      const tissues = loadSegment(this.tissues, this.depth, depth, t, 1 - fO2)
      const avgPressure = (depthToPressure(this.depth) + depthToPressure(depth)) / 2
      const dropBar = groupVolume > 0 ? (rmv * (avgPressure / SURFACE_PRESSURE) * t) / groupVolume : 0
      const pressures = this.tanks.map((tank, i) => tank.pressure - (from.includes(i) ? dropBar : 0))
      this.samples.push(this.sample(this.runtime + t, depth, fO2, tissues, pressures))
    }
  }

  /** Indices of present, not-lost cylinders filled with mix fO2. */
  group(fO2: number): number[] {
    return this.tanks.flatMap((t, i) => (t.present && !t.lost && Math.abs(t.fO2 - fO2) < EPS ? [i] : []))
  }

  /**
   * Move linearly to `toDepth` over `minutes`, breathing `fO2` from cylinders `from` at surface RMV `rmv`.
   * Gas is drawn so that every cylinder in the group drops by the same number of bar (balanced sidemount).
   */
  breathe(toDepth: number, minutes: number, fO2: number, from: number[], rmv: number): void {
    if (minutes > 0 && from.length === 0) throw new Error(`No available cylinder holds the mix O₂ ${Math.round(fO2 * 100)}%`)
    if (minutes <= 0) {
      this.depth = toDepth
      return
    }
    if (this.record) this.recordSegment(toDepth, minutes, fO2, from, rmv)
    const avgPressure = (depthToPressure(this.depth) + depthToPressure(toDepth)) / 2
    this.tissues = loadSegment(this.tissues, this.depth, toDepth, minutes, 1 - fO2)

    const litres = rmv * (avgPressure / SURFACE_PRESSURE) * minutes
    const groupVolume = from.reduce((sum, i) => sum + this.tanks[i].volume, 0)
    if (groupVolume > 0) {
      const dropBar = litres / groupVolume
      for (const i of from) this.tanks[i].pressure -= dropBar
    }

    this.accumulateOxygenToxicity(fO2 * avgPressure, minutes)
    this.depth = toDepth
    this.runtime += minutes
    this.profile.push({ runtime: this.runtime, depth: toDepth, o2: Math.round(fO2 * 100) })
  }

  private accumulateOxygenToxicity(ppO2: number, minutes: number): void {
    if (ppO2 > 0.5) this.otu += minutes * Math.pow((ppO2 - 0.5) / 0.5, 0.83)
    const limit = cnsLimit(ppO2)
    if (limit !== null) this.cns += (minutes / limit) * 100
  }
}

/** NOAA single-exposure CNS limits, minutes, interpolated linearly. Null below 0.5 bar. */
const NOAA: readonly [number, number][] = [
  [0.5, 720], [0.6, 720], [0.7, 570], [0.8, 450], [0.9, 360], [1.0, 300],
  [1.1, 240], [1.2, 210], [1.3, 180], [1.4, 150], [1.5, 120], [1.6, 45], [1.7, 15], [2.0, 5],
]

function cnsLimit(ppO2: number): number | null {
  if (ppO2 <= 0.5) return null
  for (let i = 1; i < NOAA.length; i++) {
    const [p1, t1] = NOAA[i]
    if (ppO2 <= p1) {
      const [p0, t0] = NOAA[i - 1]
      return t0 + ((ppO2 - p0) / (p1 - p0)) * (t1 - t0)
    }
  }
  return NOAA[NOAA.length - 1][1]
}

/** Cylinder may be breathed at the planned maximum depth. */
const isBottomCapable = (c: Cylinder, s: Settings): boolean =>
  c.active && (c.o2 / 100) * depthToPressure(s.depth) <= s.ppO2Bottom + EPS

/** Richest available mix allowed at `depth` by its grid switch depth (see `switchDepth`); falls back to the bottom mix. */
function bestMix(dive: Dive, depth: number, s: Settings, bottomMix: number): number {
  let best = bottomMix
  for (const t of dive.tanks) {
    if (!t.present || t.lost || t.pressure <= 0) continue
    if (depth <= switchDepth(t.fO2, s.ppO2Deco) + EPS && t.fO2 > best) best = t.fO2
  }
  return best
}

const leanestMix = (tanks: Tank[], idx: number[]): number => Math.min(...idx.map((i) => tanks[i].fO2))

/** Next deeper-to-shallower target on the 3 m grid; below the last stop we go straight to the surface. */
function nextDepth(depth: number, lastStop: number): number {
  const next = Math.ceil(depth / 3 - 1 - EPS) * 3
  return next < lastStop ? 0 : next
}

interface AscentOutcome {
  stops: Stop[]
  firstStop: number
  gfLowDepth: number
}

/** Ascend from the current depth to the surface following Bühlmann + GF (the rule of Subsurface, see buhlmann.ts). */
function ascend(dive: Dive, s: Settings, bottomMix: number): AscentOutcome {
  const gfLow = s.gfLow / 100
  const gfHigh = s.gfHigh / 100
  let firstStop: number | null = null
  const stops: Stop[] = []
  let mix = bestMix(dive, dive.depth, s, bottomMix)

  // GF Low applies at the GF Low ceiling at the start of the ascent. It stays there for the whole ascent.
  const anchor = gfLowPressure(dive.tissues, gfLow)

  const addStopMinute = (switchOnly: boolean): void => {
    const last = stops[stops.length - 1]
    if (last && last.depth === dive.depth) {
      last.minutes += 1
      last.switchOnly &&= switchOnly
    } else {
      stops.push({ depth: dive.depth, minutes: 1, leaveRuntime: 0, o2: Math.round(mix * 100), switchOnly })
    }
    dive.breathe(dive.depth, 1, mix, dive.group(mix), s.rmvDeco)
    stops[stops.length - 1].leaveRuntime = dive.runtime
  }

  while (dive.depth > EPS) {
    const target = nextDepth(dive.depth, s.lastStop)
    const fast = firstStop === null && target >= s.lastStop
    const minutes = (dive.depth - target) / (fast ? s.ascentRate : s.stopAscentRate)

    const trial = loadSegment(dive.tissues, dive.depth, target, minutes, 1 - mix)
    // As in Subsurface, a deeper GF Low ceiling on the way up moves the anchor for this check only.
    if (withinGF(trial, depthToPressure(target), gfLow, gfHigh, gfLowPressure(trial, gfLow, anchor), EPS)) {
      dive.breathe(target, minutes, mix, dive.group(mix), s.rmvDeco)
      if (target > 0) {
        const better = bestMix(dive, target, s, bottomMix)
        if (better > mix + EPS) {
          mix = better
          for (let m = 0; m < s.switchStop; m++) addStopMinute(true)
        }
      }
      continue
    }

    if (firstStop === null) firstStop = dive.depth
    const current = stops[stops.length - 1]
    if (current && current.depth === dive.depth && current.minutes >= MAX_STOP_MINUTES) {
      throw new Error('Deco stop longer than 10 hours: profile is outside the model')
    }
    addStopMinute(false)
  }

  return { stops, firstStop: firstStop ?? 0, gfLowDepth: pressureToDepth(anchor) }
}

// ───────────────────────────── Scenarios ─────────────────────────────

interface ScenarioSpec {
  kind: ScenarioKind
  label: string
  lostDeco: number[]
  lostBack: number | null
}

export const mixName = (o2: number): string => (o2 <= 21 ? 'air' : o2 >= 100 ? 'O₂' : `EAN${o2}`)

function scenarioSpecs(cyls: Cylinder[], bottom: boolean[], s: Settings): ScenarioSpec[] {
  const backs = cyls.flatMap((c, i) => (bottom[i] ? [i] : []))
  const decos = cyls.flatMap((c, i) => (c.active && !bottom[i] ? [i] : []))
  const name = (i: number): string => `#${i + 1} ${mixName(cyls[i].o2)}`

  const specs: ScenarioSpec[] = [{ kind: 'normal', label: 'Normal plan', lostDeco: [], lostBack: null }]
  for (const d of decos) specs.push({ kind: 'lostDeco', label: `Lost ${name(d)}`, lostDeco: [d], lostBack: null })
  // Losing the only bottom-gas cylinder is not survivable on open circuit – no scenario, a warning instead.
  if (backs.length >= 2) {
    for (const b of backs) specs.push({ kind: 'lostBack', label: `Lost ${name(b)} at bottom`, lostDeco: [], lostBack: b })
    if (s.doubleFailure) {
      for (const d of decos) for (const b of backs) {
        specs.push({ kind: 'double', label: `Lost ${name(d)} + ${name(b)}`, lostDeco: [d], lostBack: b })
      }
    }
  }
  return specs
}

function runScenario(cyls: Cylinder[], bottom: boolean[], s: Settings, bt: number, spec: ScenarioSpec, record = false): ScenarioResult {
  const tanks: Tank[] = cyls.map((c, i) => ({
    volume: cylinderType(c.typeId).volume,
    fO2: c.o2 / 100,
    pressure: c.pressure,
    lost: spec.lostDeco.includes(i),
    present: c.active,
  }))
  const dive = new Dive(tanks, record)
  const bottomIdx = bottom.flatMap((b, i) => (b ? [i] : []))
  const bottomMix = leanestMix(tanks, bottomIdx)
  /** Fallback mix of the ascent: after a bottom-gas loss only the remaining cylinders can supply it. */
  let ascentMix = bottomMix

  // Descent + bottom: all bottom-gas cylinders, balanced. Tissues loaded with the leanest bottom mix (conservative).
  const descentMinutes = s.depth / s.descentRate
  dive.breathe(s.depth, descentMinutes, bottomMix, bottomIdx, s.rmvBottom)
  dive.breathe(s.depth, Math.max(0, bt - descentMinutes), bottomMix, bottomIdx, s.rmvBottom)
  const turnPressures = tanks.map((t) => t.pressure)
  const ascentStart = dive.runtime

  if (spec.lostBack !== null) {
    tanks[spec.lostBack].lost = true
    const remaining = bottomIdx.filter((i) => i !== spec.lostBack)
    ascentMix = leanestMix(tanks, remaining)
    dive.breathe(s.depth, s.stressMinutes, ascentMix, remaining, s.rmvStress)
  }

  const { stops, firstStop, gfLowDepth } = ascend(dive, s, ascentMix)

  let margin = Infinity
  let limitingCylinder = -1
  tanks.forEach((t, i) => {
    if (!t.present || t.lost) return
    const m = t.pressure - s.reserve
    if (m < margin) {
      margin = m
      limitingCylinder = i
    }
  })

  return {
    kind: spec.kind,
    label: spec.label,
    lost: tanks.flatMap((t, i) => (t.lost ? [i] : [])),
    stops,
    tts: dive.runtime - ascentStart,
    runtime: dive.runtime,
    turnPressures,
    endPressures: tanks.map((t, i) => (t.lost ? turnPressures[i] : t.pressure)),
    margin,
    limitingCylinder,
    ok: margin >= 0,
    cns: dive.cns,
    otu: dive.otu,
    firstStop,
    gfLowDepth,
    surfaceGF: currentGF(dive.tissues, depthToPressure(0)),
    profile: dive.profile,
    samples: dive.samples,
  }
}

// ───────────────────────────── Checks on the gas itself ─────────────────────────────

/**
 * Density of oxygen and nitrogen, g/L at 1 atm and 0 °C. The limits below are stated on this basis: air is then
 * about 1.29 g/L at the surface (DAN, "Performance Under Pressure"). The same constants as GasPlanner (GasDensity.ts).
 * Subsurface uses 1.331 and 1.165 (about 20 °C), which gives values 7 % lower than the numbers divers quote.
 */
const O2_DENSITY = 1.428
const N2_DENSITY = 1.251
/** Anthony and Mitchell (2016): plan for 5.2 g/L or less, and never more than 6.2 g/L. */
export const DENSITY_RECOMMENDED = 5.2
export const DENSITY_MAX = 6.2

/** Density of a nitrox mix at a depth, g/L. */
export const gasDensity = (fO2: number, depth: number): number =>
  (depthToPressure(depth) / SURFACE_PRESSURE) * (fO2 * O2_DENSITY + (1 - fO2) * N2_DENSITY)

export interface DensestGas {
  /** Index of the cylinder. */
  index: number
  /** Deepest depth at which the diver breathes it: the planned depth for bottom gas, the switch depth for deco gas. */
  depth: number
  /** g/L at that depth. */
  density: number
}

/** The active cylinder with the densest gas at the deepest depth of its use, or null with no active cylinder. */
export function densestGas(cyls: Cylinder[], s: Settings): DensestGas | null {
  let worst: DensestGas | null = null
  cyls.forEach((c, index) => {
    if (!c.active) return
    const fO2 = c.o2 / 100
    const depth = isBottomCapable(c, s) ? s.depth : Math.min(s.depth, switchDepth(fO2, s.ppO2Deco))
    const density = gasDensity(fO2, depth)
    if (!worst || density > worst.density) worst = { index, depth, density }
  })
  return worst
}

/** Indexes of the active cylinders with a fill above the working pressure of their type. */
export const overfilled = (cyls: Cylinder[]): number[] =>
  cyls.flatMap((c, i) => (c.active && c.pressure > cylinderType(c.typeId).workingPressure ? [i] : []))

// ───────────────────────────── Public API ─────────────────────────────

/** Static checks that do not depend on bottom time. */
function analyse(cyls: Cylinder[], s: Settings): { errors: string[]; warnings: string[]; bottom: boolean[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const bottom = cyls.map((c) => isBottomCapable(c, s))
  const backs = bottom.filter(Boolean).length

  if (!cyls.some((c) => c.active)) errors.push('No active cylinders: tap a cylinder to switch it on.')
  else if (backs === 0) errors.push(`No active mix is breathable at the planned depth with ppO₂ ${s.ppO2Bottom}.`)
  if (s.gfLow > s.gfHigh) errors.push('GF Low is higher than GF High.')
  if (backs === 1) warnings.push('Single bottom-gas cylinder: its loss is not modelled (no redundancy).')

  cyls.forEach((c, i) => {
    if (!c.active || bottom[i]) return
    if (switchDepth(c.o2 / 100, s.ppO2Deco) < s.lastStop) {
      warnings.push(`#${i + 1} ${mixName(c.o2)} exceeds the ppO₂ limit even at the last stop.`)
    }
  })
  return { errors, warnings, bottom }
}

/** Run every scenario for one bottom time, with samples for the graphs. */
export function planAt(cyls: Cylinder[], s: Settings, bt: number): ScenarioResult[] {
  const { errors, bottom } = analyse(cyls, s)
  if (errors.length) return []
  return scenarioSpecs(cyls, bottom, s).map((spec) => runScenario(cyls, bottom, s, bt, spec, true))
}

/** The normal plan alone: for the tests and for the comparison with other planners. `record` adds the samples. */
export function planNormal(cyls: Cylinder[], s: Settings, bt: number, record = false): ScenarioResult | null {
  const { errors, bottom } = analyse(cyls, s)
  if (errors.length) return null
  return runScenario(cyls, bottom, s, bt, scenarioSpecs(cyls, bottom, s)[0], record)
}

/** Shortest meaningful bottom time: the descent itself, rounded up to a whole minute. */
export const minBottomTime = (s: Settings): number => Math.max(1, Math.ceil(s.depth / s.descentRate))

/**
 * Scan bottom times minute by minute and return the gas-constrained envelope.
 * Feasibility is taken as the longest prefix of passing bottom times (the first failure ends the envelope),
 * which is what a diver needs: every shorter dive is also covered.
 */
export function solve(cyls: Cylinder[], s: Settings): Solution {
  const { errors, warnings, bottom } = analyse(cyls, s)
  const minBT = minBottomTime(s)
  const empty: Solution = { errors, warnings, maxBT: null, minBT, bottleneck: null, envelope: [], bottomCapable: bottom }
  if (errors.length) return empty

  const specs = scenarioSpecs(cyls, bottom, s)
  const envelope: EnvelopePoint[] = []
  let maxBT: number | null = null
  let bottleneck: ScenarioResult | null = null
  let firstFail: number | null = null

  try {
    for (let bt = minBT; bt <= MAX_BT; bt++) {
      const results = specs.map((spec) => runScenario(cyls, bottom, s, bt, spec))
      const margins: Partial<Record<ScenarioKind, number>> = {}
      for (const r of results) margins[r.kind] = Math.min(margins[r.kind] ?? Infinity, r.margin)
      envelope.push({ bt, margins })

      if (firstFail === null) {
        const worst = results.reduce((a, b) => (b.margin < a.margin ? b : a))
        if (worst.ok) maxBT = bt
        else {
          firstFail = bt
          bottleneck = worst
        }
      }
      // Keep drawing a little past the limit so the chart shows how fast margins collapse.
      if (firstFail !== null && bt >= firstFail + Math.max(8, Math.round(firstFail * 0.4))) break
    }
  } catch (e) {
    warnings.push(e instanceof Error ? e.message : String(e))
  }

  return { errors, warnings, maxBT, minBT, bottleneck, envelope, bottomCapable: bottom }
}
