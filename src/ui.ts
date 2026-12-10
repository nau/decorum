/**
 * Interactive front-end for the gas envelope solver.
 *
 * Gestures on a cylinder (pointer events, so touch, pen and mouse all work):
 *   - drag up / down     → O2 % (+/−1 % every STEP_O2_PX pixels)
 *   - drag left / right  → cylinder type (one catalogue step every STEP_TYPE_PX pixels)
 *   - tap                → toggle the cylinder on/off
 * Keyboard equivalents on a focused cylinder: ↑/↓, ←/→, Enter/Space.
 */

import { mod, switchDepth } from './buhlmann'
import {
  CYLINDER_TYPES,
  cylinderType,
  densestGas,
  DENSITY_MAX,
  DENSITY_RECOMMENDED,
  MAX_BT,
  minBottomTime,
  mixName,
  overfilled,
  planAt,
  solve,
  type Cylinder,
  type ScenarioKind,
  type ScenarioResult,
  type Settings,
  type Solution,
} from './planner'
import { decodePlan, encodePlan } from './share'
import { iosInstallHint } from './install'
import { defaultUnits, factor, stopDepth, toDisplay, toMetric, unitLabel, type Quantity, type UnitSystem } from './units'

// ───────────────────────────── State & persistence ─────────────────────────────

interface State {
  cylinders: Cylinder[]
  settings: Settings
  /** Bottom time shown in the detailed plan; null = follow the solver's maximum. */
  planBT: number | null
  /** Units on screen. A choice of this device: it is saved here, but it is not part of the plan link. */
  units: UnitSystem
}

const STORAGE_KEY = 'decorum-v1'

const DEFAULT_STATE: State = {
  cylinders: [
    { typeId: 'al80', o2: 21, pressure: 200, active: true },
    { typeId: 'al80', o2: 21, pressure: 200, active: true },
    { typeId: 'al80', o2: 32, pressure: 200, active: false },
    { typeId: 'al80', o2: 50, pressure: 200, active: false },
  ],
  settings: {
    depth: 40, gfLow: 40, gfHigh: 85, lastStop: 6,
    rmvBottom: 18, rmvDeco: 18, rmvStress: 30, stressMinutes: 1, reserve: 40,
    descentRate: 20, ascentRate: 9, stopAscentRate: 3,
    ppO2Bottom: 1.4, ppO2Deco: 1.6, switchStop: 1, doubleFailure: false,
  },
  planBT: null,
  units: 'metric',
}

/** True when this device has no saved state: the units then come from the browser language. */
let firstVisit = false

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

/**
 * Load state: a plan link in the URL hash wins, then the last state saved on this device, then defaults.
 * Unknown or missing fields fall back to defaults so older saves and links keep working.
 */
function loadState(): State {
  const saved = loadSaved()
  const linked = decodePlan(location.hash, saved)
  return linked ? { ...saved, ...linked } : saved
}

function loadSaved(): State {
  const base = clone(DEFAULT_STATE)
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      firstVisit = true
      base.units = defaultUnits(navigator.language)
      return base
    }
    const saved = JSON.parse(raw) as Partial<State>
    if (Array.isArray(saved.cylinders) && saved.cylinders.length === 4) {
      base.cylinders = saved.cylinders.map((c, i) => ({ ...base.cylinders[i], ...c }))
    }
    base.settings = { ...base.settings, ...(saved.settings ?? {}) }
    base.planBT = typeof saved.planBT === 'number' ? saved.planBT : null
    if (saved.units === 'metric' || saved.units === 'imperial') base.units = saved.units
  } catch {
    /* storage unavailable or corrupt – run with defaults */
  }
  return base
}

function saveState(): void {
  // Keep the plan in the address bar, so it can be bookmarked or shared.
  history.replaceState(null, '', encodePlan(state))
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* private mode / sandbox – persistence is a convenience only */
  }
}

let state = loadState()
let solution: Solution = solve(state.cylinders, state.settings)

// ───────────────────────────── Helpers ─────────────────────────────

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

const r0 = (x: number): number => Math.round(x)
const fmtMin = (m: number): string => `${Math.round(m)}`
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x))

// Values in the diver's units. The state and the model stay metric; see units.ts.
const unit = (q: Quantity): string => unitLabel(state.units, q)
const shown = (q: Quantity, metric: number): number => toDisplay(state.units, q, metric)
/** A pressure result: whole bar, or psi to the nearest 10 (1 psi would show a precision the plan does not have). */
const fmtP = (bar: number): string =>
  state.units === 'imperial' ? String(Math.round(shown('pressure', bar) / 10) * 10) : String(Math.round(bar))
const fmtSigned = (bar: number): string => `${bar >= 0 ? '+' : ''}${fmtP(bar)}`
const fmtDepth = (m: number): string => String(Math.round(shown('depth', m)))
const fmtStop = (m: number): string => String(stopDepth(state.units, m))
/** Step of the fill pressure input, in the shown unit. */
const fillStep = (): number => (state.units === 'imperial' ? 100 : 5)
/** Metric values are stored with 2 decimals: enough to return the same round imperial number (2900 psi = 199.95 bar). */
const stored = (metric: number): number => Number(metric.toFixed(2))

/** Shoulder band colours following the common marking convention: air grey, nitrox green/yellow, O2 white. */
function mixColours(o2: number): { band: string; stripe: string; text: string } {
  if (o2 >= 100) return { band: '#f4f7f8', stripe: '#2bb673', text: '#062435' }
  if (o2 <= 21) return { band: '#9aa9b1', stripe: '#cfd8dc', text: '#062435' }
  return { band: '#2bb673', stripe: '#f5d33f', text: '#04210f' }
}

/** Bottom-gas cylinders (for the turn-pressure readout). */
const backIndices = (): number[] => solution.bottomCapable.flatMap((b, i) => (b ? [i] : []))

// ───────────────────────────── Cylinder rack ─────────────────────────────

const STEP_O2_PX = 9
const STEP_TYPE_PX = 38
const TAP_SLOP_PX = 7

function cylinderSvg(c: Cylinder, i: number, normal: ScenarioResult | undefined): string {
  const t = cylinderType(c.typeId)
  const col = mixColours(c.o2)
  const bottom = solution.bottomCapable[i]
  // Body height scales with water volume so a 3 L pony looks like a pony next to a 15 L.
  const bodyH = 150 + (t.volume / 15) * 120
  const top = 300 - bodyH
  // Gauge strip starts below the band and the type label so nothing overlaps.
  const gaugeTop = top + 92
  const gaugeH = 300 - 14 - gaugeTop
  const yFor = (bar: number): number => gaugeTop + gaugeH * (1 - clamp(bar / Math.max(c.pressure, t.workingPressure), 0, 1))
  const fillY = yFor(c.pressure)
  const reserveY = yFor(state.settings.reserve)
  const turn = normal && c.active ? normal.turnPressures[i] : null
  const end = normal && c.active ? normal.endPressures[i] : null

  return `
  <svg viewBox="0 0 100 310" aria-hidden="true">
    <defs>
      <linearGradient id="metal${i}" x1="0" x2="1">
        <stop offset="0" stop-color="#5d7480"/><stop offset=".32" stop-color="#c9d6dc"/>
        <stop offset=".55" stop-color="#93a7b1"/><stop offset="1" stop-color="#3e525c"/>
      </linearGradient>
      <clipPath id="clip${i}"><rect x="16" y="${top}" width="68" height="${bodyH}" rx="30"/></clipPath>
    </defs>
    <ellipse cx="50" cy="304" rx="38" ry="5" fill="#000" opacity=".35"/>
    <rect x="42" y="${top - 26}" width="16" height="22" rx="3" fill="#7b8b93"/>
    <rect x="30" y="${top - 30}" width="40" height="9" rx="4" fill="#26343b"/>
    <rect x="16" y="${top}" width="68" height="${bodyH}" rx="30" fill="url(#metal${i})"/>
    <g clip-path="url(#clip${i})">
      <rect x="0" y="${top}" width="100" height="52" fill="${col.band}"/>
      <rect x="0" y="${top + 52}" width="100" height="7" fill="${col.stripe}"/>
      <rect x="44" y="${gaugeTop}" width="12" height="${gaugeH}" rx="6" fill="#0b2230" opacity=".55"/>
      <rect x="44" y="${fillY}" width="12" height="${gaugeTop + gaugeH - fillY}" rx="6" fill="#dff3fb" opacity=".85"/>
      ${end !== null ? `<rect x="44" y="${yFor(end)}" width="12" height="${gaugeTop + gaugeH - yFor(end)}" rx="6" fill="${end < state.settings.reserve ? '#ff7a2e' : '#39d98a'}"/>` : ''}
      ${turn !== null && bottom ? `<line x1="36" x2="64" y1="${yFor(turn)}" y2="${yFor(turn)}" stroke="#062435" stroke-width="3"/>` : ''}
      <line x1="38" x2="62" y1="${reserveY}" y2="${reserveY}" stroke="#ff7a2e" stroke-width="2" stroke-dasharray="3 2"/>
    </g>
    <text x="50" y="${top + 36}" text-anchor="middle" class="cy-mix" fill="${col.text}">${c.o2 <= 21 ? 'AIR' : c.o2 >= 100 ? 'O₂' : c.o2}</text>
    <text x="50" y="${top + 80}" text-anchor="middle" class="cy-type">${esc(t.label)}</text>
  </svg>`
}

