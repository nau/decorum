// Service worker: makes Decorum work offline (e.g. on a boat with no signal).
// build.mjs fills in the cache version (hash of dist) and the precache list (files in dist), so each deploy gets a new cache.
const CACHE = 'decorum-__VERSION__'
const PRECACHE = __PRECACHE__
const FONT_CACHE = 'decorum-fonts'

// addAll is all-or-nothing: one 404 in PRECACHE fails the whole install, and the app is then not offline.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== FONT_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)

  // Google Fonts: cache-first. Offline without a cached font, the CSS falls back to system fonts.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (c) => {
        const hit = await c.match(req)
        if (hit) return hit
        const res = await fetch(req)
        if (res.ok || res.type === 'opaque') c.put(req, res.clone())
        return res
      }),
    )
    return
  }

  if (url.origin !== self.location.origin) return
  // App files: cache-first. A new deploy installs a new worker with a new cache; the page reloads once on update.
  // This also applies to `npm run dev` on localhost: after a rebuild, the first load still shows the old build.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit
      return fetch(req).catch(() => (req.mode === 'navigate' ? caches.match('./') : Response.error()))
    }),
  )
})
