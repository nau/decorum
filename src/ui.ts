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
  MAX_BT,
  minBottomTime,
  mixName,
  planAt,
  solve,
  type Cylinder,
  type ScenarioKind,
  type ScenarioResult,
  type Settings,
  type Solution,
} from './planner'
import { decodePlan, encodePlan } from './share'

// ───────────────────────────── State & persistence ─────────────────────────────

interface State {
  cylinders: Cylinder[]
  settings: Settings
  /** Bottom time shown in the detailed plan; null = follow the solver's maximum. */
  planBT: number | null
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
}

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
    if (!raw) return base
    const saved = JSON.parse(raw) as Partial<State>
    if (Array.isArray(saved.cylinders) && saved.cylinders.length === 4) {
      base.cylinders = saved.cylinders.map((c, i) => ({ ...base.cylinders[i], ...c }))
    }
    base.settings = { ...base.settings, ...(saved.settings ?? {}) }
    base.planBT = typeof saved.planBT === 'number' ? saved.planBT : null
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
  if (!c.active) return `<b>off</b><span>${esc(t.label)} · ${c.pressure} bar</span>`
  const role = solution.bottomCapable[i] ? 'bottom' : 'deco'
  const fO2 = c.o2 / 100
  const litres = r0(t.volume * c.pressure)
  const depthInfo = solution.bottomCapable[i]
    ? `MOD ${Math.floor(mod(fO2, state.settings.ppO2Bottom))} m`
    : `switch ${switchDepth(fO2, state.settings.ppO2Deco)} m`
  return `<b>${role} · ${esc(mixName(c.o2))}</b><span>${depthInfo} · ${litres} L</span>`
}

