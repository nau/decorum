# Decisions

Architecture decision records for Decorum. Each record has a status, the context, the options, the decision and
its consequences. Add a new record for a new decision; do not rewrite an accepted one, replace it.

| # | Decision | Status |
|---|---|---|
| 1 | [Subsurface is the reference planner](#adr-1-subsurface-is-the-reference-planner) | Accepted, 2026-12-09 |
| 2 | [Gradient factor rule: Baker, GF Low at the first stop](#adr-2-gradient-factor-rule) | Open, 2026-12-09 |
| 3 | [Tests of the deco model: a sample of the grid and property tests](#adr-3-tests-of-the-deco-model) | Accepted, 2026-12-09 |

---

## ADR 1: Subsurface is the reference planner

**Status:** accepted, 2026-12-09.

### Context

Decorum computes decompression with Bühlmann ZHL-16C and gradient factors. A technical diver compares a new
planner with the planner or the dive computer that they already trust. A difference without an explanation is a
reason not to use Decorum. So the deco schedule needs a reference, and the tests need numbers from it.

The first comparison (2026-12-09, 600 dives) used GasPlanner and DecoTengu, because both run from a script.
That choice was convenience, not authority:

- GasPlanner is a project of one main author (61 stars, since 2018). Its GF class is named
  `SubSurfaceGradientFactors`: it is a port of the Subsurface rule, not an independent source.
- Nobody plans dives with DecoTengu. Its stop rules are its own (a stop is at least 1 min).

There is no single correct schedule. Planners with the same model differ, because the model leaves choices open:
where GF Low applies, how stops are rounded, how the ascent between stops is counted.

- Subsurface mailing list, 2016-12-14: 150 ft for 30 min, EAN80, GF 50/80. Subsurface 62–64 min, MultiDeco
  60 min, PastoDeco 59 min. Robert Helling, the author of the Subsurface planner, names the cause: rounding, and
  the depth at which GF Low applies.
- arXiv:2612.05016 audits four open-source codes (dive-deco, OSTC4 firmware, hwOS firmware, Subsurface) on 720 air
  dives. Each code anchors GF Low in a different way, and each code leaves its own GF line in some dives
  (Subsurface in 64 of 720, from the rounding of the tolerated pressure to whole millibars).

### Options

| Planner | Standing | Can a script run it? |
|---|---|---|
| MultiDeco | The usual planner of technical divers. Closed source, paid. | No. Manual entry only. |
| Shearwater (Perdix, Petrel) | The dive computer that most technical divers carry. Closed source. | No. Manual entry only. |
| Subsurface | Open source (GPL-2.0), since 2011, started by Linus Torvalds, maintained by Dirk Hohndel. Planner by Robert Helling. | Yes, with a driver built in its source tree. |
| OSTC4 and hwOS firmware | Open source, runs in real dive computers. | Yes, but it is firmware with a dive-mode interface. |
| GasPlanner | One main author. A port of the Subsurface rule. | Yes. |
| DecoTengu | A library. Not used to plan dives. | Yes. |

### Decision

1. **Subsurface is the reference for automatic tests.** It is the only established planner that a script can
   run, and its authors answer questions about it in public.
2. **A Shearwater dive computer is the reference for manual checks.** It is what the diver follows in the water.
   A check is a short list of dives that a person enters in the planner of the computer.
3. **GasPlanner and DecoTengu are not references.** The earlier fixtures and scripts are not in the repository.
   Some older tests in `test/planner.test.ts` keep their source notes from GasPlanner.
4. MultiDeco is a possible manual check. Nobody on the project owns it at this time.

### How the Subsurface oracle works

- `flake.nix` has the package `subsurface-oracle` (Linux only). It takes Subsurface from nixpkgs, version
  6.0.5504, commit `28ad7132`, and adds `scripts/oracle/subsurface/oracle.cpp` as one more test of the Subsurface
  tree. The driver calls `plan()` in the way `tests/testplan.cpp` does. It is GPL-2.0 code that is built inside
  Subsurface; Decorum does not link it.
- `scripts/oracle/subsurface/run.sh <cases> <out>` builds the package in a Linux container (Docker) and runs it.
  nixpkgs has no Subsurface for macOS, because it needs `bluez`.
- The driver was checked against Subsurface itself: for the dive of `TestPlan::testMetric` (79 m for 30 min,
  Tx15/45, EAN36 and oxygen) it gives 6,540 s, the 109 min that the Subsurface test expects.
- Not done: a check of the driver against the Subsurface desktop application by hand.

### Consequences

- Statements about other planners in the app, the README and `llms-full.txt` name Subsurface and the version, and
  give numbers that were measured.
- A new Subsurface version in nixpkgs can change the numbers. The fixture names the commit.
- Subsurface is one opinion. ADR 2 does not follow from "Subsurface does it".

### References

- Subsurface: https://github.com/subsurface/subsurface – `core/deco.cpp`, `core/planner.cpp`, `tests/testplan.cpp`
- "Problem with Dive Planner deco calcs?", Subsurface mailing list, 2016-12-14:
  https://groups.google.com/g/subsurface-divelog/c/55HHPkb2D4c
- "Do dive planners keep their own gradient factors? An audit of four open-source decompression codes with
  Lean-proved endpoint theorems", arXiv:2612.05016: https://arxiv.org/abs/2612.05016
- GasPlanner: https://github.com/jirkapok/GasPlanner
- R. Helling, "NDL and Gradient Factors", The Theoretical Diver, 2019:
  https://thetheoreticaldiver.org/wordpress/index.php/2019/01/18/ndl-and-gradient-factors/
- "Multi Deco vs Baltic – Matching and use", ScubaBoard:
  https://scubaboard.com/community/threads/multi-deco-vs-baltic-matching-and-use.593059/
- "Same Dive, Different Stops", Dive Kit (a vendor of a planner): https://divekit.app/blog/same-dive-different-stops/
- heinrichs weikamp forum, "Gradient Factors", 2020: https://forum.heinrichsweikamp.com/viewtopic.php?f=6&t=22131

---

## ADR 2: Gradient factor rule

**Status:** open, 2026-12-09. The run times of a Shearwater Perdix are measured and do not decide the rule.
The stop list of dive 2 leans to Subsurface but is inside the rounding. Decorum keeps the rule below until
the decision is made.

### Context

Erik Baker's gradient factors scale the Bühlmann limit: GF Low at the start of the decompression, GF High at the
surface, a straight line between them. The articles do not fix every detail, so each planner has its own rule.

| Code | Where GF Low applies |
|---|---|
| Decorum | At the first stop on the 3 m grid. One line for all compartments. Before the first stop, each 3 m step is checked with GF Low. |
| OSTC4 firmware | At the first stop of the plan. |
| hwOS firmware | At the deepest stop found so far; the anchor moves when a deeper stop appears. |
| Subsurface | At the deepest ceiling of the dive. The tolerated pressure is interpolated for each compartment. |
| GasPlanner | The Subsurface rule. |

The rule of Decorum is the rule of Baker's articles, and OSTC4 does the same.

### Measurement

Decorum against Subsurface 6.0.5504 on 185,328 dives (`scripts/oracle/grid.ts`), 2026-12-09:

- Depth 30–70 m by 5. Bottom time 10–60 min by 5, the descent included. GF Low 35–60 by 5. GF High 70–95 by 5.
- Bottom gas air. Deco gas O₂ 21–40 % by 1 and 50–100 % by 10; 21 % is no deco gas. Last stop 3 m and 6 m.
- Both planners: salt water, descent 18 m/min, each ascent 9 m/min, no stop at a gas switch, no safety stop.
- 184,503 dives compared. For 825 dives Decorum gives no plan: a stop at 6 m on air, or on a mix of up to 28 %,
  is longer than 10 hours. Subsurface plans these dives.
- The switch depth of the deco gas is the same in both planners for every dive.

Difference = Decorum runtime − Subsurface runtime, in minutes. Negative: the Decorum plan is shorter.

| Subsurface runtime | Dives | Median | 5 % | 95 % | Min | Max | Within 1 min | Within 3 min |
|---|---|---|---|---|---|---|---|---|
| under 60 min | 52,496 | 0.0 | −0.9 | +1.0 | −3.9 | +1.9 | 95 % | 100 % |
| 60–120 min | 49,385 | −0.5 | −3.0 | +0.7 | −9.1 | +2.1 | 70 % | 95 % |
| 120–240 min | 54,085 | −1.7 | −7.3 | +0.6 | −19.6 | +3.6 | 34 % | 71 % |
| 240 min and more | 28,537 | −4.9 | −18.7 | +0.9 | −78.9 | +30.9 | 13 % | 33 % |

| GF Low | Median | 5 % | 95 % | Within 3 min |
|---|---|---|---|---|
| 35 | −1.9 | −14.5 | +0.7 | 62 % |
| 40 | −1.3 | −11.7 | +0.7 | 69 % |
| 45 | −0.8 | −8.5 | +0.7 | 78 % |
| 50 | −0.5 | −6.1 | +0.7 | 85 % |
| 55 | −0.3 | −4.5 | +0.9 | 90 % |
| 60 | −0.1 | −3.1 | +1.1 | 94 % |

Mixes of 22–40 % are 73 % of the grid, and divers do not carry them as deco gas. The same table for the usual
gases alone (no deco gas, EAN50, EAN80, oxygen; 28,203 dives) shows a larger difference. These are the numbers
that the page and the README state:

| Subsurface runtime | Dives | Median | 5 % | 95 % | Min | Max | Within 1 min | Within 3 min |
|---|---|---|---|---|---|---|---|---|
| under 60 min | 8,822 | 0.0 | −1.5 | +1.0 | −3.6 | +1.7 | 89 % | 100 % |
| 60–120 min | 8,182 | −1.0 | −4.2 | +0.6 | −9.1 | +2.0 | 50 % | 87 % |
| 120–240 min | 7,747 | −3.3 | −10.2 | +0.2 | −19.6 | +3.5 | 19 % | 46 % |
| 240 min and more | 3,452 | −8.6 | −25.9 | 0.0 | −78.9 | +30.9 | 5 % | 16 % |

| Deco gas | Median | 5 % | 95 % | Within 3 min |
|---|---|---|---|---|
| none (air only) | −1.3 | −18.1 | +0.9 | 65 % |
| EAN50 | −0.2 | −5.5 | +0.8 | 88 % |
| EAN80 | −1.4 | −10.6 | +0.7 | 68 % |
| oxygen | −1.9 | −12.5 | +0.6 | 62 % |

Control: 1,584 dives with GF Low = GF High (70/70 and 85/85), usual gases. The GF line is flat, so the place of
GF Low cannot matter. 1,563 dives compared:

| Subsurface runtime | Dives | Median | 5 % | 95 % | Min | Max | Within 1 min | Within 3 min |
|---|---|---|---|---|---|---|---|---|
| under 60 min | 500 | 0.0 | −0.7 | +0.8 | −1.0 | +1.5 | 99 % | 100 % |
| 60–120 min | 476 | +0.3 | −0.6 | +1.2 | −1.3 | +2.1 | 91 % | 100 % |
| 120–240 min | 428 | +0.8 | −0.3 | +2.1 | −0.8 | +3.8 | 67 % | 99 % |
| 240 min and more | 159 | +2.5 | +0.1 | +16.0 | −0.7 | +46.9 | 23 % | 57 % |

- As a share of the Subsurface ascent time (all mixes): median −1.1 %; 90 % of the dives are between −5.5 % and +2.8 %.
- First stop (all mixes): the same depth in 142,228 dives (77 %), Decorum deeper in 42,269 (23 %), Decorum
  shallower in 6.
- The largest differences (−79 min, +31 min) are air dives with 9–10 hours at 6 m. There the tissue is close to
  the limit for hours, and a small change of the limit moves the end of the stop by tens of minutes.

What the numbers say:

1. With the usual gases and a runtime under 2 hours, Decorum and Subsurface agree within 3 min in 87–100 % of
   the dives. Under 60 min they agree within 1 min in 89 %.
2. The GF Low rule is the cause, not the tissue model. The difference grows as GF Low goes down, and in the
   control run it almost disappears: Decorum is then 0.0–0.8 min longer (median) for a runtime under 4 hours.
3. Decorum is usually the shorter plan. A shorter plan needs less gas, so the gas limits of Decorum are slightly
   less conservative than a plan from Subsurface.

Eight dives for the manual check. The Shearwater manuals give the rates of the Deco Planner: descent 18 m/min,
ascent 10 m/min; deco gas up to ppO₂ 1.61; the last stop from the settings. The planner counts the tissue loading
of recent dives, so the check needs a computer with clear tissues. The manuals found do not say whether the bottom
time includes the descent; the two planners here assume that it does.

| # | Dive | GF | Last stop | Decorum | Subsurface | Perdix runtime | Perdix deco | Decorum − Perdix | Subsurface − Perdix |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 30 m, 40 min, air | 40/85 | 3 m | 75.0 | 75.3 | 76 | 36 | −1.0 | −0.7 |
| 2 | 40 m, 25 min, air | 40/85 | 3 m | 58.0 | 59.3 | 61 | 36 | −3.0 | −1.7 |
| 3 | 40 m, 25 min, air + EAN50 | 40/85 | 3 m | 45.0 | 45.3 | 47 | 22 | −2.0 | −1.7 |
| 4 | 45 m, 25 min, air + O₂ | 40/85 | 6 m | 52.5 | 54.6 | 53 | 28 | −0.5 | +1.6 |
| 5 | 45 m, 30 min, air + EAN50 | 30/70 | 3 m | 76.5 | 76.3 | 78 | 48 | −1.5 | −1.7 |
| 6 | 50 m, 20 min, air + EAN50 + O₂ | 40/85 | 6 m | 39.0 | 39.6 | 40 | 20 | −1.0 | −0.4 |
| 7 | 60 m, 20 min, air + EAN50 + O₂ | 30/70 | 6 m | 57.0 | 58.6 | 59 | 39 | −2.0 | −0.4 |
| 8 | 30 m, 60 min, EAN32 + O₂ | 50/80 | 6 m | 80.0 | 79.6 | 81 | 21 | −1.0 | −1.4 |

Runtime in minutes. Subsurface holds rates as whole mm/s, so its ascent here is 167 mm/s (10.02 m/min).
Decorum and Subsurface ran with the rates of the Deco Planner, deco ppO₂ 1.6, salt water and no switch stop.

The Perdix numbers are from the Deco Planner of the unit, read and entered by hand on 2026-12-09. The Perdix shows
whole minutes. Not recorded: the firmware version, the salinity setting, and whether the tissues were clear.

What the Perdix numbers say:

1. In all 8 dives the Perdix runtime is the bottom time plus its deco time. This agrees with a bottom time that
   includes the descent. It is not a proof.
2. Decorum is shorter than the Perdix in all 8 dives: 0.5–3.0 min, mean 1.5 min. The largest difference is dive 2:
   3 min of a 36 min ascent. A shorter plan needs less gas, so this is the optimistic side for a gas planner.
3. Subsurface is shorter than the Perdix in 7 of 8 dives. Its mean distance is 1.2 min, against 1.5 min for
   Decorum. That is not clearly closer.
4. Both planners are below the Perdix in 15 of 16 comparisons. An offset that both planners have is not an effect
   of the GF Low rule. Its cause is not known; the whole-minute display and the settings of the unit are possible.
5. Decorum and Subsurface differ by more than 1 min, the resolution of the Perdix, only in dives 2, 4 and 7. In
   dives 2 and 7 the Perdix is nearer to Subsurface; in dive 4 it is nearer to Decorum.

The runtime cannot decide the rule. The two rules differ in the depth of the first stop and in the minutes of the
deep stops, so the stop lists of dives 2, 4 and 7 are the next measurement.

The stop list of dive 2 (40 m, 25 min, air, GF 40/85, last stop 3 m; the unit is set to salt water), in minutes:

| Stop | Decorum | Subsurface | Perdix |
|---|---|---|---|
| 15 m | 1 | 1.5 | 2 |
| 12 m | 2 | 2.7 | 3 |
| 9 m | 3 | 3.7 | 4 |
| 6 m | 7 | 6.7 | 6 |
| 3 m | 16 | 15.7 | 18 |
| Sum | 29 | 30.3 | 33 |

1. The first stop is at 15 m in all three, so this dive does not separate the rules by the first stop.
2. The Perdix stops at 15, 12 and 9 m are 1 min longer than those of Decorum, and 0.3–0.5 min longer than those
   of Subsurface. With whole minutes on the Perdix, that is nearer to Subsurface, but it is inside the rounding.
3. The 3 m stop of the Perdix is 2 min longer than in both planners. This is where the offset that both planners
   have comes from. The GF Low rule does not explain it.
4. The Perdix stops sum to 33 min and its deco time is 36 min. The ascent from 40 m takes 4 min at 10 m/min, so
   the stop minutes of the Perdix seem to include a part of the travel. Decorum and Subsurface count the travel
   apart from the stops.

One dive at whole minutes still does not decide the rule. What it adds: the deep stops lean to Subsurface, and
the larger part of the difference to the Perdix is at the last stop, in both planners.

### Options

1. **Keep the Baker rule.** No change. It is the published rule, and OSTC4 does the same. Decorum stays up to
   3 min shorter than Subsurface on usual dives, and more on very long decompressions.
2. **Adopt the Subsurface rule.** Decorum then agrees with Subsurface and GasPlanner. The max bottom time gets
   shorter. Subsurface was longer than MultiDeco in the 2016 comparison, so this can move Decorum away from the
   planners that most technical divers use.
3. **Follow the Shearwater.** Choose the rule that is closest to the Perdix numbers in the table above.

### Decision

Not made. The two conditions set before the measurement were: keep the Baker rule if Decorum is within about
2 min of the Perdix on the eight dives; adopt the Subsurface rule if the Perdix is clearly closer to Subsurface.
Neither is met: dive 2 is 3 min away, and Subsurface is not clearly closer.

Decorum keeps option 1 until the Perdix stop lists of dives 2, 4 and 7 are compared with the two planners:

- If the first stop and the deep stops of the Perdix are those of Decorum, keep the Baker rule.
- If they are those of Subsurface, adopt the Subsurface rule, with the grid as the test.

### Consequences of the present state

- The page and `llms-full.txt` state the measured difference to Subsurface.
- `test/oracle.test.ts` holds the measured limits. A change of the rule must change them in the same commit.

### References

- E. C. Baker, "Clearing Up The Confusion About 'Deep Stops'":
  https://www.shearwater.com/wp-content/uploads/2012/08/Deep-Stops.pdf
- E. C. Baker, "Understanding M-values", Immersed 3(3), 1998
- Shearwater Perdix 2, Technical Modes Operating Instructions, section "Deco Planner":
  https://cdn.shopify.com/s/files/1/0838/3732/1530/files/Perdix-2_Technical_Manual_RevB.pdf
- The references of ADR 1

---

## ADR 3: Tests of the deco model

**Status:** accepted, 2026-12-09.

### Context

The full grid has 185,328 dives. With the stops, the Subsurface output is 17 MB. Neighbour dives in the grid say
almost the same thing. Vitest cannot run Subsurface, so a test that needs Subsurface cannot be random.

### Decision

Three layers:

1. **The full grid is a study.** It runs by hand: `scripts/oracle/grid.ts`, `scripts/oracle/subsurface/run.sh`,
   `scripts/oracle/compare.ts`. Its result is the tables in ADR 2. The outputs are not in the repository.
2. **A sample of the grid is a test.** `test/fixtures/oracle-subsurface.json` has 1,942 dives: every 97th dive,
   and the 20 dives at each end of the difference. `test/oracle.test.ts` checks that Decorum stays inside the
   measured differences. It does not demand equal runtimes, because of ADR 2.
3. **Property tests need no oracle.** `test/properties.test.ts` runs seeded random dives in the same region and
   checks rules that must hold for each plan:
   - a plan exists, or the stop at 6 m on air is longer than 10 hours;
   - stops are on the 3 m grid, deepest first, in whole minutes;
   - a longer bottom time, or a deeper dive, never gives a shorter runtime;
   - a higher GF High never gives a longer runtime;
   - at each stop depth and at the surface, no compartment is above the GF line (the check of arXiv:2612.05016);
   - the gas taken from the cylinders is the gas that the profile uses.

### Consequences

- `npm run check` needs no nix build of Subsurface and no network.
- To make the fixture again, a person needs Docker, or Linux with nix.
- The property tests use the settings of the app (ascent 9 m/min, 3 m/min between stops, 1 min switch stop). The
  grid uses the settings that Subsurface can copy exactly.

### How to run the study again

```sh
mkdir -p .oracle
npx esbuild scripts/oracle/grid.ts --bundle --platform=node --format=cjs --outfile=.oracle/grid.cjs
node .oracle/grid.cjs cases   > .oracle/grid.in
node .oracle/grid.cjs decorum > .oracle/decorum.out
scripts/oracle/subsurface/run.sh .oracle/grid.in .oracle/subsurface.out
npx esbuild scripts/oracle/compare.ts --bundle --platform=node --format=cjs --outfile=.oracle/compare.cjs
node .oracle/compare.cjs .oracle/decorum.out .oracle/subsurface.out

# the control dives (GF Low = GF High)
node .oracle/grid.cjs cases control   > .oracle/control.in
node .oracle/grid.cjs decorum control > .oracle/control-decorum.out
scripts/oracle/subsurface/run.sh .oracle/control.in .oracle/control-subsurface.out
node .oracle/compare.cjs .oracle/control-decorum.out .oracle/control-subsurface.out control
```

A fourth argument of `compare.cjs` that is a file name writes the sample fixture; a fifth is its source note.

The first run downloads the build tools and compiles Subsurface. On 2026-12-09 Subsurface then planned the grid
in 54 s, and Decorum in 13 s.
