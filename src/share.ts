/**
 * Plan link: cylinders and settings in the URL hash, so a plan can be bookmarked or sent.
 * Format: #depth=40&gfLow=60&…&c1=al80.21.207.1 – cylinder = type.o2.bar.active(1|0).
 * Every setting is written (not only the ones that differ from the defaults), so a link keeps
 * its meaning when the defaults change. No DOM code here.
 */

import type { Cylinder, Settings } from './planner'

export interface SharedPlan {
  cylinders: Cylinder[]
  settings: Settings
}

export function encodePlan(plan: SharedPlan): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(plan.settings)) q.set(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v))
  plan.cylinders.forEach((c, i) => q.set(`c${i + 1}`, [c.typeId, c.o2, c.pressure, c.active ? 1 : 0].join('.')))
  return `#${q.toString()}`
}

/** Parse a hash; fields that are missing or invalid keep the value from `base`. Null if the hash has no plan. */
export function decodePlan(hash: string, base: SharedPlan): SharedPlan | null {
  const q = new URLSearchParams(hash.replace(/^#/, ''))
  if ([...q.keys()].length === 0) return null

  const settings: Settings = { ...base.settings }
  const out = settings as unknown as Record<string, number | boolean>
  for (const [k, def] of Object.entries(base.settings)) {
    const raw = q.get(k)
    if (raw === null) continue
    if (typeof def === 'boolean') {
      if (raw === '1' || raw === '0') out[k] = raw === '1'
    } else {
      const n = Number(raw)
      if (raw !== '' && Number.isFinite(n)) out[k] = n
    }
  }
  if (settings.lastStop !== 3 && settings.lastStop !== 6) settings.lastStop = base.settings.lastStop

  const cylinders = base.cylinders.map((def, i) => {
    // The pressure can hold a decimal point (2900 psi is 199.95 bar), so it is every part between O2 and active.
    const parts = (q.get(`c${i + 1}`) ?? '').split('.')
    if (parts.length !== 4 && parts.length !== 5) return { ...def }
    const [typeId, o2] = parts
    const active = parts[parts.length - 1]
    const pressure = parts.slice(2, -1).join('.')
    const nums = [Number(o2), Number(pressure)]
    if (!typeId || nums.some((n) => !Number.isFinite(n)) || (active !== '0' && active !== '1')) return { ...def }
    return { typeId, o2: nums[0], pressure: nums[1], active: active === '1' }
  })
  return { cylinders, settings }
}
