# Decorum — notes for coding agents

- TypeScript, strict. No runtime dependencies: the app is one self-contained `dist/index.html`, plus the offline web-app files (`src/sw.js`, `src/public/*`: manifest, icons) that `build.mjs` copies to `dist/`.
- Deploy: every push to `main` runs `.github/workflows/pages.yml` → https://decorum.computer/.
- Dev env: nix flake + nix-direnv (`direnv allow` once). Pinned nixpkgs matches ~/projects/lantr/vela.
- `npm run check` must pass before committing (typecheck, vitest, build).
- Keep the model (`buhlmann.ts`, `planner.ts`) free of DOM code; UI lives only in `ui.ts` / `index.html`.
- Units: bar, metres, minutes, litres (surface). O₂ in the UI/state is a percentage, in the model a fraction.
- Imperial is display only: `units.ts` converts at the screen. The model, the saved state and the plan link stay metric; the 3 m stop grid is shown as 10 ft.
- Any change to deco or gas logic needs a test in `test/` with a reference number and where it came from.
- UI text is English. Mobile first: cylinders use pointer events with `touch-action: none`.
- Commits: conventional style (feat:, fix:, refactor:, test:, docs:, chore:), no AI attribution lines.

## Ideas backlog
- OOG scenario: buddy breathes one of your cylinders until their deco gas.
- Trimix (He compartments), real-gas (Z-factor) volumes.
- Export/import of plans as files.