/** Build the four cylinder slots once; later updates only swap their inner SVG so pointer capture survives. */
function buildRack(): void {
  const rack = $('rack')
  rack.innerHTML = state.cylinders
    .map(
      (_, i) => `
    <div class="slot" data-i="${i}">
      <div class="cy" id="cy${i}" tabindex="0" role="button" aria-label="Cylinder ${i + 1}"></div>
      <div class="cap" id="cap${i}"></div>
      <label class="fill"><span>bar</span><input id="p${i}" type="number" inputmode="numeric" min="50" max="300" step="5"></label>
    </div>`,
    )
    .join('')
  state.cylinders.forEach((_, i) => {
    attachGestures($(`cy${i}`), i)
    const input = $<HTMLInputElement>(`p${i}`)
    input.addEventListener('change', () => {
      const v = Number(input.value)
      if (Number.isFinite(v)) update(() => (state.cylinders[i].pressure = clamp(Math.round(v), 30, 350)))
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
    $(`cap${i}`).innerHTML = rackCaption(c, i)
    const input = $<HTMLInputElement>(`p${i}`)
    if (document.activeElement !== input) input.value = String(c.pressure)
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
}

const PARAMS: readonly Param[] = [
  { key: 'depth', label: 'Depth', unit: 'm', min: 10, max: 70, step: 1 },
  { key: 'reserve', label: 'Reserve per cylinder', unit: 'bar', min: 0, max: 100, step: 5 },
  { key: 'gfLow', label: 'GF Low', unit: '%', min: 10, max: 100, step: 5 },
  { key: 'gfHigh', label: 'GF High', unit: '%', min: 40, max: 100, step: 5 },
  { key: 'rmvBottom', label: 'RMV bottom', unit: 'L/min', min: 8, max: 40, step: 1 },
  { key: 'rmvDeco', label: 'RMV deco', unit: 'L/min', min: 8, max: 40, step: 1 },
  { key: 'rmvStress', label: 'RMV stressed', unit: 'L/min', min: 10, max: 60, step: 1 },
  { key: 'stressMinutes', label: 'Problem solving', unit: 'min', min: 0, max: 5, step: 1 },
  { key: 'descentRate', label: 'Descent', unit: 'm/min', min: 5, max: 30, step: 1 },
  { key: 'ascentRate', label: 'Ascent to 1st stop', unit: 'm/min', min: 3, max: 18, step: 1 },
  { key: 'stopAscentRate', label: 'Between stops', unit: 'm/min', min: 1, max: 10, step: 1 },
  { key: 'switchStop', label: 'Gas switch stop', unit: 'min', min: 0, max: 3, step: 1 },
  { key: 'ppO2Bottom', label: 'ppO₂ bottom', unit: 'bar', min: 1.0, max: 1.6, step: 0.05, digits: 2 },
  { key: 'ppO2Deco', label: 'ppO₂ deco', unit: 'bar', min: 1.2, max: 1.6, step: 0.05, digits: 2 },
]

function buildSettings(): void {
  $('params').innerHTML =
    PARAMS.map(
      (p) => `
    <div class="param">
      <span class="pl">${p.label}</span>
      <div class="step">
        <button type="button" data-k="${p.key}" data-d="-1" aria-label="${p.label}: decrease">−</button>
        <output id="v-${p.key}"></output>
        <button type="button" data-k="${p.key}" data-d="1" aria-label="${p.label}: increase">+</button>
      </div>
    </div>`,
    ).join('') +
    `<div class="param"><span class="pl">Last stop</span>
      <div class="seg" role="group"><button type="button" id="ls3" data-ls="3">3 m</button><button type="button" id="ls6" data-ls="6">6 m</button></div></div>
    <div class="param"><span class="pl">Double failure<small>deco gas + bottom-gas cylinder</small></span>
      <button type="button" class="tog" id="dbl" role="switch"></button></div>`

  for (const p of PARAMS) attachScrub($(`v-${p.key}`), p)

  $('params').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button')
    if (!b) return
    if (b.dataset.k) {
      const p = PARAMS.find((x) => x.key === b.dataset.k)!
      update(() => stepParam(p, Number(b.dataset.d)))
    } else if (b.dataset.ls) {
      update(() => (state.settings.lastStop = b.dataset.ls === '3' ? 3 : 6))
    } else if (b.id === 'dbl') {
      update(() => (state.settings.doubleFailure = !state.settings.doubleFailure))
    }
  })
}

function stepParam(p: Param, steps: number): void {
  const v = state.settings[p.key] + steps * p.step
  state.settings[p.key] = Number(clamp(v, p.min, p.max).toFixed(p.digits ?? 0))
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
    st.settings[p.key] = Number(clamp(Number.isFinite(v) ? v : DEFAULT_STATE.settings[p.key], p.min, p.max).toFixed(p.digits ?? 0))
  }
  for (const c of st.cylinders) {
    c.typeId = cylinderType(c.typeId).id
    c.o2 = clamp(Math.round(c.o2), 21, 100)
    c.pressure = clamp(Math.round(c.pressure), 30, 350)
  }
}

function renderSettings(): void {
  for (const p of PARAMS) {
    $(`v-${p.key}`).innerHTML = `${state.settings[p.key].toFixed(p.digits ?? 0)}<small> ${p.unit}</small>`
  }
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
  const big = $('bt-big')
  const facts = $('facts')
  $('bt-sub').textContent = `${s.depth} m · GF ${s.gfLow}/${s.gfHigh} · reserve ${s.reserve} bar`

  const mini = $('mini')
  if (solution.errors.length) {
    mini.textContent = 'No plan: check cylinders'
    big.textContent = '—'
    facts.innerHTML = solution.errors.map((e) => `<p class="err">${esc(e)}</p>`).join('')
    return
  }
  if (solution.maxBT === null || !normal) {
    mini.textContent = 'Not enough gas'
    big.textContent = '0'
    const b = solution.bottleneck
    facts.innerHTML = `<p class="err">Not enough gas even for ${solution.minBT} min (descent only)${b ? `: scenario “${esc(b.label)}”` : ''}.</p>`
    return
  }

  big.textContent = String(solution.maxBT)
  const backs = backIndices()
  const turn = backs.map((i) => `${r0(normal.turnPressures[i])}`).join(' / ')
  // Slim sticky summary for phones, so the result stays visible while swiping cylinders lower on the page.
  mini.innerHTML = `BT <b>${solution.maxBT}</b> · TTS <b>${fmtMin(normal.tts)}</b> · turn <b>${turn}</b> bar`
  const b = solution.bottleneck
  const next = solution.maxBT + 1
  const limitNote = b
    ? `${esc(b.label)}: at BT ${next} cylinder #${b.limitingCylinder + 1} ends with ${r0(b.margin + s.reserve)} bar`
    : `gas lasts beyond ${MAX_BT} min`

  facts.innerHTML = `
    <div><dt>TTS at turn</dt><dd>${fmtMin(normal.tts)}<small> min</small></dd></div>
    <div><dt>Turn pressure</dt><dd>${turn}<small> bar</small></dd></div>
    <div><dt>Runtime</dt><dd>${fmtMin(normal.runtime)}<small> min</small></dd></div>
    <div class="wide"><dt>Limiting factor</dt><dd class="txt">${limitNote}</dd></div>`
}

// ───────────────────────────── Envelope chart ─────────────────────────────

const FAMILY: Record<ScenarioKind, { label: string; colour: string }> = {
  normal: { label: 'normal', colour: '#eaf6fb' },
  lostDeco: { label: 'lost deco gas', colour: '#f5d33f' },
  lostBack: { label: 'lost bottom gas', colour: '#4fd1e8' },
  double: { label: 'double failure', colour: '#ff7a2e' },
}

function drawChart(): void {
  const svg = $('chart') as unknown as SVGSVGElement
  const W = svg.clientWidth
  const H = svg.clientHeight
  const env = solution.envelope
  if (!env.length || W < 50) {
    svg.innerHTML = ''
    return
  }
  const pad = { l: 58, r: W < 520 ? 12 : 128, t: 16, b: 46 }
  const kinds = (Object.keys(FAMILY) as ScenarioKind[]).filter((k) => env.some((p) => p.margins[k] !== undefined))
  const all = env.flatMap((p) => kinds.map((k) => p.margins[k]!).filter((v) => v !== undefined))
  const yMax = Math.max(20, ...all)
  const yMin = Math.min(-20, Math.max(-120, Math.min(...all)))
  const x0 = env[0].bt
  const x1 = env[env.length - 1].bt
  const X = (bt: number): number => pad.l + ((bt - x0) / Math.max(1, x1 - x0)) * (W - pad.l - pad.r)
  const Y = (v: number): number => pad.t + ((yMax - clamp(v, yMin, yMax)) / (yMax - yMin)) * (H - pad.t - pad.b)

  const tickStep = (x1 - x0) > 40 ? 10 : 5
  const xt: number[] = []
  for (let t = Math.ceil(x0 / tickStep) * tickStep; t <= x1; t += tickStep) xt.push(t)
  const yStep = yMax - yMin > 200 ? 50 : 25
  const yt: number[] = []
  for (let v = Math.ceil(yMin / yStep) * yStep; v <= yMax; v += yStep) yt.push(v)

  const lines = kinds.map((k) => {
    const pts = env.filter((p) => p.margins[k] !== undefined).map((p) => `${X(p.bt).toFixed(1)},${Y(p.margins[k]!).toFixed(1)}`)
    const last = env[env.length - 1].margins[k]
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
    <text transform="translate(15 ${(pad.t + H - pad.b) / 2}) rotate(-90)" text-anchor="middle" class="axis">Gas above reserve, bar</text>
    ${max !== null ? `<line x1="${X(max)}" x2="${X(max)}" y1="${pad.t}" y2="${H - pad.b}" stroke="#39d98a" stroke-dasharray="4 3"/>
      <text x="${X(max) + 6}" y="${pad.t + 12}" class="lbl" fill="#39d98a">max ${max}</text>` : ''}
    ${lines.join('')}`

  $('legend').innerHTML = kinds
    .map((k) => `<span><i style="background:${FAMILY[k].colour}"></i>${FAMILY[k].label}</span>`)
    .join('')
}

// ───────────────────────────── Detailed plan ─────────────────────────────

/** Scenarios of the chosen bottom time, kept so that the profile can be drawn again after a resize. */
let planResults: ScenarioResult[] = []

/** Dive profile of the chosen bottom time: depth over runtime, the normal plan coloured by the gas breathed. */
function drawProfile(): void {
  const svg = $('profile') as unknown as SVGSVGElement
  const W = svg.clientWidth
  const H = svg.clientHeight
  const normal = planResults.find((r) => r.kind === 'normal')
  if (!normal || W < 50) {
    svg.innerHTML = ''
    $('profile-legend').innerHTML = ''
    return
  }
  const pad = { l: 58, r: 14, t: 16, b: 46 }
  const others = planResults.filter((r) => r.kind !== 'normal')
  const tMax = Math.max(...planResults.map((r) => r.runtime))
  const dMax = Math.max(...normal.profile.map((p) => p.depth))
  const xStep = tMax > 120 ? 30 : tMax > 60 ? 20 : tMax > 30 ? 10 : 5
  const yStep = dMax > 60 ? 20 : dMax > 30 ? 10 : 5
  const x1 = tMax * 1.03
  const y1 = Math.ceil(dMax / yStep) * yStep
  const X = (t: number): number => pad.l + (t / x1) * (W - pad.l - pad.r)
  const Y = (d: number): number => pad.t + (d / y1) * (H - pad.t - pad.b)
  const pt = (p: { runtime: number; depth: number }): string => `${X(p.runtime).toFixed(1)},${Y(p.depth).toFixed(1)}`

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
      return `<text x="${(xa + xb) / 2}" y="${Y(st.depth) + 17}" text-anchor="middle" class="lbl" fill="${mixColours(st.o2).band}">${st.depth} m · ${st.minutes}′</text>`
    })

  svg.innerHTML = `
    ${yt.map((d) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(d)}" y2="${Y(d)}" stroke="#8fb3c4" stroke-opacity="${d === 0 ? 0.9 : 0.18}"/>
      <text x="${pad.l - 6}" y="${Y(d) + 4}" text-anchor="end" class="tick">${d}</text>`).join('')}
    ${xt.map((t) => `<text x="${X(t)}" y="${H - pad.b + 18}" text-anchor="middle" class="tick">${t}</text>`).join('')}
    <text x="${(pad.l + W - pad.r) / 2}" y="${H - 6}" text-anchor="middle" class="axis">Runtime, min</text>
    <text transform="translate(15 ${(pad.t + H - pad.b) / 2}) rotate(-90)" text-anchor="middle" class="axis">Depth, m</text>
    <polygon points="${normal.profile.map(pt).join(' ')}" fill="#8fb3c4" opacity=".08"/>
    ${others.map((r) => `<polyline points="${r.profile.map(pt).join(' ')}" fill="none" stroke="${FAMILY[r.kind].colour}" stroke-width="1.5" stroke-dasharray="5 4" stroke-linejoin="round" opacity=".85"/>`).join('')}
    ${runs.map((r) => `<polyline points="${r.pts.join(' ')}" fill="none" stroke="${mixColours(r.o2).band}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}
    ${labels.join('')}`

  const gases = [...new Set(runs.map((r) => r.o2))]
  $('profile-legend').innerHTML =
    gases.map((o2) => `<span><i style="background:${mixColours(o2).band};height:4px"></i>${esc(mixName(o2))}</span>`).join('') +
    [...new Map(others.map((r) => [r.kind, r])).values()].map((r) => `<span><i style="background:repeating-linear-gradient(90deg,${FAMILY[r.kind].colour} 0 5px,transparent 5px 8px)"></i>${FAMILY[r.kind].label}</span>`).join('')
}

function renderPlan(results: ScenarioResult[], bt: number): void {
  const slider = $<HTMLInputElement>('bt')
  const lo = solution.minBT
  const hi = Math.min(MAX_BT, Math.max(lo + 10, (solution.maxBT ?? lo) + 15))
  slider.min = String(lo)
  slider.max = String(hi)
  slider.value = String(bt)
  $('bt-out').textContent = `${bt} min${solution.maxBT === bt ? ' (max)' : ''}`
  $('bt-follow').hidden = state.planBT === null
  planResults = results
  drawProfile()

  const normal = results.find((r) => r.kind === 'normal')
  if (!normal) {
    $('schedule').innerHTML = ''
    $('scenarios').innerHTML = ''
    return
  }

  const stopRows = normal.stops
    .map((st) => `<tr><td>${st.depth} m</td><td class="n">${st.minutes}</td><td class="n">${fmtMin(st.leaveRuntime)}</td>
      <td>${esc(mixName(st.o2))}${st.switchOnly ? ' · switch' : ''}</td></tr>`)
    .join('')
  $('schedule').innerHTML = `
    <div class="kv">
      <span>TTS <b>${fmtMin(normal.tts)}</b></span><span>RT <b>${fmtMin(normal.runtime)}</b></span>
      <span>1st stop <b>${normal.firstStop || '—'}${normal.firstStop ? ' m' : ''}</b></span>
      <span>CNS <b>${r0(normal.cns)}%</b></span><span>OTU <b>${r0(normal.otu)}</b></span>
      <span>SurfGF <b>${r0(normal.surfaceGF)}%</b></span>
    </div>
    <div class="scroll"><table><thead><tr><th>Depth</th><th class="n">Min</th><th class="n">RT</th><th>Gas</th></tr></thead>
    <tbody>${stopRows || '<tr><td colspan="4">No deco stops</td></tr>'}</tbody></table></div>
    ${normal.stops.length ? `<p class="hint" style="margin-top:8px">The ascent between stops runs at ${state.settings.stopAscentRate} m/min and is not listed as a stop: 3 m take ${(3 / state.settings.stopAscentRate).toFixed(1).replace(/\.0$/, '')} min. That time is in RT and TTS, and it can replace short stops that other planners show.</p>` : ''}`

  const used = state.cylinders.flatMap((c, i) => (c.active ? [i] : []))
  const head = used.map((i) => `<th class="n">#${i + 1}</th>`).join('')
  const rows = results
    .map((r) => {
      const cells = used
        .map((i) => {
          if (r.lost.includes(i)) return '<td class="n lost">✕</td>'
          const p = r.endPressures[i]
          return `<td class="n${p < state.settings.reserve ? ' bad' : ''}">${r0(p)}</td>`
        })
        .join('')
      return `<tr class="${r.ok ? '' : 'fail'}"><td>${esc(r.label)}</td><td class="n">${fmtMin(r.tts)}</td>${cells}
        <td class="n ${r.ok ? 'ok' : 'bad'}">${r.margin >= 0 ? '+' : ''}${r0(r.margin)}</td></tr>`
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
    .map((c, i) => (c.active ? `#${i + 1} ${mixName(c.o2)} ${cylinderType(c.typeId).label} ${c.pressure}` : null))
    .filter(Boolean)
    .join(' | ')
  const backs = backIndices()
  const stops = normal.stops.map((st) => `${st.depth}m ${st.minutes}'`).join(', ') || 'no stops'
  const lines = [
    `${s.depth} m · GF ${s.gfLow}/${s.gfHigh} · last stop ${s.lastStop} m · reserve ${s.reserve}`,
    gases,
    `LEAVE BOTTOM: BT ${bt} | TTS ≥ ${fmtMin(normal.tts)} | any bottom gas ≤ ${backs.map((i) => r0(normal.turnPressures[i])).join('/')} bar`,
    `Normal: ${stops} · RT ${fmtMin(normal.runtime)}`,
    ...results
      .filter((r) => r.kind !== 'normal')
      .map((r) => `${r.label}: TTS ${fmtMin(r.tts)}, margin ${r.margin >= 0 ? '+' : ''}${r0(r.margin)} bar${r.ok ? '' : ' ✕'}`),
  ]
  return lines.join('\n')
}

// ───────────────────────────── Update loop ─────────────────────────────

let frame = 0

/** Apply a mutation, then recompute and repaint on the next animation frame (coalesces fast gestures). */
function update(mutate: () => void): void {
  mutate()
  saveState()
  if (!frame) frame = requestAnimationFrame(render)
}

function render(): void {
  frame = 0
  solution = solve(state.cylinders, state.settings)
  const max = solution.maxBT
  const atMax = max !== null ? planAt(state.cylinders, state.settings, max) : []
  const lo = minBottomTime(state.settings)
  const planBT = clamp(state.planBT ?? max ?? lo, lo, MAX_BT)
  const atPlan = planBT === max ? atMax : planAt(state.cylinders, state.settings, planBT)

  renderHeadline(atMax)
  renderRack(atMax.find((r) => r.kind === 'normal'))
  renderSettings()
  drawChart()
  renderPlan(atPlan, planBT)
  $('warn').innerHTML = solution.warnings.map((w) => `<p>${esc(w)}</p>`).join('')
}

// ───────────────────────────── Boot ─────────────────────────────

sanitize(state)
history.replaceState(null, '', encodePlan(state))
buildRack()
buildSettings()

// Opening another plan link in the same tab only changes the hash: load that plan.
window.addEventListener('hashchange', () => {
  const linked = decodePlan(location.hash, state)
  if (!linked) return
  sanitize(Object.assign(state, linked))
  update(() => {})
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
$('reset').addEventListener('click', () => update(() => (state = clone(DEFAULT_STATE))))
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

const chartObserver = new ResizeObserver(() => drawChart())
chartObserver.observe($('chart'))
const profileObserver = new ResizeObserver(() => drawProfile())
profileObserver.observe($('profile'))

render()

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
