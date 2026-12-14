/**
 * The comparison grid for Decorum against Subsurface (see DECISIONS.md, ADR 1 and ADR 2).
 *
 *   depth 30–70 m by 5 · bottom time 10–60 min by 5 (the descent included) · GF Low 35–60 by 5 ·
 *   GF High 70–95 by 5 · deco gas O2 21–40 % by 1, then 50–100 % by 10 · last stop 3 m and 6 m
 *
 * The bottom gas is air. A deco gas of 21 % is air again: these dives have no deco gas.
 * Both planners get the same dive: salt water 1030 kg/m³, surface 1.01325 bar, descent 18 m/min, each ascent
 * 9 m/min, no stop at a gas switch, no safety stop. 18 and 9 m/min are the Subsurface defaults; Subsurface holds
 * rates as whole mm/s, so 20 and 10 m/min are not exact there.
 *
 * Usage (inside `nix develop`):
 *   npx esbuild scripts/oracle/grid.ts --bundle --platform=node --format=cjs --outfile=.oracle/grid.cjs
 *   node .oracle/grid.cjs cases   > .oracle/grid.in       # input of scripts/oracle/subsurface/run.sh
 *   node .oracle/grid.cjs decorum > .oracle/decorum.out   # the same dives in Decorum, in the same output format
 * Add `control` as the last argument for the control dives (GF Low = GF High), or `settings` for the settings dives.
 */
import { depthToPressure, switchDepth } from '../../src/buhlmann'
import { planNormal, type Cylinder, type Settings } from '../../src/planner'

export interface GridCase {
  id: string
  depth: number
  bt: number
  gfLow: number
  gfHigh: number
  /** O2 % of the deco gas; 21 means no deco gas. */
  deco: number
  lastStop: 3 | 6
  /** The fields below are for the settings dives only. O2 % of the bottom gas; air when absent. */
  bottom?: number
  /** O2 % of a second deco gas. */
  deco2?: number
  /** Descent rate, m/min; DESCENT_RATE when absent. */
  descentRate?: number
  /** Ascent rate from the first stop (Decorum) or above 6 m and half of the mean depth (Subsurface), m/min; ASCENT_RATE when absent. */
  stopRate?: number
  /** Stop at a gas switch, min; 0 when absent. */
  switchStop?: number
  /** ppO2 limit of a deco gas, bar; 1.6 when absent. */
  ppO2Deco?: number
}

const range = (from: number, to: number, step: number): number[] => {
  const out: number[] = []
  for (let v = from; v <= to; v += step) out.push(v)
  return out
}

export const DECO_MIXES = [...range(21, 40, 1), ...range(50, 100, 10)]
export const DESCENT_RATE = 18
export const ASCENT_RATE = 9

export const caseId = (c: Omit<GridCase, 'id'>): string => `d${c.depth}-b${c.bt}-g${c.gfLow}.${c.gfHigh}-o${c.deco}-l${c.lastStop}`

export function gridCases(): GridCase[] {
  const out: GridCase[] = []
  for (const depth of range(30, 70, 5))
    for (const bt of range(10, 60, 5))
      for (const gfLow of range(35, 60, 5))
        for (const gfHigh of range(70, 95, 5))
          for (const deco of DECO_MIXES)
            for (const lastStop of [3, 6] as const) {
              const c = { depth, bt, gfLow, gfHigh, deco, lastStop }
              out.push({ ...c, id: caseId(c) })
            }
  return out
}

/**
 * Control dives: GF Low = GF High, so the GF line is flat and the place of GF Low cannot matter. What is left
 * of the difference between two planners comes from other things: rounding of stops, the ascent, the constants.
 */
export function controlCases(): GridCase[] {
  const out: GridCase[] = []
  for (const depth of range(30, 70, 5))
    for (const bt of range(10, 60, 5))
      for (const gf of [70, 85])
        for (const deco of [21, 50, 80, 100])
          for (const lastStop of [3, 6] as const) {
            const c = { depth, bt, gfLow: gf, gfHigh: gf, deco, lastStop }
            out.push({ ...c, id: caseId(c) })
          }
  return out
}

/**
 * Settings dives: the settings and the gas sets that the grid holds constant. Each variant changes one thing,
 * and `app` has the rates and the switch stop that the page starts with.
 *
 *   depth 30–70 m by 10 · bottom time 15–60 min by 15 · GF Low 40 and 55 · GF High 70 and 85 · last stop 3 m and 6 m
 *   gas sets: air + EAN50 · air + EAN50 + oxygen · EAN28 + EAN50 (30 and 40 m only)
 *   variants: base · rates (descent 20 m/min, 3 m/min from the first stop) · switch (1 min at a gas switch) ·
 *             po2 (deco gas up to ppO2 1.5) · app (rates and switch together)
 *
 * The two planners do not have the same rule for the slow ascent rate and for the switch stop (DECISIONS.md),
 * so `rates`, `switch` and `app` measure a difference of rules, not an error.
 */
export const SETTINGS_VARIANTS: Record<string, Partial<GridCase>> = {
  base: {},
  rates: { descentRate: 20, stopRate: 3 },
  switch: { switchStop: 1 },
  po2: { ppO2Deco: 1.5 },
  app: { descentRate: 20, stopRate: 3, switchStop: 1 },
}
export const SETTINGS_GASES: Record<string, Partial<GridCase> & { maxDepth: number }> = {
  a50: { maxDepth: 70 },
  a50o: { deco2: 100, maxDepth: 70 },
  n28: { bottom: 28, maxDepth: 40 },
}

