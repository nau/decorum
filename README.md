# Decorum

**https://decorum.computer/** – a free, open-source dive gas planner for sidemount and stage cylinders
(scuba, technical diving). It gives the max bottom time, the turn pressure of each cylinder and the deco schedule,
with lost-gas failure scenarios. Bühlmann ZHL-16C with gradient factors, air and nitrox. One static page.
It works offline as an installable web app.

## The question it answers

A deco planner gives the stops for one profile. A dive computer shows the time to surface (TTS). Decorum answers a
different question:

**What is the longest bottom time at this depth such that every cylinder I still have reaches the surface with at
least the reserve – in the normal plan and after a gas failure?**

In sidemount and with stages, each cylinder is a separate gas supply. A reserve in the total gas does not help when
the lost cylinder held most of it. Decorum checks the reserve in each cylinder, in each scenario.

Use the result as the limits of the dive: leave the bottom at the max bottom time, or when a bottom-gas cylinder
falls to its turn pressure, whichever comes first.

## Inputs

- Depth: 10–70 m.
- Up to 4 cylinders. Each has a type (3 L to 15 L, AL40, AL63, AL80), a mix (O₂ 21–100 %), a fill pressure and an
  on/off state.
- Reserve for each cylinder, GF Low / GF High, RMV (bottom, deco, stressed), problem-solving time.
- Descent rate, ascent rate to the first stop, ascent rate between stops.
- ppO₂ limits (bottom, deco), last stop (3 m or 6 m), gas switch stop, double failure on/off.
- Units: metric or imperial. Imperial is display only; the calculation, the saved state and the plan link are metric.

The role of a cylinder is not an input. A cylinder is bottom gas if its ppO₂ at the planned depth is within the
bottom limit. All other active cylinders are deco gas.

## Outputs

- Max bottom time (it includes the descent), TTS and runtime at the turn.
- Turn pressure of each bottom-gas cylinder.
- The limiting factor: the first scenario that breaks the reserve one minute later, and the cylinder that breaks it.
- Gas margin graph: pressure above the reserve in the worst cylinder against bottom time, one line for each scenario.
- For a chosen bottom time: the deco schedule, CNS % and OTU, and the surface pressure of each cylinder in each
  scenario.
- Dive profile graph with GF99 and SurfGF.
- Wet-notes text to copy, and a plan link (cylinders and settings after the `#` of the URL).

## Scenarios

| Scenario | What happens |
|---|---|
| Normal | No failure. |
| Lost deco gas | Each deco cylinder in turn is unavailable for the whole ascent. |
| Lost bottom gas | Each bottom-gas cylinder in turn is lost at the end of the bottom phase. Its contents are gone. The diver spends the problem-solving minutes at depth on the stressed RMV, then ascends. |
| Double failure (optional) | One deco cylinder and one bottom-gas cylinder. |

With only one bottom-gas cylinder there is no redundancy. Decorum shows a warning and has no loss scenario for it.

## Algorithm

1. **Descent and bottom.** The diver breathes all bottom-gas cylinders evenly: the same pressure drop in each, as in
   sidemount. Tissues load with the leanest bottom mix.
2. **Tissue model.** Bühlmann ZHL-16C for nitrogen: 16 compartments, compartment 1b, standard a/b coefficients. The
   Schreiner equation integrates each descent, ascent and stop. Water vapour 0.0627 bar, surface pressure
   1.01325 bar, salt water 1030 kg/m³.
