// Bundles src/ui.ts into one self-contained page: dist/index.html.
// For the offline web app it also copies src/public/* (manifest, icons, crawler files) and writes dist/sw.js
// with a cache version hashed from the app files in dist (crawler files are left out, see NOT_APP_FILES).
// `node build.mjs --watch` rebuilds on every change and serves dist/ on http://localhost:8000.
import { context } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

const watch = process.argv.includes('--watch')

/** esbuild plugin: after each build, inline the bundle into the HTML template. */
const inlineIntoHtml = {
  name: 'inline-into-html',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length) return
      // Guard against "</script" inside string literals breaking out of the inline <script>.
      const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
      const { date, commit } = appVersion()
      const html = readFileSync('src/index.html', 'utf8')
        .replaceAll('__APP_VERSION__', date)
        .replaceAll('__APP_COMMIT__', commit)
        .replace('/*__APP__*/', () => js)
      mkdirSync('dist', { recursive: true })
      writeFileSync('dist/index.html', html)
      // dist/ is never cleaned: a file removed from src/public stays in dist locally (CI builds from scratch).
      cpSync('src/public', 'dist', { recursive: true })
      writeServiceWorker()
      console.log(`dist/index.html ${html.length} bytes`)
    })
  },
}

/**
 * Files for crawlers and link previews, not for the app. They stay out of the precache list and the cache version:
 * the app does not need them offline, a missing one (og-v2.png) must not fail the worker install, and a text edit
 * in llms.txt must not make every installed app reload.
 */
const NOT_APP_FILES = new Set(['sw.js', 'robots.txt', 'sitemap.xml', 'llms.txt', 'llms-full.txt', 'og-v2.png', 'barlow-OFL.txt'])

/**
 * The version in the page footer: the date of the last commit that changed an app file, for example "2026.12.10",
 * as a link to that commit. A commit to the README or to a crawler file keeps the version, so it does not make
 * every installed app reload. This needs the full git history: pages.yml checks out with fetch-depth 0.
 * Without git the version is "dev", and the link goes to the head of main.
 */
function appVersion() {
  try {
    const notApp = [...NOT_APP_FILES].filter((f) => f !== 'sw.js').map((f) => `:(exclude)src/public/${f}`)
    const out = execFileSync('git', ['log', '-1', '--format=%cs %h', '--', 'src', 'build.mjs', ...notApp], { encoding: 'utf8' }).trim()
    const [date, hash] = out.split(' ')
    if (date && hash) return { date: date.replaceAll('-', '.'), commit: hash }
  } catch {
    /* no git, or not a repository: a source archive */
  }
  return { date: 'dev', commit: 'main' }
}

/** Writes dist/sw.js: precache list = every app file in dist, cache version = hash of their contents. */
function writeServiceWorker() {
  const files = readdirSync('dist').filter((f) => !NOT_APP_FILES.has(f)).sort()
  const hash = createHash('sha256')
  for (const f of files) hash.update(f).update(readFileSync(`dist/${f}`))
  const precache = ['./', ...files.filter((f) => f !== 'index.html').map((f) => `./${f}`)]
  const sw = readFileSync('src/sw.js', 'utf8')
    .replaceAll('__VERSION__', hash.digest('hex').slice(0, 12))
    .replaceAll('__PRECACHE__', JSON.stringify(precache))
  writeFileSync('dist/sw.js', sw)
}

const ctx = await context({
  entryPoints: ['src/ui.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  write: false,
  // Never written (write: false), but esbuild's serve mode refuses to start without an output path.
  outfile: 'dist/app.js',
  legalComments: 'none',
  plugins: [inlineIntoHtml],
})

if (watch) {
  await ctx.watch()
  // PORT: the Claude desktop preview (.claude/launch.json) may assign another port when 8000 looks busy.
  const { port } = await ctx.serve({ servedir: 'dist', port: Number(process.env.PORT) || 8000 })
  console.log(`watching… http://localhost:${port}`)
} else {
  await ctx.rebuild()
  await ctx.dispose()
}