export function settingsCases(): GridCase[] {
  const out: GridCase[] = []
  for (const [gasName, { maxDepth, ...gas }] of Object.entries(SETTINGS_GASES))
    for (const [variantName, variant] of Object.entries(SETTINGS_VARIANTS))
      for (const depth of range(30, maxDepth, 10))
        for (const bt of range(15, 60, 15))
          for (const gfLow of [40, 55])
            for (const gfHigh of [70, 85])
              for (const lastStop of [3, 6] as const) {
                const c = { depth, bt, gfLow, gfHigh, deco: 50, lastStop }
                out.push({ ...c, ...gas, ...variant, id: `${caseId(c)}-${gasName}-${variantName}` })
              }
  return out
}

/** O2 % of each cylinder of a dive: the bottom gas first. */
export const mixes = (c: GridCase): number[] => [c.bottom ?? 21, ...(c.deco === 21 ? [] : [c.deco]), ...(c.deco2 ? [c.deco2] : [])]

/** SAC of both planners on the bottom and on the ascent, L/min. Decorum runs with 1 L/min and the result is scaled. */
export const SAC = 20

/** One line of input for the Subsurface driver (scripts/oracle/subsurface/oracle.cpp). Rates in mm/s. */
export function subsurfaceLine(c: GridCase): string {
  const rate = (ASCENT_RATE * 1000) / 60
  const stopRate = ((c.stopRate ?? ASCENT_RATE) * 1000) / 60
  const descent = Math.round((c.depth * 60) / (c.descentRate ?? DESCENT_RATE))
  const gases = mixes(c).map((o2) => `${o2 * 10}:0`).join(' ')
  return `${c.id} ${c.depth * 1000} ${descent} ${c.bt * 60} ${rate} ${rate} ${stopRate} ${stopRate} ${c.lastStop === 6 ? 1 : 0} ${(c.switchStop ?? 0) * 60} ${Math.round((c.ppO2Deco ?? 1.6) * 1000)} ${c.gfLow} ${c.gfHigh} ${gases}`
}

/**
 * Decorum inputs for one dive. Only the first mix is bottom gas: the bottom ppO2 limit is just above its ppO2 at
 * the depth. A very small RMV, so that no cylinder runs empty and changes the plan.
 */
export function decorumInputs(c: GridCase): { cylinders: Cylinder[]; settings: Settings } {
  const cyl = (o2: number): Cylinder => ({ typeId: 's15', o2, pressure: 232, active: true })
  const cylinders = mixes(c).map(cyl)
  const settings: Settings = {
    depth: c.depth, gfLow: c.gfLow, gfHigh: c.gfHigh, lastStop: c.lastStop,
    rmvBottom: 1, rmvDeco: 1, rmvStress: 1, stressMinutes: 0, reserve: 0,
    descentRate: c.descentRate ?? DESCENT_RATE, ascentRate: ASCENT_RATE, stopAscentRate: c.stopRate ?? ASCENT_RATE,
    ppO2Bottom: ((c.bottom ?? 21) / 100) * depthToPressure(c.depth) + 0.005, ppO2Deco: c.ppO2Deco ?? 1.6,
    switchStop: c.switchStop ?? 0, doubleFailure: false,
  }
  return { cylinders, settings }
}

/** Gas, CNS and OTU of a Decorum plan in the units of the Subsurface driver. */
export interface Totals {
  /** For each cylinder: [gas of the whole dive, gas of the ascent], litres at the surface with the SAC above. */
  gas: [number, number][]
  cns: number
  otu: number
}

export function totals(cylinders: Cylinder[], r: { turnPressures: number[]; endPressures: number[]; cns: number; otu: number }): Totals {
  const VOLUME = 15 // litres of water in an S15, the cylinder of decorumInputs
  const gas = cylinders.map((cyl, i): [number, number] => [
    (cyl.pressure - r.endPressures[i]) * VOLUME * SAC,
    (r.turnPressures[i] - r.endPressures[i]) * VOLUME * SAC,
  ])
  return { gas, cns: r.cns, otu: r.otu }
}

/** One line in the output format of the Subsurface driver: id runtime_s error switch_mm stops gas_ml cns otu. */
export function decorumLine(c: GridCase): string {
  const { cylinders, settings } = decorumInputs(c)
  const sw = mixes(c).slice(1).map((o2) => String(switchDepth(o2 / 100, settings.ppO2Deco) * 1000)).join(',') || '-'
  try {
    const r = planNormal(cylinders, settings, c.bt)
    if (!r) return `${c.id} 0 1 ${sw} - - 0 0`
    const stops = r.stops.filter((s) => !s.switchOnly).map((s) => `${s.depth * 1000}:${s.minutes * 60}`).join(',')
    const t = totals(cylinders, r)
    const gas = t.gas.map(([used, ascent]) => `${Math.round(used * 1000)}:${Math.round(ascent * 1000)}`).join(',')
    return `${c.id} ${Math.round(r.runtime * 60)} 0 ${sw} ${stops || '-'} ${gas} ${t.cns.toFixed(2)} ${t.otu.toFixed(2)}`
  } catch {
    return `${c.id} 0 2 ${sw} - - 0 0`
  }
}

if (process.argv[1]?.includes('grid')) {
  const mode = process.argv[2]
  const cases = process.argv[3] === 'control' ? controlCases() : process.argv[3] === 'settings' ? settingsCases() : gridCases()
  const lines = mode === 'cases' ? cases.map(subsurfaceLine) : mode === 'decorum' ? cases.map(decorumLine) : []
  if (!lines.length) throw new Error('usage: grid.cjs cases|decorum [control|settings]')
  process.stdout.write(lines.join('\n') + '\n')
}