3. **Gradient factors.** The ascent to the first stop uses GF Low. From the first stop, the GF goes linearly from
   GF Low at the first stop to GF High at the surface (Erik Baker's rule). Stops are on a 3 m grid, in whole minutes.
   The diver leaves a stop when the next stop, or the surface, is within the GF ceiling.
4. **Gas switches.** At each depth the diver breathes the richest available mix that is allowed there. A mix is
   allowed from its switch depth: its MOD at the deco ppO₂ limit, rounded down to the 3 m grid with a 0.3 m
   tolerance. This puts oxygen at 6 m. An optional switch stop follows each switch.
5. **Gas use.** Surface RMV × mean ambient pressure of the segment × minutes. The gas comes from all available
   cylinders with that mix, with the same pressure drop in each. Litres = water volume × bar (ideal gas).
6. **Search.** Decorum runs each scenario for each bottom time, minute by minute, up to 180 min. The margin of a
   scenario is the lowest "surface pressure − reserve" of the cylinders still available. The max bottom time is the
   last minute before the first minute at which a scenario has a negative margin.
7. **Oxygen exposure.** CNS % from the NOAA single-exposure limits (interpolated), and OTU.

`src/public/llms-full.txt` has the same description with all ranges and defaults.

## Checked against

- The tissue maths agree with [DecoTengu](https://github.com/wrobell/decotengu) to 1e-9 bar.
- The ZHL-16C coefficients, the water vapour pressure and the GF99 / SurfGF formulas are the same as in
  [Subsurface](https://github.com/subsurface/subsurface) and [GasPlanner](https://github.com/jirkapok/GasPlanner).
- The tests include reference plans from GasPlanner and the 16 min no-stop limit at 30 m on air (GF 100/100).

One difference is known. Decorum uses Baker's GF rule with GF Low at the first stop. GasPlanner uses a stricter rule
for each compartment, so its plans are longer (Subsurface was not measured):

| Dive | Decorum runtime is shorter than GasPlanner by |
|---|---|
| GF 100/100 | 0.7 min at most |
| GF 40/85 with a deco gas | 0.6 min (median), 5.6 min at most (60 m / 30 min, air + O₂: 105 min against 110.6 min) |
| GF 40/85, air only | 7.6 min at most |
| GF 30/70, air only | 21.6 min at most (60 m / 30 min: 328 min against 349.6 min) |

## Limits

- Not modelled: helium (trimix), CCR, altitude, fresh water, repetitive dives, gas sharing with an out-of-gas buddy.
- Ideal gas: above about 230 bar a cylinder holds less gas than the planner assumes.
- Open water with a direct ascent. Decorum has no penetration, cave or overhead rules.
- Decorum is a gas-planning check. It does not replace training, a dive computer or a second planner. Compare the
  deco schedule with Subsurface, MultiDeco or the planner of your dive computer. Use it at your own risk.

## Use it on a phone

Open https://decorum.computer/ and add it to the home screen:

- iPhone (Safari): Share → Add to Home Screen.
- Android (Chrome): menu → Install app.

After the first visit it works offline: a service worker caches the page. The app gets a new version the next time
it opens with a network.

Controls: the − / + buttons at the depth (hold to repeat). On a cylinder: swipe ↕ for O₂ %, swipe ↔ for the cylinder
type, tap for on/off. Keyboard on a cylinder: ↑/↓, ←/→, Enter.

## Development

```sh
npm install
npm run dev     # rebuild on change, serves http://localhost:8000
npm run check   # typecheck + tests + build → dist/
```

The dev environment is a nix flake with nix-direnv (`direnv allow` once). There are no runtime dependencies.
The build makes one self-contained `dist/index.html`, plus the service worker and the static files.
Each push to `main` deploys to GitHub Pages.

| File | Role |
|---|---|
| `src/buhlmann.ts` | ZHL-16C + GF tissue model (nitrogen only), Schreiner segments, ceilings, GF99 / SurfGF |
| `src/planner.ts` | Cylinders, scenarios, ascent with the GF line and gas switches, gas use, the solver |
| `src/units.ts` | Metric / imperial conversion for display |
| `src/share.ts` | Plan link: state to and from the URL hash |
| `src/install.ts` | Install hint for Safari on iPhone and iPad |
| `src/ui.ts` | Rendering, gestures, settings, graphs, persistence (localStorage) |
| `src/index.html` | Template and styles; the bundle is inlined at `/*__APP__*/` |
| `src/sw.js` | Service worker for offline use |
| `src/public/` | Static files copied to `dist/`: manifest, icons, social card, `robots.txt`, `sitemap.xml`, `llms.txt`, `llms-full.txt` |
| `assets/` | Sources of the logo and the social card (`og.svg`) |
| `test/` | Model checks with reference numbers (`planner.test.ts`), units, plan link, install hint, FAQ copies |

A change to the deco or gas logic needs a test with a reference number and its source.

## License

Apache License 2.0, see [LICENSE](LICENSE).
