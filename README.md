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
- Warning for a fill above the working pressure of the cylinder type.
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
3. **Gradient factors.** GF Low applies at the GF Low ceiling at the start of the ascent, and not shallower than
   1 bar below the surface (about 10 m). For each compartment the limit goes in a straight line from GF Low at
   that depth to GF High at the surface. This is the rule of Subsurface. Stops are on a 3 m grid, in whole minutes.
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

- The reference planner is [Subsurface](https://github.com/subsurface/subsurface). [DECISIONS.md](DECISIONS.md)
  says why, and how the comparison runs.
- The ZHL-16C coefficients, the water vapour pressure and the GF99 / SurfGF formulas are the same as in Subsurface.
- Decorum was compared with Subsurface 6.0.5504 on 185,328 dives: 30–70 m, bottom time 10–60 min, GF Low 35–60,
  GF High 70–95, air with one deco gas (O₂ 22–100 %) or none, last stop 3 m and 6 m.

Decorum uses the GF rule of Subsurface, so the two plans are close. Decorum makes each stop a whole number of
minutes, so its plan is usually a little longer:

| Subsurface runtime | Decorum − Subsurface, median | 90 % of the dives | Within 1 min | Within 3 min |
|---|---|---|---|---|
| under 60 min | 0.0 min | −0.8 … +0.8 min | 98 % | 100 % |
| 60–120 min | +0.2 min | −0.7 … +1.2 min | 89 % | 100 % |
| 120–240 min | +0.8 min | −0.5 … +2.2 min | 67 % | 99 % |
| 240 min and more | +2.3 min | +0.1 … +12.5 min | 20 % | 61 % |

The table is for the usual gases: no deco gas, EAN50, EAN80 or oxygen (28,188 dives). The dives of 4 hours and
more are air dives with hours at the last stop.

The first stop of Decorum is at the same depth as in Subsurface in 99 % of the dives. Where it is shallower (1 %),
the first stop of Subsurface is shorter than 1 min.

The same dives also compare the stops, the gas, CNS and OTU (all mixes, 184,429 dives):

- Stops: the same stop depths in 98–99 % of the dives. Under 60 min, each stop is within 1.7 min of Subsurface.
- Gas, as litres at the surface with a SAC of 20 L/min: the same on the descent and the bottom (within 0.1 %).
  On the ascent, under 60 min, Decorum plans from 68 L less to 88 L more than Subsurface; for 1–2 hours, from
  81 L less to 153 L more. 68 L is 6 bar in an AL80.
- OTU: within 5 units. CNS: Decorum is usually higher, by 0.6 points (median) under 60 min and by up to 14
  points, because the two planners read the NOAA table in different ways.
- A second set of 1,840 dives has nitrox on the bottom, two deco gases, a switch stop, a ppO₂ limit of 1.5 bar
  and the ascent rates of the page. With 3 m/min as the slow rate, Decorum is up to 3.5 min shorter than
  Subsurface: Subsurface starts the slow rate at half of the mean depth, Decorum at the first stop.
  With the settings that the page starts with (3 m/min between stops, 1 min at a gas switch), Decorum is at most
  3.2 min shorter and plans at most 172 L less ascent gas, which is about 16 bar in an AL80.
- Only a shorter plan can hide gas. On the 185,328 dives, with a runtime under 2 hours, a Decorum plan is at most
  1.8 min shorter than the Subsurface plan.

On eight dives entered in the Deco Planner of a Shearwater Perdix, Decorum is within 2 min of the Perdix: 1 min
shorter on average. Until 2026-12-09 Decorum used Baker's rule with GF Low at the first stop.
[DECISIONS.md](DECISIONS.md), ADR 2, has both measurements and the reason for the change.

## Limits

- No gas density warning. Air is above 5.2 g/L below 30 m and above 6.2 g/L below 38 m; calculate the density of your
  gas yourself.
- Not modelled: helium (trimix), CCR, altitude, fresh water, repetitive dives, gas sharing with an out-of-gas buddy.
- Ideal gas: above about 230 bar a cylinder holds less gas than the planner assumes.
- Open water with a direct ascent. Decorum has no penetration, cave or overhead rules.
- The page states this scope in one line below the settings.
- Decorum is a gas-planning check. It does not replace training, a dive computer or a second planner. Compare the
  deco schedule with Subsurface, MultiDeco or the planner of your dive computer. Use it at your own risk.

## Use it on a phone

Open https://decorum.computer/ and add it to the home screen:

- iPhone (Safari): Share → Add to Home Screen.
- Android (Chrome): menu → Install app.

After the first visit it works offline: a service worker caches the page. The app gets a new version the next time
it opens with a network.

The foot of the page shows the version: the date of the last commit that changed the app, for example `2026.12.10`.
The date is a link to that commit. "Report a problem" opens a new GitHub issue with the version and the plan link filled in.

Controls: the − / + buttons at the depth (hold to repeat). On a cylinder: swipe ↕ for O₂ %, swipe ↔ or press the ‹ › arrows beside it for the cylinder
type, tap for on/off. Keyboard on a cylinder: ↑/↓, ←/→, Enter.

Keyboard shortcuts: `−` / `+` for the depth, `U` for the units, `L` for the last stop, `1`–`4` to go to a
cylinder, `?` for the list of keys. They do nothing while the focus is in a text field.

## Privacy

The plan stays on the device: in the browser storage and in the plan link, after the `#`. No account, no cookies.

The page counts visits with [Umami](https://umami.is/) (open source, no cookies). Umami gets the page address
without the part after `#`, the referrer, the page title, the screen size, the language and the browser. It also gets
one event, `plan-changed`, at the first change of the plan after the page opens. It does not get the plan.
An ad blocker stops the count. Use without a network is not counted.

The Umami script is the only file that the page loads from another server. The fonts come from the site itself.

"Report a problem" opens the new-issue page of GitHub with the version and the plan link in its address. GitHub gets
them at the click. The issue is public only after you submit it.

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
| `src/public/` | Static files copied to `dist/`: manifest, icons, fonts (Barlow, SIL Open Font License in `barlow-OFL.txt`), social card, `robots.txt`, `sitemap.xml`, `llms.txt`, `llms-full.txt` |
| `assets/` | Sources of the logo and the social card (`og.svg`) |
| `test/` | Model checks with reference numbers (`planner.test.ts`), Subsurface sample of runtime, stops, gas, CNS and OTU (`oracle.test.ts`), property tests (`properties.test.ts`), units, plan link, install hint, FAQ copies |
| `scripts/oracle/` | The comparison grid, the Subsurface driver (built with nix in Docker) and the statistics |
| `DECISIONS.md` | Decision records: reference planner, GF rule, test layers |

A change to the deco or gas logic needs a test with a reference number and its source. If it moves the runtimes,
the stops, the gas, CNS or OTU, update the limits in `test/oracle.test.ts` and the tables in `DECISIONS.md` in
the same commit.

## License

Apache License 2.0, see [LICENSE](LICENSE).