function rackCaption(c: Cylinder, i: number): string {
  const t = cylinderType(c.typeId)
  if (!c.active) return `<b>off</b><span>${esc(t.label)} · ${fmtP(c.pressure)} ${unit('pressure')}</span>`
  const role = solution.bottomCapable[i] ? 'bottom' : 'deco'
  const fO2 = c.o2 / 100
  const gas = r0(shown('volume', t.volume * c.pressure))
  const depthInfo = solution.bottomCapable[i]
    ? `MOD ${Math.floor(shown('depth', mod(fO2, state.settings.ppO2Bottom)) + 1e-6)} ${unit('depth')}`
    : `switch ${fmtStop(switchDepth(fO2, state.settings.ppO2Deco))} ${unit('depth')}`
  return `<b>${role} · ${esc(mixName(c.o2))}</b><span>${depthInfo} · ${gas} ${unit('volume')}</span>`
}

/** Build the four cylinder slots once; later updates only swap their inner SVG so pointer capture survives. */
function buildRack(): void {
  const rack = $('rack')
  rack.innerHTML = state.cylinders
    .map(
      (_, i) => `
    <div class="slot" data-i="${i}">
      <div class="cyw">
        <div class="cy" id="cy${i}" tabindex="0" role="button" aria-label="Cylinder ${i + 1}"></div>
        <button class="ty prev" id="tp${i}" type="button" aria-label="Cylinder ${i + 1}: smaller type">‹</button>
        <button class="ty next" id="tn${i}" type="button" aria-label="Cylinder ${i + 1}: larger type">›</button>
      </div>
      <div class="cap" id="cap${i}"></div>
      <label class="fill"><span id="pu${i}">bar</span><input id="p${i}" type="number" inputmode="numeric"></label>
    </div>`,
    )
    .join('')
  state.cylinders.forEach((_, i) => {
    attachGestures($(`cy${i}`), i)
    $(`tp${i}`).addEventListener('click', () => update(() => changeType(i, -1)))
    $(`tn${i}`).addEventListener('click', () => update(() => changeType(i, 1)))
    const input = $<HTMLInputElement>(`p${i}`)
    input.addEventListener('change', () => {
      const v = Number(input.value)
      if (Number.isFinite(v)) update(() => (state.cylinders[i].pressure = clamp(stored(toMetric(state.units, 'pressure', v)), 30, 350)))
    })
  })
}

function renderRack(normal: ScenarioResult | undefined): void {
  state.cylinders.forEach((c, i) => {
    const el = $(`cy${i}`)
    el.innerHTML = cylinderSvg(c, i, normal)
    el.classList.toggle('off', !c.active)
    el.setAttribute('aria-pressed', String(c.active))
    el.setAttribute('aria-label', `Cylinder ${i + 1}: ${cylinderType(c.typeId).label}, ${mixName(c.o2)}, ${c.active ? 'on' : 'off'}`)
    const type = CYLINDER_TYPES.findIndex((t) => t.id === c.typeId)
    $<HTMLButtonElement>(`tp${i}`).disabled = type <= 0
    $<HTMLButtonElement>(`tn${i}`).disabled = type >= CYLINDER_TYPES.length - 1
    $(`cap${i}`).innerHTML = rackCaption(c, i)
    const input = $<HTMLInputElement>(`p${i}`)
    $(`pu${i}`).textContent = unit('pressure')
    input.step = String(fillStep())
    input.min = String(Math.round(shown('pressure', 50)))
    input.max = String(Math.round(shown('pressure', 300)))
    if (document.activeElement !== input) input.value = fmtP(c.pressure)
  })
}

function changeO2(i: number, delta: number): void {
  const c = state.cylinders[i]
  c.o2 = clamp(c.o2 + delta, 21, 100)
}

function changeType(i: number, delta: number): void {
  const c = state.cylinders[i]
  const idx = CYLINDER_TYPES.findIndex((t) => t.id === c.typeId)
  const next = CYLINDER_TYPES[clamp(idx + delta, 0, CYLINDER_TYPES.length - 1)]
  if (next.id === c.typeId) return
  c.typeId = next.id
  // Keep the fill the diver set (200 bar by default); only cap it at the new cylinder's working pressure.
  c.pressure = Math.min(c.pressure, next.workingPressure)
}

function attachGestures(el: HTMLElement, i: number): void {
  let startX = 0
  let startY = 0
  let applied = { o2: 0, type: 0 }
  let axis: 'x' | 'y' | null = null
  let active = false

  el.addEventListener('pointerdown', (e) => {
    active = true
    axis = null
    startX = e.clientX
    startY = e.clientY
    applied = { o2: 0, type: 0 }
    el.setPointerCapture(e.pointerId)
    el.classList.add('grab')
  })

  el.addEventListener('pointermove', (e) => {
    if (!active) return
    const dx = e.clientX - startX
    const dy = e.clientY - startY
    // Lock to the dominant axis once the finger has clearly moved, so a diagonal swipe does one thing.
    if (axis === null && Math.hypot(dx, dy) > TAP_SLOP_PX) axis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x'
    if (axis === 'y') {
      const steps = Math.trunc(-dy / STEP_O2_PX)
      if (steps !== applied.o2) {
        update(() => changeO2(i, steps - applied.o2))
        applied.o2 = steps
      }
    } else if (axis === 'x') {
      const steps = Math.trunc(dx / STEP_TYPE_PX)
      if (steps !== applied.type) {
        update(() => changeType(i, steps - applied.type))
        applied.type = steps
      }
    }
  })

  const end = (tap: boolean): void => {
    if (!active) return
    active = false
    el.classList.remove('grab')
    if (tap && axis === null) update(() => (state.cylinders[i].active = !state.cylinders[i].active))
  }
  el.addEventListener('pointerup', () => end(true))
  el.addEventListener('pointercancel', () => end(false))

  el.addEventListener('keydown', (e) => {
    const actions: Record<string, () => void> = {
      ArrowUp: () => changeO2(i, e.shiftKey ? 5 : 1),
      ArrowDown: () => changeO2(i, e.shiftKey ? -5 : -1),
      ArrowRight: () => changeType(i, 1),
      ArrowLeft: () => changeType(i, -1),
      Enter: () => (state.cylinders[i].active = !state.cylinders[i].active),
      ' ': () => (state.cylinders[i].active = !state.cylinders[i].active),
    }
    const act = actions[e.key]
    if (act) {
      e.preventDefault()
      update(act)
    }
  })
}

// ───────────────────────────── Settings panel ─────────────────────────────

