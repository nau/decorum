# Decisions

Architecture decision records for Decorum. Each record has a status, the context, the options, the decision and
its consequences. Add a new record for a new decision; do not rewrite an accepted one, replace it.

| # | Decision | Status |
|---|---|---|
| 1 | [Subsurface is the reference planner](#adr-1-subsurface-is-the-reference-planner) | Accepted, 2026-12-09 |
| 2 | [Gradient factor rule: the rule of Subsurface, GF Low at the deepest ceiling](#adr-2-gradient-factor-rule) | Accepted, 2026-12-09 |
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
- For each dive the driver prints the runtime, the stops, the gas taken from each cylinder (in the whole dive and
  in the ascent, as volume at the surface), CNS and OTU.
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

**Status:** accepted, 2026-12-09. Decorum uses the rule of Subsurface. Before this decision it used the rule of
Baker's articles; the measurements with that rule are kept below.

### Context

Erik Baker's gradient factors scale the Bühlmann limit: GF Low at the start of the decompression, GF High at the
surface, a straight line between them. The articles do not fix every detail, so each planner has its own rule.

| Code | Where GF Low applies |
|---|---|
| Decorum until 2026-12-09 | At the first stop on the 3 m grid. One line for all compartments. Before the first stop, each 3 m step is checked with GF Low. |
| OSTC4 firmware | At the first stop of the plan. |
| hwOS firmware | At the deepest stop found so far; the anchor moves when a deeper stop appears. |
| Subsurface | At the deepest ceiling of the dive. The tolerated pressure is interpolated for each compartment. |
| GasPlanner | The Subsurface rule. |

The first rule of Decorum was the rule of Baker's articles, and OSTC4 does the same.

### Measurement with the Baker rule

Decorum with the Baker rule against Subsurface 6.0.5504 on 185,328 dives (`scripts/oracle/grid.ts`), 2026-12-09:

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

### Manual check with a Shearwater Perdix

Eight dives for the manual check. The Decorum column is with the Baker rule. The Shearwater manuals give the rates of the Deco Planner: descent 18 m/min,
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

**Decorum uses the rule of Subsurface** (option 2). The owner of the project decided this on 2026-12-09, after
the Perdix check. The reasons:

1. The safer side for a gas planner. With the Baker rule Decorum was shorter than the Perdix in all 8 dives, by
   up to 3 min. A shorter plan needs less gas.
2. A stronger test. With the same rule, the grid of 185,328 dives is a tight test of the whole model.
3. Fewer surprises. A diver can check a Decorum plan against Subsurface and get almost the same stops.

The two conditions set before the Perdix check were not met: dive 2 was 3 min from the Perdix, and Subsurface was
not clearly closer. So the Perdix numbers did not make the decision; the three reasons did.

### The rule

It is `tissue_tolerance_calc` of Subsurface (`core/deco.cpp`, commit `28ad7132`), in `src/buhlmann.ts`:

1. At the start of the ascent, Decorum takes the GF Low ceiling of the tissues: the deepest ambient pressure that
   a compartment tolerates with GF Low. This is the anchor. It is not shallower than 1.0 bar below the surface
   (`gf_low_position_min`).
2. For each compartment, the tolerated tissue pressure is a straight line in ambient pressure: the GF High limit
   at the surface, the GF Low limit at the anchor. The ceiling is the deepest ceiling of the 16 compartments.
3. The anchor stays for the whole ascent. In the check of one step, a deeper GF Low ceiling at the end of the
   step moves the anchor for that check only. Subsurface does the same in `trial_ascent`.

What Decorum does not copy:

- Decorum makes each stop a whole number of minutes. In Subsurface a stop and the ascent to it take a whole
  number of minutes together.
- Decorum checks the ceiling at the end of each 3 m step. Subsurface checks it at each time step of the ascent.
- With GF Low far below GF High (for example 10/85), the line of a fast compartment falls with depth: the
  compartment tolerates less at the anchor than at the surface. Subsurface then sets no limit for that
  compartment. Decorum keeps the line between the surface and the anchor, and uses GF Low below the anchor.
  This does not occur in the grid: the grid results are the same with and without this case.

### Measurement with the Subsurface rule

The same grid and the same Subsurface results, 2026-12-09. 184,429 dives compared. For 899 dives Decorum gives no
plan: a stop at 6 m on air, or on a mix of up to 28 %, is longer than 10 hours. The Subsurface plans of these
dives are longer than 12 hours.

Difference = Decorum runtime − Subsurface runtime, in minutes. Positive: the Decorum plan is longer.

| Subsurface runtime | Dives | Median | 5 % | 95 % | Min | Max | Within 1 min | Within 3 min |
|---|---|---|---|---|---|---|---|---|
| under 60 min | 52,496 | 0.0 | −0.7 | +0.8 | −1.7 | +2.1 | 98 % | 100 % |
| 60–120 min | 49,385 | +0.3 | −0.5 | +1.2 | −1.8 | +4.1 | 89 % | 100 % |
| 120–240 min | 54,085 | +0.9 | −0.2 | +2.2 | −2.9 | +6.1 | 59 % | 99 % |
| 240 min and more | 28,463 | +2.5 | +0.5 | +9.4 | −1.7 | +54.5 | 11 % | 59 % |

The usual gases alone (no deco gas, EAN50, EAN80, oxygen; 28,188 dives). These are the numbers that the page and
the README state:

| Subsurface runtime | Dives | Median | 5 % | 95 % | Min | Max | Within 1 min | Within 3 min |
|---|---|---|---|---|---|---|---|---|
| under 60 min | 8,822 | 0.0 | −0.8 | +0.8 | −1.5 | +1.9 | 98 % | 100 % |
| 60–120 min | 8,182 | +0.2 | −0.7 | +1.2 | −1.7 | +4.1 | 89 % | 100 % |
| 120–240 min | 7,747 | +0.8 | −0.5 | +2.2 | −2.9 | +6.1 | 67 % | 99 % |
| 240 min and more | 3,437 | +2.3 | +0.1 | +12.5 | −1.7 | +54.5 | 20 % | 61 % |

- The difference no longer depends on GF Low: for the usual gases and a runtime under 2 hours, the median is
  +0.1 min and 92–94 % of the dives are within 1 min, for each GF Low from 35 to 60.
- The numbers are now those of the control run (GF Low = GF High). The control run itself did not change by one
  second, so the change is in the GF Low rule alone.
- As a share of the Subsurface ascent time: median +0.8 %; 90 % of the dives are between −2.2 % and +3.0 %.
- First stop: the same depth in 182,615 dives (99 %), Decorum shallower in 1,811 (1 %), Decorum deeper in 3.
  In each of the 1,811 dives the first stop of Subsurface is shorter than 1 min.
- The largest differences (up to +54.5 min) are air dives with 9–10 hours at 6 m.

The eight dives of the manual check with the new rule, runtime in minutes:

| # | Decorum | Subsurface | Perdix | Decorum − Perdix |
|---|---|---|---|---|
| 1 | 75.0 | 75.3 | 76 | −1.0 |
| 2 | 59.0 | 59.3 | 61 | −2.0 |
| 3 | 45.0 | 45.3 | 47 | −2.0 |
| 4 | 54.5 | 54.6 | 53 | +1.5 |
| 5 | 76.5 | 76.3 | 78 | −1.5 |
| 6 | 39.0 | 39.6 | 40 | −1.0 |
| 7 | 59.0 | 58.6 | 59 | 0.0 |
| 8 | 80.0 | 79.6 | 81 | −1.0 |

Decorum is within 0.6 min of Subsurface in all 8 dives, and within 2 min of the Perdix. The stops of dive 2 are
now 15:1 12:3 9:4 6:6 3:16, against 15:2 12:3 9:4 6:6 3:18 on the Perdix. The 2 min at the last stop of the
Perdix are not explained (see the next section).

### Stops, gas, CNS and OTU against Subsurface

The same grid, a new Subsurface run on 2026-12-14. The driver now prints the gas of each cylinder, CNS and OTU.
The runtime and the stops of each dive are the same as in the run of 2026-12-09. The classes are those of the
tables above: 52,496, 49,385, 54,085 and 28,463 dives.

**Stops.** "One stop" is the difference of the time at one stop. "Leave" is the difference of the time at which
the diver leaves a stop; at the last stop it is the difference of the runtime.

| Subsurface runtime | Same stop depths | Every stop within 1 min | One stop, max | Every leave time within 1 min | Leave, max |
|---|---|---|---|---|---|
| under 60 min | 98.1 % | 91.4 % | 1.7 min | 96.7 % | 2.1 min |
| 60–120 min | 99.1 % | 74.2 % | 3.3 min | 83.2 % | 4.1 min |
| 120–240 min | 99.2 % | 45.1 % | 5.3 min | 52.7 % | 6.1 min |
| 240 min and more | 99.5 % | 6.1 % | 53.3 min | 7.4 % | 54.5 min |

- The largest differences are at the last stop. Example: 70 m for 15 min on air, GF 35/75, last stop 6 m. Decorum
  stays 74 min at 6 m and Subsurface 70.7 min; each deeper stop agrees within 40 s.
- A Decorum stop is a whole number of minutes. A first stop of Subsurface can be 38 s. This is why "every stop
  within 1 min" is lower than "every leave time within 1 min".

**Gas.** Both planners run with a SAC of 20 L/min on the bottom and on the ascent. The numbers are litres at the
surface, not bar: Subsurface turns litres into bar with a compressibility factor, and Decorum uses the ideal gas
law, so the pressures differ by design. Difference = Decorum − Subsurface. Negative: Decorum plans less gas.

- Descent and bottom: −0.08 … −0.02 % in all dives. Both planners take the SAC at the mean pressure of a segment.
- Bottom gas cylinder, the whole dive: −2.5 … +2.4 % under 4 hours, −1.1 … +6.7 % for 4 hours and more.

| Subsurface runtime | Ascent gas, all cylinders: median | 5 % | 95 % | Min | Max | Deco cylinders: min | Max |
|---|---|---|---|---|---|---|---|
| under 60 min | 0 L | −22 L | +27 L | −68 L | +88 L | −47 L | +63 L |
| 60–120 min | +10 L | −24 L | +45 L | −81 L | +153 L | −75 L | +156 L |
| 120–240 min | +25 L | −19 L | +78 L | −150 L | +216 L | −77 L | +206 L |
| 240 min and more | +81 L | +1 L | +302 L | −97 L | +1,754 L | −96 L | +1,221 L |

- As a share of the Subsurface ascent gas: 90 % of the dives are between −3.7 % and +4.6 % under 60 min, and
  between −1.2 % and +2.3 % for 60–120 min.
- The gas follows the stops. The dive with −68 L (60 m for 15 min, air + EAN70, GF 35/70, last stop 3 m) is
  1.7 min shorter in Decorum. The dive with +88 L (70 m for 15 min, air + EAN70, GF 35/75, last stop 6 m) is
  2.1 min longer. In an AL80 (11.1 L) 68 L is 6 bar.

**CNS and OTU.** Subsurface gives whole numbers. Difference = Decorum − Subsurface.

| Subsurface runtime | CNS, points: median | 5 % | 95 % | Min | Max | OTU: median | Min | Max |
|---|---|---|---|---|---|---|---|---|
| under 60 min | +0.6 | −0.2 | +5.4 | −2.6 | +13.7 | +0.8 | −2.0 | +3.1 |
| 60–120 min | +0.8 | −0.4 | +11.4 | −3.0 | +23.6 | +0.5 | −2.2 | +2.9 |
| 120–240 min | +0.7 | −0.8 | +25.0 | −3.8 | +44.9 | +0.5 | −2.5 | +3.2 |
| 240 min and more | +0.5 | −1.0 | +45.9 | −4.4 | +66.7 | +0.4 | −2.0 | +4.7 |

- OTU agrees: the two formulas differ by a few units at most.
- CNS of Decorum is usually higher. Where the Subsurface value is 5 % or more, the median difference is +6.5 % of
  that value under 60 min and +0.7 % for 4 hours and more; 90 % of the dives are between −2.3 % and +18.9 %
  (under 60 min).
- The cause is the reading of the NOAA table, not the plan. Decorum interpolates the table in straight lines and
  continues it above 1.6 bar with 15 min at 1.7 bar. Subsurface fits two exponential lines to the table
  (`calculate_cns_dive` in `core/divelist.cpp`). The largest steady difference is at 70 m, where air has a ppO₂ of 1.70 bar:
  median +13.6 %.

### Settings dives

The grid holds the settings constant. A second set of 1,920 dives changes them (`settingsCases` in
`scripts/oracle/grid.ts`), run on 2026-12-14:

- Depth 30–70 m by 10, bottom time 15–60 min by 15, GF Low 40 and 55, GF High 70 and 85, last stop 3 m and 6 m.
- Gas sets: air + EAN50; air + EAN50 + oxygen; EAN28 + EAN50 (30 and 40 m only).
- Variants: `base` (the settings of the grid); `rates` (descent 20 m/min, 3 m/min as the slow ascent rate);
  `switch` (1 min at a gas switch); `po2` (deco gas up to ppO₂ 1.5 bar); `app` (`rates` and `switch` together,
  the settings that the page starts with).

1,840 dives compared. The switch depths are the same in both planners for every dive.

| Variant | Dives | Runtime: median | 5 % | 95 % | Min | Max | Same stop depths | Ascent gas: min | Max |
|---|---|---|---|---|---|---|---|---|---|
| base | 384 | +0.1 | −0.5 | +1.5 | −1.0 | +3.1 | 100.0 % | −63 L | +116 L |
| rates | 384 | 0.0 | −2.5 | +1.8 | −3.5 | +4.4 | 58.9 % | −179 L | +160 L |
| switch | 384 | +0.1 | −0.5 | +1.5 | −1.0 | +3.1 | 96.6 % | −63 L | +116 L |
| po2 | 304 | +0.1 | −0.7 | +2.1 | −0.9 | +4.1 | 99.0 % | −42 L | +139 L |
| app | 384 | 0.0 | −2.2 | +1.8 | −3.2 | +4.4 | 53.9 % | −172 L | +160 L |

What the numbers say:

1. Nitrox on the bottom, two deco gases and a lower ppO₂ limit do not change the agreement: `base` and `po2` are
   as close as the grid.
2. **The slow ascent rate is a different rule.** Decorum goes at the ascent rate to the first stop and at the
   slow rate from there. Subsurface takes the slow rate (`ascratestops`) from half of the mean depth of the dive,
   also when the first stop is shallower. So with `rates` Decorum is up to 3.5 min shorter and plans up to 179 L
   less ascent gas at 20 L/min, mostly on short deep dives. Example: 70 m for 15 min, air + EAN50, GF 55/70, last
   stop 3 m: Decorum 57.5 min, Subsurface 61.0 min.
3. **The switch stop is a different rule for oxygen.** Subsurface makes no switch stop at a switch to oxygen.
   Decorum makes it for each gas. The runtimes stay as close as in `base`.
4. **A switch depth above the last stop: 80 dives not compared.** With ppO₂ 1.5 bar the switch depth of oxygen is
   3 m. With a last stop of 6 m Decorum does not use the oxygen, and warns. Subsurface adds a stop at 3 m and uses
   it. The two plans are then not the same dive: the Decorum plan is up to 88.5 min longer.

### What is known about the Perdix planner

From the Perdix 2 manual (Technical Modes, Rev B) and the release notes (v99), read on 2026-12-09:

- The model is ZHL-16C with gradient factors. The code is Shearwater's own.
- The bottom time includes the descent. The release notes say so (section of v53).
- "Deco" is the runtime minus the bottom time. It includes the ascent to the first stop, shown as whole minutes.
  Dive 2: 25 (bottom) + 3 (ascent) + 33 (stops) = 61, and 61 − 25 = 36. This answers finding 4 of the stop list
  above: the stop minutes do not include travel.
- Descent 18 m/min, ascent 10 m/min. Stops are whole minutes. Salt water is 1030 kg/m³.
- The surface pressure is the lowest pressure of the 10 minutes before the dive, not 1013 mbar.

Not public: where GF Low applies (the first stop or the deepest ceiling), compartment 1 or 1b, and the water
vapour pressure. No audit of the Shearwater code was found.

The 3 m stop of dive 2 is 18 min on the Perdix and 16 min in Decorum and in Subsurface. Causes that were tested
in a copy of Decorum and rejected, with the 3 m stop of dive 2 that each one gives:

| Cause | 3 m stop, min | Why it is rejected |
|---|---|---|
| Surface pressure of the unit (it showed 1023 mbar) | 15 | A higher surface pressure makes the stop shorter. |
| Water vapour 0.0567 bar | 16 | No change at this stop. |
| Water vapour 0.0493 bar | 16 | No change at this stop. |
| Compartment 1 with a half-time of 4 min | 16 | No change. |
| a-values of ZHL-16B | 12 | The stop gets shorter. |
| Tissue loading of earlier dives | – | The unit was last in the water 5 days before: about 11 half-times of the slowest compartment. |

No single constant explains all eight dives: dive 4 stays 1.5 min longer in Decorum than on the Perdix in each
variant. The cause is a rule of the Perdix planner that is not public. The search stops here.

### Consequences

- The max bottom time stays the same or gets 1 min shorter in three examples with two AL80 of air and an AL80 of
  EAN50: 40 m GF 40/85: 25 min before and after; 45 m GF 30/70: 19 → 18 min; 50 m GF 50/80: 18 min before and after.
- The page, the README and `llms-full.txt` state the measured difference to Subsurface.
- `test/gf.test.ts` compares the formula with the one of Subsurface. `test/oracle.test.ts` holds the measured
  limits. A change of the rule must change them in the same commit.
- Decorum does not claim to agree with a Shearwater computer. The rule of the Perdix was not measured.

### References

- E. C. Baker, "Clearing Up The Confusion About 'Deep Stops'":
  https://www.shearwater.com/wp-content/uploads/2012/08/Deep-Stops.pdf
- E. C. Baker, "Understanding M-values", Immersed 3(3), 1998
- Shearwater Perdix 2, Technical Modes Operating Instructions, section "Deco Planner":
  https://cdn.shopify.com/s/files/1/0838/3732/1530/files/Perdix-2_Technical_Manual_RevB.pdf
- Shearwater Perdix 2 release notes, v99:
  https://cdn.shopify.com/s/files/1/0838/3732/1530/files/Perdix-2-Release-Notes-v99-English_1.pdf
- Subsurface, `core/deco.cpp` (`tissue_tolerance_calc`) and `core/planner.cpp` (`trial_ascent`), commit `28ad7132`:
  https://github.com/subsurface/subsurface/blob/28ad7132d2283a3fc06872de6526bc19c077d203/core/deco.cpp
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
2. **A sample of the grid is a test.** `test/fixtures/oracle-subsurface.json` has 1,951 dives: every 97th dive,
   and the 20 dives at each end of the runtime difference. `test/fixtures/oracle-subsurface-settings.json` has
   the 1,840 settings dives. For each dive a fixture holds the Subsurface runtime, stops, gas of each cylinder,
   CNS and OTU. `test/oracle.test.ts` checks that Decorum stays inside the measured differences of all of them.
   It does not demand equal numbers, because of ADR 2.
3. **Property tests need no oracle.** `test/properties.test.ts` runs seeded random dives in the same region and
   checks rules that must hold for each plan:
   - a plan exists, or the stop at 6 m on air is longer than 10 hours;
   - stops are on the 3 m grid, deepest first, in whole minutes;
   - a longer bottom time, or a deeper dive, never gives a shorter runtime;
   - a higher GF High never gives a longer runtime;
   - at each stop depth and at the surface, no compartment is above its GF limit (the check of arXiv:2612.05016);
   - the gas taken from the cylinders is the gas that the profile uses.

### Consequences

- `npm run check` needs no nix build of Subsurface and no network.
- To make the fixture again, a person needs Docker, or Linux with nix.
- The property tests use the settings of the app (ascent 9 m/min, 3 m/min between stops, 1 min switch stop). The
  grid uses the settings that Subsurface can copy exactly. The settings dives use the settings of the app too,
  with the rule differences that ADR 2 lists.
- Subsurface cannot check the largest bottom time, the turn pressure and the lost-gas scenarios: it has no such
  outputs. Their deco schedule is the schedule that the oracle checks; their gas rules have the tests of
  `test/planner.test.ts` and the property tests.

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

# the settings dives
node .oracle/grid.cjs cases settings   > .oracle/settings.in
node .oracle/grid.cjs decorum settings > .oracle/settings-decorum.out
scripts/oracle/subsurface/run.sh .oracle/settings.in .oracle/settings-subsurface.out
node .oracle/compare.cjs .oracle/settings-decorum.out .oracle/settings-subsurface.out settings
```

A fourth argument of `compare.cjs` that is a file name writes the sample fixture; a fifth is its source note.
For the settings dives they are the fifth and the sixth argument, after `settings`.

The first run downloads the build tools and compiles Subsurface. On 2026-12-09 Subsurface then planned the grid
in 54 s, and Decorum in 13 s.
