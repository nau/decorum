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
 * Add `control` as the last argument for the control dives (GF Low = GF High).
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

/** One line of input for the Subsurface driver (scripts/oracle/subsurface/oracle.cpp). Rates in mm/s. */
export function subsurfaceLine(c: GridCase): string {
  const rate = (ASCENT_RATE * 1000) / 60
  const descent = Math.round((c.depth * 1000) / ((DESCENT_RATE * 1000) / 60))
  const mixes = c.deco === 21 ? '210:0' : `210:0 ${c.deco * 10}:0`
  return `${c.id} ${c.depth * 1000} ${descent} ${c.bt * 60} ${rate} ${rate} ${rate} ${rate} ${c.lastStop === 6 ? 1 : 0} 0 ${c.gfLow} ${c.gfHigh} ${mixes}`
}

/**
 * Decorum inputs for one dive. Only air is bottom gas: the bottom ppO2 limit is just above the ppO2 of air at the
 * depth. A very small RMV, so that no cylinder runs empty and changes the plan.
 */
export function decorumInputs(c: GridCase): { cylinders: Cylinder[]; settings: Settings } {
  const cyl = (o2: number): Cylinder => ({ typeId: 's15', o2, pressure: 232, active: true })
  const cylinders = c.deco === 21 ? [cyl(21)] : [cyl(21), cyl(c.deco)]
  const settings: Settings = {
    depth: c.depth, gfLow: c.gfLow, gfHigh: c.gfHigh, lastStop: c.lastStop,
    rmvBottom: 1, rmvDeco: 1, rmvStress: 1, stressMinutes: 0, reserve: 0,
    descentRate: DESCENT_RATE, ascentRate: ASCENT_RATE, stopAscentRate: ASCENT_RATE,
    ppO2Bottom: 0.21 * depthToPressure(c.depth) + 0.005, ppO2Deco: 1.6, switchStop: 0, doubleFailure: false,
  }
  return { cylinders, settings }
}

/** One line in the output format of the Subsurface driver: id runtime_s error switch_mm stops. */
export function decorumLine(c: GridCase): string {
  const { cylinders, settings } = decorumInputs(c)
  const sw = c.deco === 21 ? '-' : String(switchDepth(c.deco / 100, settings.ppO2Deco) * 1000)
  try {
    const r = planNormal(cylinders, settings, c.bt)
    if (!r) return `${c.id} 0 1 ${sw} -`
    const stops = r.stops.filter((s) => !s.switchOnly).map((s) => `${s.depth * 1000}:${s.minutes * 60}`).join(',')
    return `${c.id} ${Math.round(r.runtime * 60)} 0 ${sw} ${stops || '-'}`
  } catch {
    return `${c.id} 0 2 ${sw} -`
  }
}

if (process.argv[1]?.includes('grid')) {
  const mode = process.argv[2]
  const cases = process.argv[3] === 'control' ? controlCases() : gridCases()
  const lines = mode === 'cases' ? cases.map(subsurfaceLine) : mode === 'decorum' ? cases.map(decorumLine) : []
  if (!lines.length) throw new Error('usage: grid.cjs cases|decorum [control]')
  process.stdout.write(lines.join('\n') + '\n')
}
