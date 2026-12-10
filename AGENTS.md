# Decorum — notes for coding agents

- TypeScript, strict. No runtime dependencies: the app is one self-contained `dist/index.html`, plus the offline web-app files (`src/sw.js`, `src/public/*`: manifest, icons, fonts) that `build.mjs` copies to `dist/`.
- One exception to "no runtime dependencies": the Umami script tag in `src/index.html` counts visits. Keep `data-exclude-hash="true"` on it: the part of the address after `#` is the plan, and it must not be sent. The page must work when the script does not load (offline, ad blocker).
- Deploy: every push to `main` runs `.github/workflows/pages.yml` → https://decorum.computer/.
- The version in the page footer is the date of the last commit that changed an app file. `build.mjs` reads it from git, so `pages.yml` checks out with `fetch-depth: 0`. Do not remove that line.
- Dev env: nix flake + nix-direnv (`direnv allow` once). Pinned nixpkgs matches ~/projects/lantr/vela.
- `npm run check` must pass before committing (typecheck, vitest, build).
- Keep the model (`buhlmann.ts`, `planner.ts`) free of DOM code; UI lives only in `ui.ts` / `index.html`.
- Units: bar, metres, minutes, litres (surface). O₂ in the UI/state is a percentage, in the model a fraction.
- Imperial is display only: `units.ts` converts at the screen. The model, the saved state and the plan link stay metric; the 3 m stop grid is shown as 10 ft.
- Any change to deco or gas logic needs a test in `test/` with a reference number and where it came from.
- Keep `README.md` up to date in the same commit: a change to the algorithm, an input, an output, a scenario, a limit, a control or the file layout changes the README too. `src/public/llms.txt` and `llms-full.txt` carry the same description for crawlers; update them with it.
- The social card is `assets/og.svg` → `src/public/og-v2.png`. After a change to the card, give the PNG a new file name (platforms cache the old one) and update the `og:image`, `twitter:image` and JSON-LD `image` tags and `NOT_APP_FILES` in `build.mjs`.
- `DECISIONS.md` holds the decision records (ADR style): the reference planner (Subsurface), the GF rule, the test layers. A new decision of that kind gets a record there, with its sources. Do not state a number about another planner that was not measured.
- A change to the deco logic that moves runtimes: update the limits in `test/oracle.test.ts` and the tables in `DECISIONS.md` in the same commit. The Subsurface study runs by hand (`scripts/oracle/`, Docker); `npm run check` uses only the committed sample.
- UI text is English. Mobile first: cylinders use pointer events with `touch-action: none`.
- Commits: conventional style (feat:, fix:, refactor:, test:, docs:, chore:), no AI attribution lines.

## Ideas backlog
- OOG scenario: buddy breathes one of your cylinders until their deco gas.
- Trimix (He compartments), real-gas (Z-factor) volumes.
- Export/import of plans as files.