/** Free-numeric settings (lastStop is a 3|6 choice and gets its own segmented control). */
type NumericKey = Exclude<{ [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings], 'lastStop'>

interface Param {
  key: NumericKey
  label: string
  unit: string
  min: number
  max: number
  step: number
  digits?: number
  /** What the value measures; absent for a value with the same unit in both systems (%, min, ppO2). */
  q?: Quantity
  /** Step and decimals in imperial units. */
  imp?: { step: number; digits?: number }
}

const PARAMS: readonly Param[] = [
  { key: 'depth', label: 'Depth', unit: 'm', min: 10, max: 70, step: 1, q: 'depth', imp: { step: 5 } },
  { key: 'reserve', label: 'Reserve', unit: 'bar', min: 0, max: 100, step: 5, q: 'pressure', imp: { step: 50 } },
  { key: 'gfLow', label: 'GF Low', unit: '%', min: 10, max: 100, step: 5 },
  { key: 'gfHigh', label: 'GF High', unit: '%', min: 40, max: 100, step: 5 },
  { key: 'rmvBottom', label: 'RMV bottom', unit: 'L/min', min: 8, max: 40, step: 1, q: 'rmv', imp: { step: 0.02, digits: 2 } },
  { key: 'rmvDeco', label: 'RMV deco', unit: 'L/min', min: 8, max: 40, step: 1, q: 'rmv', imp: { step: 0.02, digits: 2 } },
  { key: 'rmvStress', label: 'RMV stressed', unit: 'L/min', min: 10, max: 60, step: 1, q: 'rmv', imp: { step: 0.02, digits: 2 } },
  { key: 'stressMinutes', label: 'Problem solving', unit: 'min', min: 0, max: 5, step: 1 },
  { key: 'descentRate', label: 'Descent', unit: 'm/min', min: 5, max: 30, step: 1, q: 'rate', imp: { step: 5 } },
  { key: 'ascentRate', label: 'Ascent to 1st stop', unit: 'm/min', min: 3, max: 18, step: 1, q: 'rate', imp: { step: 5 } },
  { key: 'stopAscentRate', label: 'Between stops', unit: 'm/min', min: 1, max: 10, step: 1, q: 'rate', imp: { step: 5 } },
  { key: 'switchStop', label: 'Gas switch stop', unit: 'min', min: 0, max: 3, step: 1 },
  { key: 'ppO2Bottom', label: 'ppO₂ bottom', unit: 'bar', min: 1.0, max: 1.6, step: 0.05, digits: 2 },
  { key: 'ppO2Deco', label: 'ppO₂ deco', unit: 'bar', min: 1.2, max: 1.6, step: 0.05, digits: 2 },
]

/** Depth has its own controls in the first card and in the mini bar. */
const DEPTH = PARAMS[0]
const SETTINGS = PARAMS.slice(1)

/**
 * The order of the Settings cards. The grid has two columns, so each pair of lines here is one row.
 * The settings that a diver changes most often come first.
 */
const SETTINGS_ORDER: readonly (NumericKey | 'lastStop' | 'double' | 'units')[] = [
  'gfLow', 'gfHigh',
  'rmvBottom', 'rmvDeco',
  'rmvStress', 'stressMinutes',
  'ppO2Bottom', 'ppO2Deco',
  'lastStop', 'double',
  'reserve', 'switchStop',
  'descentRate', 'ascentRate',
  'stopAscentRate', 'units',
]

function buildSettings(): void {
  const card = (key: (typeof SETTINGS_ORDER)[number]): string => {
    if (key === 'lastStop')
      return `<div class="param"><span class="pl">Last stop</span>
      <div class="seg" role="group"><button type="button" id="ls3" data-ls="3">3 m</button><button type="button" id="ls6" data-ls="6">6 m</button></div></div>`
    if (key === 'units')
      return `<div class="param"><span class="pl">Units</span>
      <div class="seg" role="group"><button type="button" id="u-metric" data-u="metric">Metric</button><button type="button" id="u-imperial" data-u="imperial">Imperial</button></div></div>`
    if (key === 'double')
      return `<div class="param"><span class="pl">Double failure<small>deco gas + bottom-gas cylinder</small></span>
      <button type="button" class="tog" id="dbl" role="switch"></button></div>`
    const p = SETTINGS.find((x) => x.key === key)!
    return `
    <div class="param">
      <span class="pl">${p.label}, <span id="u-${p.key}"></span></span>
      <div class="step">
        <button type="button" data-k="${p.key}" data-d="-1" aria-label="${p.label}: decrease">−</button>
        <output id="v-${p.key}"></output>
        <button type="button" data-k="${p.key}" data-d="1" aria-label="${p.label}: increase">+</button>
      </div>
    </div>`
  }
  $('params').innerHTML = SETTINGS_ORDER.map(card).join('')

  for (const p of SETTINGS) attachScrub($(`v-${p.key}`), p)

  $('params').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button')
    if (!b) return
    if (b.dataset.k) {
      const p = PARAMS.find((x) => x.key === b.dataset.k)!
      update(() => stepParam(p, Number(b.dataset.d)))
    } else if (b.dataset.ls) {
      update(() => (state.settings.lastStop = b.dataset.ls === '3' ? 3 : 6))
    } else if (b.dataset.u) {
      const next: UnitSystem = b.dataset.u === 'imperial' ? 'imperial' : 'metric'
      if (next !== state.units) update(() => {
        state.units = next
        snapToUnits()
      })
    } else if (b.id === 'dbl') {
      update(() => (state.settings.doubleFailure = !state.settings.doubleFailure))
    }
  })
}

/** Step, decimals, unit and conversion factor of a setting in the units on screen. */
function paramUnits(p: Param): { step: number; digits: number; f: number; unit: string } {
  const imperial = state.units === 'imperial' && p.q !== undefined && p.imp !== undefined
  return {
    step: imperial ? p.imp!.step : p.step,
    digits: imperial ? (p.imp!.digits ?? 0) : (p.digits ?? 0),
    f: p.q ? factor(state.units, p.q) : 1,
    unit: p.q ? unit(p.q) : p.unit,
  }
}

/**
 * Move a setting by whole steps of the unit on screen. The value first goes to the nearest step, so a value
 * that came from the other unit system (131 ft from 40 m) becomes a round number on the first touch.
 */
function stepParam(p: Param, steps: number): void {
  const { step, f } = paramUnits(p)
  const lo = Math.ceil((p.min * f) / step - 1e-6) * step
  const hi = Math.floor((p.max * f) / step + 1e-6) * step
  const next = clamp((Math.round((state.settings[p.key] * f) / step + 1e-6) + steps) * step, lo, hi)
  state.settings[p.key] = stored(next / f)
}

/** Round every setting and fill pressure to a step of the units on screen: 40 m ↔ 130 ft, 200 bar ↔ 2900 psi. */
function snapToUnits(): void {
  for (const p of PARAMS) if (p.q) stepParam(p, 0)
  const step = state.units === 'imperial' ? 50 : 1
  for (const c of state.cylinders) {
    c.pressure = clamp(stored(toMetric(state.units, 'pressure', Math.round(shown('pressure', c.pressure) / step) * step)), 30, 350)
  }
}

/** Pixels of horizontal drag per setting step. */
const SCRUB_PX = 14

/**
 * Drag left/right on a setting value to change it, like the cylinders. `touch-action: pan-y` on the value
 * keeps vertical page scrolling: a vertical swipe makes the browser cancel the pointer.
 */
function attachScrub(el: HTMLElement, p: Param): void {
  let startX = 0
  let applied = 0
  let active = false
  el.addEventListener('pointerdown', (e) => {
    active = true
    startX = e.clientX
    applied = 0
    el.setPointerCapture(e.pointerId)
    el.classList.add('scrub')
  })
  el.addEventListener('pointermove', (e) => {
    if (!active) return
    const steps = Math.trunc((e.clientX - startX) / SCRUB_PX)
    if (steps !== applied) {
      const delta = steps - applied
      update(() => stepParam(p, delta))
      applied = steps
    }
  })
  const end = (): void => {
    active = false
    el.classList.remove('scrub')
  }
  el.addEventListener('pointerup', end)
  el.addEventListener('pointercancel', end)
}

/** Clamp values from a plan link or an old save into the ranges the controls allow. */
function sanitize(st: State): void {
  for (const p of PARAMS) {
    const v = Number(st.settings[p.key])
    st.settings[p.key] = stored(clamp(Number.isFinite(v) ? v : DEFAULT_STATE.settings[p.key], p.min, p.max))
  }
  for (const c of st.cylinders) {
    c.typeId = cylinderType(c.typeId).id
    c.o2 = clamp(Math.round(c.o2), 21, 100)
    c.pressure = clamp(stored(c.pressure), 30, 350)
  }
  if (st.units !== 'imperial') st.units = 'metric'
}

function renderSettings(): void {
  for (const p of SETTINGS) {
    const u = paramUnits(p)
    $(`v-${p.key}`).textContent = (state.settings[p.key] * u.f).toFixed(u.digits)
    $(`u-${p.key}`).textContent = u.unit
  }
  $('ls3').textContent = `${fmtStop(3)} ${unit('depth')}`
  $('ls6').textContent = `${fmtStop(6)} ${unit('depth')}`
  $('u-metric').classList.toggle('on', state.units === 'metric')
  $('u-imperial').classList.toggle('on', state.units === 'imperial')
  $('ls3').classList.toggle('on', state.settings.lastStop === 3)
  $('ls6').classList.toggle('on', state.settings.lastStop === 6)
  const dbl = $('dbl')
  dbl.classList.toggle('on', state.settings.doubleFailure)
  dbl.setAttribute('aria-checked', String(state.settings.doubleFailure))
}

// ───────────────────────────── Headline result ─────────────────────────────

