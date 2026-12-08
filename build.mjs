// Bundles src/ui.ts into one self-contained page: dist/index.html.
// `node build.mjs --watch` rebuilds on every change and serves dist/ on http://localhost:8000.
import { context } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const watch = process.argv.includes('--watch')

/** esbuild plugin: after each build, inline the bundle into the HTML template. */
const inlineIntoHtml = {
  name: 'inline-into-html',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length) return
      // Guard against "</script" inside string literals breaking out of the inline <script>.
      const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
      const html = readFileSync('src/index.html', 'utf8').replace('/*__APP__*/', () => js)
      mkdirSync('dist', { recursive: true })
      writeFileSync('dist/index.html', html)
      console.log(`dist/index.html ${html.length} bytes`)
    })
  },
}

const ctx = await context({
  entryPoints: ['src/ui.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  write: false,
  legalComments: 'none',
  plugins: [inlineIntoHtml],
})

if (watch) {
  await ctx.watch()
  const { port } = await ctx.serve({ servedir: 'dist', port: 8000 })
  console.log(`watching… http://localhost:${port}`)
} else {
  await ctx.rebuild()
  await ctx.dispose()
}
