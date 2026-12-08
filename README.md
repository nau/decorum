# Decorum

**https://decorum.computer/** – a free dive gas planner for sidemount and stage cylinders (scuba, technical diving):
max bottom time, turn pressure and deco schedule with lost-gas failure scenarios. Bühlmann ZHL-16C + gradient factors,
air and nitrox. One static page, works offline as an installable web app (PWA).

It answers the question regular deco planners don't: **what is the longest bottom time at depth D such that,
in the normal plan and in every failure scenario, every cylinder I still have surfaces with at least the reserve?**
Output: max bottom time, TTS at turn, turn pressure per bottom-gas cylinder, the limiting scenario, the deco schedule
and a wet-notes summary.

Scenarios: normal · lost deco gas (each deco cylinder) · lost bottom-gas cylinder at the end of the bottom phase
(+ problem-solving time on a stressed RMV) · optional double failure.

## Usage

```sh
npm install
npm run dev     # rebuild on change, serves http://localhost:8000
npm run check   # typecheck + tests + build → dist/index.html (single self-contained page)
```

Gestures on a cylinder: swipe ↕ O₂ %, swipe ↔ cylinder type, tap on/off. Keyboard: ↑/↓, ←/→, Enter.

## Layout

| File | Role |
|---|---|
| `src/buhlmann.ts` | ZHL-16C + GF tissue model (nitrogen only), Schreiner segments, ceilings, GF99/SurfGF |
| `src/planner.ts` | Cylinders, scenarios, ascent with GF slope and gas switches, envelope solver |
| `src/ui.ts` | Rendering, gestures, settings, persistence (localStorage) |
| `src/index.html` | Template; the bundle is inlined at `/*__APP__*/` |
| `src/public/` | Static files copied to `dist/`: manifest, icons, `robots.txt`, `sitemap.xml`, `llms.txt`, `llms-full.txt` |
| `test/planner.test.ts` | Sanity checks (NDL, reference Rosalie Moller numbers) |

## Model limits

ZHL-16C + GF, open-circuit nitrox only (no helium), ideal gas, 1030 kg/m³ water. A gas-plan check, not a
certified planner. Cross-check with Subsurface / MultiDeco / your computer's planner.

## Use it on a phone

Open https://decorum.computer/ and add it to the home screen:

- iPhone (Safari): Share → Add to Home Screen.
- Android (Chrome): menu → Install app.

After the first visit it works offline: a service worker caches the page. A new deploy is picked up the next time the app opens with a network.

## License

Apache License 2.0, see [LICENSE](LICENSE).