function renderHeadline(atMax: ScenarioResult[]): void {
  const s = state.settings
  const normal = atMax.find((r) => r.kind === 'normal')
  const set = (id: string, text: string): void => {
    $(id).textContent = text
  }
  for (const el of document.querySelectorAll('.u-p')) el.textContent = unit('pressure')
  for (const el of document.querySelectorAll('.u-d')) el.textContent = unit('depth')
  set('r-gf', `${s.gfLow}/${s.gfHigh}`)
  set('r-res', fmtP(s.reserve))
  set('d-val', fmtDepth(s.depth))
  set('mini-depth', `${fmtDepth(s.depth)} ${unit('depth')}`)

  const limit = $('r-limit')
  const noPlan = (bt: string, mini: string, message: string): void => {
    set('bt-big', bt)
    for (const id of ['r-tts', 'r-rt', 'r-turn']) set(id, '—')
    set('mini-vals', mini)
    limit.className = 'err'
    limit.innerHTML = message
  }
  if (solution.errors.length) {
    noPlan('—', 'No plan: check cylinders', solution.errors.map(esc).join('<br>'))
    return
  }
  if (solution.maxBT === null || !normal) {
    const b = solution.bottleneck
    noPlan('0', 'Not enough gas', `Not enough gas even for ${solution.minBT} min (descent only)${b ? `: scenario “${esc(b.label)}”` : ''}.`)
    return
  }

  const turns = backIndices().map((i) => fmtP(normal.turnPressures[i]))
  const same = turns.every((t) => t === turns[0])
  // Three or four equal pressures do not fit in the strip or in the mini bar: show the value once.
  const turn = same && turns.length > 2 ? `${turns[0]} ×${turns.length}` : turns.join('/')
  const tts = fmtMin(normal.tts)
  const rt = fmtMin(normal.runtime)
  set('bt-big', String(solution.maxBT))
  set('r-tts', tts)
  set('r-rt', rt)
  $('r-turn').innerHTML = turn.replace(/\//g, '/<wbr>')
  // Three or four different pressures do not fit on one line of the mini bar: two lines of two.
  const miniTurn = turns.length > 2 && !same ? `${turns.slice(0, 2).join('/')}/<br>${turns.slice(2).join('/')}` : turn
  const miniCell = (label: string, value: string, cls = ''): string =>
    `<div><div class="lab">${label}</div><div class="val ${cls}">${value}</div></div>`
  $('mini-vals').innerHTML =
    miniCell('BT', String(solution.maxBT), 'ok') + miniCell('TTS', tts) + miniCell('RT', rt) + miniCell(`Turn, ${unit('pressure')}`, miniTurn, turns.length > 2 && !same ? 'two' : '')
  const b = solution.bottleneck
  limit.className = ''
  limit.innerHTML = b
    ? `${esc(b.label)}: one minute later, at BT ${solution.maxBT + 1}, cylinder #${b.limitingCylinder + 1} surfaces with ${fmtP(b.margin + s.reserve)} ${unit('pressure')}`
    : `gas lasts beyond ${MAX_BT} min`
}

/** − / + of the depth, in the first card and in the mini bar. A press that stays down repeats the step. */
function setupDepthButtons(): void {
  let timer = 0
  let repeated = false
  const step = (d: number): void => update(() => stepParam(DEPTH, d))
  const stop = (): void => {
    clearTimeout(timer)
    timer = 0
  }
  const button = (e: Event): HTMLElement | null => (e.target as HTMLElement).closest<HTMLElement>('[data-depth]')
  document.addEventListener('pointerdown', (e) => {
    const b = button(e)
    stop()
    repeated = false
    if (!b || e.button !== 0) return
    const d = Number(b.dataset.depth)
    const again = (): void => {
      repeated = true
      step(d)
      timer = window.setTimeout(again, 130)
    }
    timer = window.setTimeout(again, 450)
  })
  for (const ev of ['pointerup', 'pointercancel', 'blur'] as const) window.addEventListener(ev, stop)
  document.addEventListener('contextmenu', (e) => {
    if (button(e)) e.preventDefault()
  })
  document.addEventListener('click', (e) => {
    const b = button(e)
    if (!b) return
    // The click that ends a long press must not add one more step.
    if (repeated) repeated = false
    else step(Number(b.dataset.depth))
  })
}

/** Keyboard shortcuts of the page, in the order of the list that `?` opens. */
const KEYS: readonly [string, string][] = [
  ['− / +', 'Depth: one step down or up'],
  ['U', 'Units: metric or imperial'],
  ['L', 'Last stop: 3 m or 6 m'],
  ['1 – 4', 'Go to a cylinder'],
  ['↑ / ↓', 'On a cylinder: O₂ % (with Shift: 5 %)'],
  ['← / →', 'On a cylinder: cylinder type'],
  ['Enter', 'On a cylinder: on or off'],
  ['?', 'This list'],
  ['Esc', 'Close'],
]

/**
 * Shortcuts for a keyboard. A key does nothing while the focus is in a text field, or with Ctrl, Alt or Cmd,
 * so the shortcuts of the browser and typing a pressure stay as they are.
 */
function setupKeys(): void {
  const dialog = $<HTMLDialogElement>('keys')
  $('keys-list').innerHTML = KEYS.map(([k, text]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(text)}</dd>`).join('')
  $('keys-open').addEventListener('click', () => dialog.showModal())
  // A click on the backdrop closes the list; a click inside it does not.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close()
  })
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
    // The target is not always an element: a key event sent to the document itself has no closest().
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return
    if (dialog.open) {
      if (e.key === '?') dialog.close()
      return
    }
    const actions: Record<string, () => void> = {
      '+': () => update(() => stepParam(DEPTH, 1)),
      '=': () => update(() => stepParam(DEPTH, 1)),
      '-': () => update(() => stepParam(DEPTH, -1)),
      _: () => update(() => stepParam(DEPTH, -1)),
      u: () =>
        update(() => {
          state.units = state.units === 'metric' ? 'imperial' : 'metric'
          snapToUnits()
        }),
      l: () => update(() => (state.settings.lastStop = state.settings.lastStop === 3 ? 6 : 3)),
      '?': () => dialog.showModal(),
    }
    const act = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key]
    if (act) {
      e.preventDefault()
      act()
    } else if (e.key >= '1' && e.key <= String(state.cylinders.length) && e.key.length === 1) {
      e.preventDefault()
      const cy = $(`cy${Number(e.key) - 1}`)
      cy.focus()
      cy.scrollIntoView({ block: 'nearest' })
    }
  })
}

/** The mini bar shows only while the first card is off the screen. */
function setupMiniBar(): void {
  const mini = $('mini')
  new IntersectionObserver(([entry]) => {
    const show = !entry.isIntersecting
    mini.classList.toggle('show', show)
    mini.inert = !show
  }).observe(document.querySelector('.result')!)
}

const TERMS: Record<string, [string, string]> = {
  bt: ['Max BT – maximum bottom time.', 'The time from the start of the descent to the start of the ascent. Every cylinder keeps its reserve in each scenario.'],
  tts: ['TTS – time to surface.', 'The ascent with all stops, from the end of the bottom time.'],
  rt: ['RT – runtime.', 'The full dive time: bottom time plus TTS.'],
  turn: ['Turn – turn pressure.', 'The pressure of each bottom-gas cylinder at the end of the bottom time. Start the ascent when a cylinder falls to it.'],
  gf: ['GF – gradient factors, GF Low / GF High.', 'They set how conservative the decompression is. Change them in Settings.'],
  reserve: ['Reserve.', 'The lowest pressure that each cylinder must have at the surface. Change it in Settings.'],
}

/** Hints for the abbreviations of the first card: a tap or the mouse pointer opens one, a tap anywhere closes it. */
function setupTerms(): void {
  const tip = $('tip')
  let open: HTMLElement | null = null
  const hide = (): void => {
    tip.hidden = true
    open = null
  }
  const show = (el: HTMLElement): void => {
    const [name, text] = TERMS[el.dataset.term!]
    tip.innerHTML = `<b>${name}</b> ${text}`
    tip.hidden = false
    open = el
    const r = el.getBoundingClientRect()
    const left = clamp(r.left, 8, document.documentElement.clientWidth - tip.offsetWidth - 8)
    tip.style.left = `${left + window.scrollX}px`
    tip.style.top = `${r.bottom + window.scrollY + 6}px`
  }
  const term = (e: Event): HTMLElement | null => (e.target as HTMLElement).closest<HTMLElement>('.term')
  document.addEventListener('click', (e) => {
    const el = term(e)
    if (el && el !== open) show(el)
    else hide()
  })
  document.addEventListener('pointerover', (e) => {
    const el = term(e)
    if (el && e.pointerType === 'mouse') show(el)
  })
  document.addEventListener('pointerout', (e) => {
    if (term(e) && e.pointerType === 'mouse') hide()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide()
  })
}

// ───────────────────────────── Envelope chart ─────────────────────────────

const FAMILY: Record<ScenarioKind, { label: string; colour: string }> = {
  normal: { label: 'normal', colour: '#eaf6fb' },
  lostDeco: { label: 'lost deco gas', colour: '#f5d33f' },
  lostBack: { label: 'lost bottom gas', colour: '#4fd1e8' },
  // Not orange: orange means only "breaks the reserve". This pink keeps a colour-blind ΔE of 13 from the other lines.
  double: { label: 'double failure', colour: '#f0509a' },
}

/** Bottom time of the detailed plan. With no pointer on them, the graph cursors rest here. */
let shownBT = 0

/**
 * Follow the pointer over a graph. A mouse moves the cursor while it is over the graph. A finger puts the
 * cursor with a tap or a horizontal drag, and the cursor stays (`touch-action: pan-y` keeps the page scroll).
 * `set` gets the x position in the SVG, or null when the mouse leaves.
 */
function attachCursor(svg: Element, set: (px: number | null) => void): void {
  const at = (e: Event): void => set((e as PointerEvent).clientX - svg.getBoundingClientRect().left)
  svg.addEventListener('pointerdown', at)
  svg.addEventListener('pointermove', at)
  svg.addEventListener('pointerleave', (e) => {
    if ((e as PointerEvent).pointerType === 'mouse') set(null)
  })
}

/**
 * A readout value in a box of `ch` characters, right-aligned. Every value has a fixed width, so the text
 * after it does not move when the number gets a digit more or less (RT 26 → 26.5).
 */
const cell = (text: string | number, ch: number): string => `<b style="width:${ch}ch">${text}</b>`

/** Bottom time under the cursor of the margin chart, or null. */
let chartCursor: number | null = null
/** Scales of the margin chart as drawn, for the cursor. */
let chartGeom: { X: (bt: number) => number; Y: (v: number) => number; x0: number; x1: number; top: number; bottom: number; kinds: ScenarioKind[] } | null = null
/** Scenario results per bottom time for the cursor readout; emptied when the plan changes. */
const cursorPlans = new Map<number, ScenarioResult[]>()

function drawChartCursor(): void {
  const g = document.getElementById('chart-cur')
  const read = $('chart-read')
  const geo = chartGeom
  if (!g || !geo) {
    read.innerHTML = ''
    return
  }
  // The readout always shows a point, so its height is the same with and without a pointer on the graph:
  // a readout that grows on hover moves the graph away from the pointer.
  const point = solution.envelope.find((p) => p.bt === clamp(chartCursor ?? shownBT, geo.x0, geo.x1))
  if (!point) {
    g.innerHTML = read.innerHTML = ''
    return
  }
  const bt = point.bt
  let results = cursorPlans.get(bt)
  if (!results) {
    // The cursor can reach a bottom time at which a stop never ends: planAt throws there. No readout then.
    try {
      results = planAt(state.cylinders, state.settings, bt)
    } catch {
      results = []
    }
    cursorPlans.set(bt, results)
  }
  const pf = factor(state.units, 'pressure')
  g.innerHTML = `<line x1="${geo.X(bt)}" x2="${geo.X(bt)}" y1="${geo.top}" y2="${geo.bottom}" stroke="#eaf6fb" stroke-opacity=".7"/>` +
    geo.kinds
      .filter((k) => point.margins[k] !== undefined)
      .map((k) => `<circle cx="${geo.X(bt)}" cy="${geo.Y(point.margins[k]! * pf)}" r="4" fill="${FAMILY[k].colour}" stroke="#0b3247" stroke-width="1.5"/>`)
      .join('')

  const margins = geo.kinds
    .filter((k) => point.margins[k] !== undefined)
    .map((k) => `<span style="color:${FAMILY[k].colour}">${FAMILY[k].label} ${cell(fmtSigned(point.margins[k]!), 5)}</span>`)
    .join('')
  let tanks = ''
  if (results.length) {
    // The scenario with the lowest margin: its pressures on surfacing are the ones that limit this bottom time.
    const worst = results.reduce((a, b) => (b.margin < a.margin ? b : a))
    const used = state.cylinders.flatMap((c, i) => (c.active ? [i] : []))
    tanks = `<div>${used.map((i) => `<span>#${i + 1} ${cell(fmtP(worst.turnPressures[i]), 4)} → ${cell(worst.lost.includes(i) ? '✕' : fmtP(worst.endPressures[i]), 4)}</span>`).join('')}
      <span>${unit('pressure')}, turn → surface · ${esc(worst.label)}</span></div>`
  }
  read.innerHTML = `<div><span>BT ${cell(bt, 3)} min</span>${margins}<span>${unit('pressure')} above reserve</span></div>${tanks}`
}

function drawChart(): void {
  const svg = $('chart') as unknown as SVGSVGElement
  const W = svg.clientWidth
  const H = svg.clientHeight
  const env = solution.envelope
  if (!env.length || W < 50) {
    svg.innerHTML = ''
    chartGeom = null
    drawChartCursor()
    return
  }
  const pad = { l: 58, r: W < 520 ? 12 : 128, t: 16, b: 46 }
  const kinds = (Object.keys(FAMILY) as ScenarioKind[]).filter((k) => env.some((p) => p.margins[k] !== undefined))
  // Margins in the pressure unit on screen.
  const pf = factor(state.units, 'pressure')
  const imperial = state.units === 'imperial'
  const m = (bar: number | undefined): number | undefined => (bar === undefined ? undefined : bar * pf)
  const all = env.flatMap((p) => kinds.map((k) => m(p.margins[k])!).filter((v) => v !== undefined))
  const yMax = Math.max(imperial ? 300 : 20, ...all)
  const yMin = Math.min(imperial ? -300 : -20, Math.max(imperial ? -1750 : -120, Math.min(...all)))
  const x0 = env[0].bt
  const x1 = env[env.length - 1].bt
  const X = (bt: number): number => pad.l + ((bt - x0) / Math.max(1, x1 - x0)) * (W - pad.l - pad.r)
  const Y = (v: number): number => pad.t + ((yMax - clamp(v, yMin, yMax)) / (yMax - yMin)) * (H - pad.t - pad.b)

  const tickStep = (x1 - x0) > 40 ? 10 : 5
  const xt: number[] = []
  for (let t = Math.ceil(x0 / tickStep) * tickStep; t <= x1; t += tickStep) xt.push(t)
  const yStep = imperial ? (yMax - yMin > 3000 ? 1000 : 500) : yMax - yMin > 200 ? 50 : 25
  const yt: number[] = []
  for (let v = Math.ceil(yMin / yStep) * yStep; v <= yMax; v += yStep) yt.push(v)

  const lines = kinds.map((k) => {
    const pts = env.filter((p) => p.margins[k] !== undefined).map((p) => `${X(p.bt).toFixed(1)},${Y(m(p.margins[k])!).toFixed(1)}`)
    const last = m(env[env.length - 1].margins[k])
    const label = W >= 520 && last !== undefined
      ? `<text x="${X(x1) + 8}" y="${Y(last) + 4}" fill="${FAMILY[k].colour}" class="lbl">${FAMILY[k].label}</text>` : ''
    return `<polyline points="${pts.join(' ')}" fill="none" stroke="${FAMILY[k].colour}" stroke-width="${k === 'normal' ? 2 : 2.5}" stroke-linejoin="round"/>${label}`
  })

  const max = solution.maxBT
  svg.innerHTML = `
    <rect x="${pad.l}" y="${Y(0)}" width="${W - pad.l - pad.r}" height="${Y(yMin) - Y(0)}" fill="#ff7a2e" opacity=".12"/>
    ${yt.map((v) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#8fb3c4" stroke-opacity="${v === 0 ? 0.9 : 0.18}"/>
      <text x="${pad.l - 6}" y="${Y(v) + 4}" text-anchor="end" class="tick">${v > 0 ? '+' : ''}${v}</text>`).join('')}
    ${xt.map((t) => `<text x="${X(t)}" y="${H - pad.b + 18}" text-anchor="middle" class="tick">${t}</text>`).join('')}
    <text x="${(pad.l + W - pad.r) / 2}" y="${H - 6}" text-anchor="middle" class="axis">Bottom time, min</text>
    <text transform="translate(15 ${(pad.t + H - pad.b) / 2}) rotate(-90)" text-anchor="middle" class="axis">Gas above reserve, ${unit('pressure')}</text>
    ${max !== null ? `<line x1="${X(max)}" x2="${X(max)}" y1="${pad.t}" y2="${H - pad.b}" stroke="#39d98a" stroke-dasharray="4 3"/>
      <text x="${X(max) + 6}" y="${pad.t + 12}" class="lbl" fill="#39d98a">max ${max}</text>` : ''}
    ${lines.join('')}<g id="chart-cur"></g>`
  chartGeom = { X, Y, x0, x1, top: pad.t, bottom: H - pad.b, kinds }
  drawChartCursor()

  $('legend').innerHTML = kinds
    .map((k) => `<span><i style="background:${FAMILY[k].colour}"></i>${FAMILY[k].label}</span>`)
    .join('')
}

// ───────────────────────────── Detailed plan ─────────────────────────────

/** Scenarios of the chosen bottom time, kept so that the profile can be drawn again after a resize. */
let planResults: ScenarioResult[] = []

/** One hue for both GF lines; SurfGF is the thin dashed one. */
const GF_COLOUR = { gf99: '#b79cff', surfGF: '#b79cff' }

/** Runtime under the cursor of the profile and GF graphs, or null. */
let profileCursor: number | null = null
/** Scales of the profile and GF graphs as drawn, for the cursor. `Y` takes metres. */
let profileGeom: {
  X: (t: number) => number; Y: (m: number) => number; GY: (v: number) => number
  x1: number; left: number; right: number; top: number; bottom: number; gTop: number; gBottom: number
} | null = null

/** Cursor line on the profile and GF graphs, and the values of the nearest sample of the normal plan. */
function drawProfileCursor(): void {
  const g = document.getElementById('profile-cur')
  const gg = document.getElementById('gf-cur')
  const read = $('profile-read')
  const geo = profileGeom
  const normal = planResults.find((r) => r.kind === 'normal')
  if (!g || !gg || !geo || !normal) {
    read.innerHTML = ''
    return
  }
  // With no pointer the cursor rests at the end of the bottom time (see drawChartCursor for the reason).
  const t = profileCursor ?? shownBT
  const p = normal.samples.reduce((a, b) => (Math.abs(b.runtime - t) < Math.abs(a.runtime - t) ? b : a))
  const x = geo.X(p.runtime)
  const dot = (y: number, fill: string): string => `<circle cx="${x}" cy="${y}" r="4" fill="${fill}" stroke="#0b3247" stroke-width="1.5"/>`
  g.innerHTML = `<line x1="${x}" x2="${x}" y1="${geo.top}" y2="${geo.bottom}" stroke="#eaf6fb" stroke-opacity=".7"/>${dot(geo.Y(p.depth), '#eaf6fb')}`
  gg.innerHTML = `<line x1="${x}" x2="${x}" y1="${geo.gTop}" y2="${geo.gBottom}" stroke="#eaf6fb" stroke-opacity=".7"/>${dot(geo.GY(p.surfGF), GF_COLOUR.surfGF)}${dot(geo.GY(p.gf99), GF_COLOUR.gf99)}`

  const used = state.cylinders.flatMap((c, i) => (c.active ? [i] : []))
  // A stop on the 3 m grid has the name of the 10 ft grid (15 m is "50 ft", not 49 ft), as in the schedule.
  const onStop = p.depth < state.settings.depth - 0.01 && Math.abs(p.depth / 3 - Math.round(p.depth / 3)) < 1e-6
  read.innerHTML = `<div><span>RT ${cell(p.runtime.toFixed(1), 5)} min</span><span>${cell(onStop ? fmtStop(Math.round(p.depth)) : fmtDepth(p.depth), 3)} ${unit('depth')}</span>
      <span><b style="width:6ch;text-align:left">${p.o2 ? esc(mixName(p.o2)) : '–'}</b></span>
      <span style="color:${GF_COLOUR.gf99}">GF99 ${cell(r0(p.gf99), 3)}%</span><span style="color:${GF_COLOUR.surfGF}">SurfGF ${cell(r0(p.surfGF), 3)}%</span></div>
    <div>${used.map((i) => `<span>#${i + 1} ${cell(fmtP(p.pressures[i]), 4)}</span>`).join('')}<span>${unit('pressure')}</span></div>`
}

/** Dive profile of the chosen bottom time: depth over runtime, the normal plan coloured by the gas breathed. */
function drawProfile(): void {
  const svg = $('profile') as unknown as SVGSVGElement
  const W = svg.clientWidth
  const H = svg.clientHeight
  const normal = planResults.find((r) => r.kind === 'normal')
  const gfSvg = $('gf') as unknown as SVGSVGElement
  if (!normal || W < 50) {
    svg.innerHTML = ''
    gfSvg.innerHTML = ''
    $('profile-legend').innerHTML = ''
    profileGeom = null
    drawProfileCursor()
    return
  }
  // The GF panel below has the same left and right padding and the same time scale, so the two graphs line up.
  const pad = { l: 58, r: 14, t: 16, b: 28 }
  const others = planResults.filter((r) => r.kind !== 'normal')
  const tMax = Math.max(...planResults.map((r) => r.runtime))
  const df = factor(state.units, 'depth')
  const dMax = Math.max(...normal.profile.map((p) => p.depth)) * df
  const xStep = tMax > 120 ? 30 : tMax > 60 ? 20 : tMax > 30 ? 10 : 5
  const yStep = state.units === 'imperial' ? (dMax > 200 ? 60 : dMax > 100 ? 30 : 20) : dMax > 60 ? 20 : dMax > 30 ? 10 : 5
  const x1 = tMax * 1.03
  const y1 = Math.ceil(dMax / yStep) * yStep
  const X = (t: number): number => pad.l + (t / x1) * (W - pad.l - pad.r)
  /** `d` in the depth unit on screen. */
  const Y = (d: number): number => pad.t + (d / y1) * (H - pad.t - pad.b)
  const pt = (p: { runtime: number; depth: number }): string => `${X(p.runtime).toFixed(1)},${Y(p.depth * df).toFixed(1)}`

  const xt: number[] = []
  for (let t = 0; t <= x1; t += xStep) xt.push(t)
  const yt: number[] = []
  for (let d = 0; d <= y1; d += yStep) yt.push(d)

  // One polyline per run of segments on the same gas.
  const runs: { o2: number; pts: string[] }[] = []
  normal.profile.forEach((p, i) => {
    if (i === 0) return
    const last = runs[runs.length - 1]
    if (last && last.o2 === p.o2) last.pts.push(pt(p))
    else runs.push({ o2: p.o2, pts: [pt(normal.profile[i - 1]), pt(p)] })
  })

  // Stop labels, where the flat segment is long enough to carry one.
  const labels = normal.stops
    .filter((st) => !st.switchOnly || st.minutes > 0)
    .map((st) => {
      const xa = X(st.leaveRuntime - st.minutes)
      const xb = X(st.leaveRuntime)
      if (xb - xa < 34) return ''
      return `<text x="${(xa + xb) / 2}" y="${Y(st.depth * df) + 17}" text-anchor="middle" class="lbl" fill="${mixColours(st.o2).band}">${fmtStop(st.depth)} ${unit('depth')} · ${st.minutes}′</text>`
    })

  svg.innerHTML = `
    ${yt.map((d) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(d)}" y2="${Y(d)}" stroke="#8fb3c4" stroke-opacity="${d === 0 ? 0.9 : 0.18}"/>
      <text x="${pad.l - 6}" y="${Y(d) + 4}" text-anchor="end" class="tick">${d}</text>`).join('')}
    ${xt.map((t) => `<text x="${X(t)}" y="${H - pad.b + 18}" text-anchor="middle" class="tick">${t}</text>`).join('')}
    <text transform="translate(15 ${(pad.t + H - pad.b) / 2}) rotate(-90)" text-anchor="middle" class="axis">Depth, ${unit('depth')}</text>
    <polygon points="${normal.profile.map(pt).join(' ')}" fill="#8fb3c4" opacity=".08"/>
    ${others.map((r) => `<polyline points="${r.profile.map(pt).join(' ')}" fill="none" stroke="${FAMILY[r.kind].colour}" stroke-width="1.5" stroke-dasharray="5 4" stroke-linejoin="round" opacity=".85"/>`).join('')}
    ${runs.map((r) => `<polyline points="${r.pts.join(' ')}" fill="none" stroke="${mixColours(r.o2).band}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}
    ${labels.join('')}<g id="profile-cur"></g>`

  // GF panel: GF99 and SurfGF of the normal plan over the same runtime axis.
  const GH = gfSvg.clientHeight
  const gpad = { t: 14, b: 46 }
  const s = state.settings
  const gMax = Math.max(100, Math.ceil(Math.max(...normal.samples.map((p) => p.surfGF)) / 50) * 50)
  const gStep = gMax > 300 ? 100 : 50
  const GY = (v: number): number => gpad.t + ((gMax - v) / gMax) * (GH - gpad.t - gpad.b)
  const gt: number[] = []
  for (let v = 0; v <= gMax; v += gStep) gt.push(v)
  const gfLine = (key: 'gf99' | 'surfGF'): string => normal.samples.map((p) => `${X(p.runtime).toFixed(1)},${GY(p[key]).toFixed(1)}`).join(' ')
  const limit = (v: number, name: string): string => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${GY(v)}" y2="${GY(v)}" stroke="#39d98a" stroke-opacity=".55" stroke-dasharray="4 3"/>
    <text x="${W - pad.r - 4}" y="${GY(v) - 4}" text-anchor="end" class="lbl" fill="#39d98a">${name} ${v}</text>`
  gfSvg.innerHTML = `
    ${gt.map((v) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${GY(v)}" y2="${GY(v)}" stroke="#8fb3c4" stroke-opacity="${v === 0 ? 0.9 : 0.18}"/>
      <text x="${pad.l - 6}" y="${GY(v) + 4}" text-anchor="end" class="tick">${v}</text>`).join('')}
    ${xt.map((t) => `<text x="${X(t)}" y="${GH - gpad.b + 18}" text-anchor="middle" class="tick">${t}</text>`).join('')}
    <text x="${(pad.l + W - pad.r) / 2}" y="${GH - 6}" text-anchor="middle" class="axis">Runtime, min</text>
    <text transform="translate(15 ${(gpad.t + GH - gpad.b) / 2}) rotate(-90)" text-anchor="middle" class="axis">GF, %</text>
    ${limit(s.gfHigh, 'GF High')}${s.gfLow !== s.gfHigh ? limit(s.gfLow, 'GF Low') : ''}
    <polyline points="${gfLine('surfGF')}" fill="none" stroke="${GF_COLOUR.surfGF}" stroke-width="1.5" stroke-dasharray="5 3" stroke-linejoin="round"/>
    <polyline points="${gfLine('gf99')}" fill="none" stroke="${GF_COLOUR.gf99}" stroke-width="2.5" stroke-linejoin="round"/>
    <g id="gf-cur"></g>`
  profileGeom = { X, Y: (m) => Y(m * df), GY, x1, left: pad.l, right: W - pad.r, top: pad.t, bottom: H - pad.b, gTop: gpad.t, gBottom: GH - gpad.b }
  drawProfileCursor()

  const gases = [...new Set(runs.map((r) => r.o2))]
  $('profile-legend').innerHTML =
    `<span><i style="background:${GF_COLOUR.gf99}"></i>GF99</span><span><i style="background:repeating-linear-gradient(90deg,${GF_COLOUR.surfGF} 0 5px,transparent 5px 8px)"></i>SurfGF</span>` +
    gases.map((o2) => `<span><i style="background:${mixColours(o2).band};height:4px"></i>${esc(mixName(o2))}</span>`).join('') +
    [...new Map(others.map((r) => [r.kind, r])).values()].map((r) => `<span><i style="background:repeating-linear-gradient(90deg,${FAMILY[r.kind].colour} 0 5px,transparent 5px 8px)"></i>${FAMILY[r.kind].label}</span>`).join('')
}

/** Upper end of the bottom time slider. */
const sliderMax = (lo: number, maxBT: number | null): number => Math.min(MAX_BT, Math.max(lo + 10, (maxBT ?? lo) + 15))

function renderPlan(results: ScenarioResult[], bt: number, error: string): void {
  const slider = $<HTMLInputElement>('bt')
  const lo = solution.minBT
  const hi = sliderMax(lo, solution.maxBT)
  slider.min = String(lo)
  slider.max = String(hi)
  slider.value = String(bt)
  $('bt-out').textContent = `${bt} min${solution.maxBT === bt ? ' (max)' : ''}`
  $('bt-follow').hidden = state.planBT === null
  planResults = results
  shownBT = bt
  drawChartCursor()
  drawProfile()
  $('sc-unit').textContent = unit('pressure')

  const normal = results.find((r) => r.kind === 'normal')
  const copy = $<HTMLButtonElement>('copy')
  copy.disabled = !normal
  if (!normal) {
    // No plan: nothing of an earlier plan may stay on the page, least of all in the wet notes.
    $('schedule').innerHTML = `<p class="err">${esc(error || 'No plan.')}</p>`
    $('scenarios').innerHTML = ''
    $('notes').textContent = 'No plan.'
    return
  }

  const stopRows = normal.stops
    .map((st) => `<tr><td>${fmtStop(st.depth)} ${unit('depth')}</td><td class="n">${st.minutes}</td><td class="n">${fmtMin(st.leaveRuntime)}</td>
      <td>${esc(mixName(st.o2))}${st.switchOnly ? ' · switch' : ''}</td></tr>`)
    .join('')
  $('schedule').innerHTML = `
    <div class="kv">
      <span>TTS <b>${fmtMin(normal.tts)}</b></span><span>RT <b>${fmtMin(normal.runtime)}</b></span>
      <span>1st stop <b>${normal.firstStop ? `${fmtStop(normal.firstStop)} ${unit('depth')}` : '—'}</b></span>
      <span>CNS <b>${r0(normal.cns)}%</b></span><span>OTU <b>${r0(normal.otu)}</b></span>
      <span>SurfGF <b>${r0(normal.surfaceGF)}%</b></span>
    </div>
    <div class="scroll"><table><thead><tr><th>Depth</th><th class="n">Min</th><th class="n">RT</th><th>Gas</th></tr></thead>
    <tbody>${stopRows || '<tr><td colspan="4">No deco stops</td></tr>'}</tbody></table></div>
    ${normal.stops.length ? `<p class="hint" style="margin-top:8px">The ascent between stops runs at ${r0(shown('rate', state.settings.stopAscentRate))} ${unit('rate')} and is not listed as a stop: ${fmtStop(3)} ${unit('depth')} take ${(3 / state.settings.stopAscentRate).toFixed(1).replace(/\.0$/, '')} min. That time is in RT and TTS, and it can replace short stops that other planners show.</p>` : ''}`

  const used = state.cylinders.flatMap((c, i) => (c.active ? [i] : []))
  const head = used.map((i) => `<th class="n">#${i + 1}</th>`).join('')
  const rows = results
    .map((r) => {
      const cells = used
        .map((i) => {
          if (r.lost.includes(i)) return '<td class="n lost">✕</td>'
          const p = r.endPressures[i]
          return `<td class="n${p < state.settings.reserve ? ' bad' : ''}">${fmtP(p)}</td>`
        })
        .join('')
      return `<tr class="${r.ok ? '' : 'fail'}"><td>${esc(r.label)}</td><td class="n">${fmtMin(r.tts)}</td>${cells}
        <td class="n ${r.ok ? 'ok' : 'bad'}">${fmtSigned(r.margin)}</td></tr>`
    })
    .join('')
  $('scenarios').innerHTML = `<div class="scroll"><table>
    <thead><tr><th>Scenario</th><th class="n">TTS</th>${head}<th class="n">Margin</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`

  $('notes').textContent = wetnotes(results, bt)
}

/** Compact text for the wet notes slate. */
function wetnotes(results: ScenarioResult[], bt: number): string {
  const s = state.settings
  const normal = results.find((r) => r.kind === 'normal')!
  const gases = state.cylinders
    .map((c, i) => (c.active ? `#${i + 1} ${mixName(c.o2)} ${cylinderType(c.typeId).label} ${fmtP(c.pressure)}` : null))
    .filter(Boolean)
    .join(' | ')
  const backs = backIndices()
  const stops = normal.stops.map((st) => `${fmtStop(st.depth)}${unit('depth')} ${st.minutes}'`).join(', ') || 'no stops'
  const lines = [
    `${fmtDepth(s.depth)} ${unit('depth')} · GF ${s.gfLow}/${s.gfHigh} · last stop ${fmtStop(s.lastStop)} ${unit('depth')} · reserve ${fmtP(s.reserve)} ${unit('pressure')}`,
    gases,
    `LEAVE BOTTOM: BT ${bt} | TTS ≥ ${fmtMin(normal.tts)} | any bottom gas ≤ ${backs.map((i) => fmtP(normal.turnPressures[i])).join('/')} ${unit('pressure')}`,
    `Normal: ${stops} · RT ${fmtMin(normal.runtime)}`,
    ...results
      .filter((r) => r.kind !== 'normal')
      .map((r) => `${r.label}: TTS ${fmtMin(r.tts)}, margin ${fmtSigned(r.margin)} ${unit('pressure')}${r.ok ? '' : ' ✕'}`),
  ]
  return lines.join('\n')
}

// ───────────────────────────── Update loop ─────────────────────────────

let frame = 0

/**
 * Visitor count (Umami, the script tag in index.html): one event for the first change of the plan after the page
 * opens, so "opened the page" and "made a plan" are two numbers. Only the event name goes out, never the plan.
 * The script is absent offline and with an ad blocker, and it counts only on decorum.computer: then this does nothing.
 */
let useCounted = false
function countUse(): void {
  if (useCounted) return
  const umami = (window as Window & { umami?: { track?: (event: string) => void } }).umami
  if (!umami?.track) return // the script loads deferred: try again at the next change
  useCounted = true
  umami.track('plan-changed')
}

/** Apply a mutation, then recompute and repaint on the next animation frame (coalesces fast gestures). */
function update(mutate: () => void, byDiver = true): void {
  mutate()
  saveState()
  if (byDiver) countUse()
  if (!frame) frame = requestAnimationFrame(render)
}

/** Warnings about the gas itself, in the units on screen: gas density, and a fill above the working pressure. */
function gasWarnings(): string[] {
  const out: string[] = []
  const worst = densestGas(state.cylinders, state.settings)
  if (worst && worst.density > DENSITY_RECOMMENDED) {
    const where = `#${worst.index + 1} ${mixName(state.cylinders[worst.index].o2)} at ${fmtDepth(worst.depth)} ${unit('depth')}`
    const over = worst.density > DENSITY_MAX
    out.push(
      `Gas density: ${where} is ${worst.density.toFixed(1)} g/L. ` +
        (over ? `This is above the maximum of ${DENSITY_MAX} g/L` : `This is above the recommended ${DENSITY_RECOMMENDED} g/L`) +
        ': breathing is harder and CO₂ can build up. Decorum does not plan helium.',
    )
  }
  for (const i of overfilled(state.cylinders)) {
    const c = state.cylinders[i]
    const type = cylinderType(c.typeId)
    out.push(`#${i + 1} ${type.label}: the fill of ${fmtP(c.pressure)} ${unit('pressure')} is above the working pressure of this type, ${fmtP(type.workingPressure)} ${unit('pressure')}.`)
  }
  return out
}

function render(): void {
  frame = 0
  cursorPlans.clear()
  solution = solve(state.cylinders, state.settings)
  const max = solution.maxBT
  const atMax = max !== null ? planAt(state.cylinders, state.settings, max) : []
  const lo = minBottomTime(state.settings)
  // A chosen bottom time from another depth can be far outside this dive: follow the max again.
  if (state.planBT !== null && (state.planBT < lo || state.planBT > sliderMax(lo, max))) state.planBT = null
  const planBT = clamp(state.planBT ?? max ?? lo, lo, MAX_BT)
  let atPlan = atMax
  let planError = ''
  if (planBT !== max) {
    // planAt throws when a stop never clears (for example air at 6 m with a low GF High). Without this catch
    // the render stops and the page keeps the numbers of the previous dive.
    try {
      atPlan = planAt(state.cylinders, state.settings, planBT)
    } catch {
      atPlan = []
      planError = `No plan for a bottom time of ${planBT} min: a deco stop does not end (outside the model).`
    }
  }

  renderHeadline(atMax)
  renderRack(atMax.find((r) => r.kind === 'normal'))
  renderSettings()
  drawChart()
  renderPlan(atPlan, planBT, planError || solution.errors.join(' '))
  $('warn').innerHTML = [...solution.warnings, ...gasWarnings()].map((w) => `<p>${esc(w)}</p>`).join('')
}

// ───────────────────────────── Boot ─────────────────────────────

sanitize(state)
// First visit without a plan link: the defaults become round numbers of the browser's unit system.
if (firstVisit && !decodePlan(location.hash, state)) snapToUnits()
history.replaceState(null, '', encodePlan(state))
buildRack()
buildSettings()

// Opening another plan link in the same tab only changes the hash: load that plan.
window.addEventListener('hashchange', () => {
  const linked = decodePlan(location.hash, state)
  if (!linked) return
  sanitize(Object.assign(state, linked))
  update(() => {}, false)
})

$('share').addEventListener('click', async () => {
  const btn = $('share')
  const url = location.href
  try {
    if (navigator.share) await navigator.share({ title: 'Decorum plan', url })
    else {
      await navigator.clipboard.writeText(url)
      btn.textContent = 'Link copied'
    }
  } catch {
    /* share sheet closed or clipboard refused – the link is still in the address bar */
  }
  setTimeout(() => (btn.textContent = 'Share'), 1600)
})

$<HTMLInputElement>('bt').addEventListener('input', (e) => {
  update(() => (state.planBT = Number((e.target as HTMLInputElement).value)))
})
$('bt-follow').addEventListener('click', () => update(() => (state.planBT = null)))
$('reset').addEventListener('click', () =>
  update(() => {
    // Reset the plan, keep the units of this device.
    state = { ...clone(DEFAULT_STATE), units: state.units }
    snapToUnits()
  }),
)
$('copy').addEventListener('click', async () => {
  const btn = $('copy')
  try {
    await navigator.clipboard.writeText($('notes').textContent ?? '')
    btn.textContent = 'Copied'
  } catch {
    // Clipboard refused (sandbox): select the text so the user can copy it manually.
    const range = document.createRange()
    range.selectNodeContents($('notes'))
    const sel = getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
    btn.textContent = 'Selected: copy it'
  }
  setTimeout(() => (btn.textContent = 'Copy'), 1600)
})

attachCursor($('chart'), (px) => {
  const geo = chartGeom
  const span = geo ? geo.X(geo.x1) - geo.X(geo.x0) : 0
  const bt = px === null || !geo || span <= 0 ? null : Math.round(geo.x0 + ((px - geo.X(geo.x0)) / span) * (geo.x1 - geo.x0))
  if (bt === chartCursor) return
  chartCursor = bt
  drawChartCursor()
})
for (const id of ['profile', 'gf']) {
  attachCursor($(id), (px) => {
    const geo = profileGeom
    profileCursor = px === null || !geo ? null : clamp(((px - geo.left) / (geo.right - geo.left)) * geo.x1, 0, geo.x1)
    drawProfileCursor()
  })
}

const chartObserver = new ResizeObserver(() => drawChart())
chartObserver.observe($('chart'))
const profileObserver = new ResizeObserver(() => drawProfile())
profileObserver.observe($('profile'))

render()

// ───────────────────────────── Install bar ─────────────────────────────

/** Set to "off" when the diver closes the install bar, or installs the app. */
const INSTALL_KEY = 'decorum.install'

/** The Share icon of Safari, so the diver knows which button the text means. */
const SHARE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg>'

function setupInstallBar(): void {
  const bar = $('install')
  const go = $('install-go')
  const dismissed = (): boolean => {
    try {
      return localStorage.getItem(INSTALL_KEY) === 'off'
    } catch {
      return false
    }
  }
  const close = (): void => {
    bar.hidden = true
    try {
      localStorage.setItem(INSTALL_KEY, 'off')
    } catch {
      // Private mode: the bar comes back on the next visit.
    }
  }
  $('install-x').addEventListener('click', close)
  window.addEventListener('appinstalled', close)

  // Chrome on Android (and desktop Chrome, Edge): the browser gives an event that opens its install dialog.
  window.addEventListener('beforeinstallprompt', (e) => {
    if (dismissed()) return
    e.preventDefault()
    $('install-text').innerHTML = '<b>Install Decorum</b> – it opens from the home screen and works offline.'
    go.hidden = false
    go.onclick = () => {
      bar.hidden = true
      void (e as Event & { prompt: () => Promise<unknown> }).prompt()
    }
    bar.hidden = false
  })

  // Safari on iPhone and iPad has no such event: the page can only tell the diver where to tap.
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches
  if (!dismissed() && iosInstallHint(navigator.userAgent, navigator.maxTouchPoints, standalone)) {
    $('install-text').innerHTML = `<b>Install Decorum</b> – tap ${SHARE_ICON} <b>Share</b>, then <b>Add to Home Screen</b>. It then works offline.`
    bar.hidden = false
  }
}
// "Report a problem" opens a new GitHub issue with the version and the plan link filled in. The click sends both to
// github.com in the address of the new-issue page; the issue is public only after the diver submits it.
$('report').addEventListener('click', () => {
  const body = `Version: ${$('version').textContent} (${$('version').dataset.commit})\nPlan: ${location.href}\n\nWhat I did:\n\nWhat I expected:\n\nWhat happened:\n`
  $<HTMLAnchorElement>('report').href = `https://github.com/nau/decorum/issues/new?body=${encodeURIComponent(body)}`
})
setupDepthButtons()
setupMiniBar()
setupTerms()
setupKeys()
setupInstallBar()

// Offline web app: cache the page so it opens without a network. Service workers need https or localhost.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  // When a new deploy takes control, reload once so the page and its cache are the same version.
  let reloaded = false
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded) return
      reloaded = true
      location.reload()
    })
  }
  navigator.serviceWorker.register('./sw.js').catch((e: unknown) => console.warn('Service worker not registered', e))
}
