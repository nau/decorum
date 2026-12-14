// SPDX-License-Identifier: GPL-2.0
// Oracle driver: runs the Subsurface dive planner (Bühlmann ZHL-16C + GF) on a list of dives and prints the
// runtime, the stops, the gas use, CNS and OTU. It is compiled as one more test of the Subsurface tree (see flake.nix), in the way
// tests/testplan.cpp calls the planner. It carries the Subsurface licence (GPL-2.0); Decorum does not link it.
//
// Input (file named by ORACLE_IN), one dive per line, fields separated by spaces:
//   id depth_mm descent_s bottom_s asc75 asc50 ascstops asclast6m last_stop_6m switch_s deco_po2_mbar gf_low gf_high o2:he [o2:he ...]
// Rates are mm/s (Subsurface holds them as integers). switch_s is the stop at a gas switch (not for oxygen). bottom_s includes the descent. Mixes are permille; the
// first mix is the bottom gas, each other mix is a deco gas. A deco gas is breathed from its MOD at deco_po2_mbar
// rounded down to 3 m (dive::gas_mod), which is the rule that tests/testplan.cpp uses.
// The SAC is 20 l/min on the bottom and on the ascent.
//
// Output (file named by ORACLE_OUT), one line per dive:
//   id runtime_s error switch_mm[,switch_mm...]|- depth_mm:seconds[,depth_mm:seconds...]|- used_ml:ascent_ml[,...] cns otu
// used_ml is the gas taken from a cylinder in the whole dive, ascent_ml the part of it after the bottom time
// (surface volumes, one pair for each mix in the order of the input). cns is in %, and both cns and otu are whole numbers.
#include "oracle.h"
#include "core/deco.h"
#include "core/dive.h"
#include "core/equipment.h"
#include "core/errorhelper.h"
#include "core/planner.h"
#include "core/pref.h"
#include "core/units.h"

#include <cstdlib>
#include <fstream>
#include <iostream>
#include <map>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

static void ignoreError(std::string)
{
}

void Oracle::run()
{
	const char *inPath = getenv("ORACLE_IN");
	const char *outPath = getenv("ORACLE_OUT");
	QVERIFY2(inPath && outPath, "set ORACLE_IN and ORACLE_OUT");
	std::ifstream in(inPath);
	std::ofstream out(outPath);
	QVERIFY2(in.good() && out.good(), "cannot open ORACLE_IN or ORACLE_OUT");
	// An "inappropriate gas" note of the planner must not stop the run.
	set_error_cb(&::ignoreError);

	std::string line;
	long done = 0;
	while (std::getline(in, line)) {
		if (line.empty() || line[0] == '#')
			continue;
		std::istringstream f(line);
		std::string id;
		int depth_mm, descent_s, bottom_s, asc75, asc50, ascstops, asclast6m, last6, switch_s, po2_mbar, gflow, gfhigh;
		f >> id >> depth_mm >> descent_s >> bottom_s >> asc75 >> asc50 >> ascstops >> asclast6m >> last6 >> switch_s >> po2_mbar >> gflow >> gfhigh;
		std::vector<gasmix> mixes;
		std::string m;
		while (f >> m) {
			size_t colon = m.find(':');
			mixes.push_back(gasmix { fraction_t { .permille = std::stoi(m.substr(0, colon)) },
						 fraction_t { .permille = std::stoi(m.substr(colon + 1)) } });
		}
		QVERIFY2(!f.bad() && !mixes.empty(), line.c_str());

		prefs = default_prefs;
		prefs.unit_system = METRIC;
		prefs.units.length = units::METERS;
		prefs.planner_deco_mode = BUEHLMANN;
		prefs.ascrate75 = asc75;
		prefs.ascrate50 = asc50;
		prefs.ascratestops = ascstops;
		prefs.ascratelast6m = asclast6m;
		prefs.last_stop = last6 != 0;
		prefs.safetystop = false;
		prefs.min_switch_duration = switch_s;
		prefs.doo2breaks = false;
		prefs.switch_at_req_stop = false;
		prefs.surface_segment = 0;
		prefs.drop_stone_mode = false;
		prefs.gf_low_at_maxdepth = false;
		prefs.bottomsac = 20000;
		prefs.decosac = 20000;

		// A new dive, tissue state and cache for each line: nothing of the dive before may stay.
		auto dive = std::make_unique<struct dive>();
		auto ds = std::make_unique<deco_state>();
		deco_state_cache cache;

		diveplan dp;
		dp.salinity = 10300;
		dp.surface_pressure = 1_atm;
		dp.gflow = gflow;
		dp.gfhigh = gfhigh;
		dp.bottomsac = prefs.bottomsac;
		dp.decosac = prefs.decosac;

		// Highest index first: pointers to cylinders are not stable when the table grows (see testplan.cpp).
		for (int i = (int)mixes.size() - 1; i >= 0; i--) {
			cylinder_t *cyl = dive->get_or_create_cylinder(i);
			cyl->gasmix = mixes[i];
			cyl->type.size = 1000_l; // large: no cylinder may run empty and change the plan
			cyl->type.workingpressure = 232_bar;
		}
		dive->surface_pressure = 1_atm;
		reset_cylinders(dive.get(), true);

		const pressure_t po2 { .mbar = po2_mbar };
		std::string switches;
		for (size_t i = 1; i < mixes.size(); i++) {
			depth_t mod = dive->gas_mod(mixes[i], po2, 3_m);
			plan_add_segment(dp, 0, mod, (int)i, 0, true, OC);
			switches += (switches.empty() ? "" : ",") + std::to_string(mod.mm);
		}
		depth_t depth { .mm = depth_mm };
		plan_add_segment(dp, descent_s, depth, 0, 0, true, OC);
		plan_add_segment(dp, bottom_s - descent_s, depth, 0, 0, true, OC);

		std::vector<decostop> table;
		planner_error_t error = plan(ds.get(), dp, dive.get(), 0, 60, cache, true, false, &table);

		std::map<int, int, std::greater<int>> stops; // depth mm → seconds, deepest first
		for (const decostop &s : table)
			if (s.time > 0)
				stops[s.depth] += s.time;
		std::string stopText;
		for (const auto &[d, t] : stops)
			stopText += (stopText.empty() ? "" : ",") + std::to_string(d) + ":" + std::to_string(t);

		std::string gasText;
		for (size_t i = 0; i < mixes.size(); i++) {
			const cylinder_t *cyl = dive->get_cylinder((int)i);
			gasText += (gasText.empty() ? "" : ",") + std::to_string(cyl->gas_used.mliter) + ":" + std::to_string(cyl->deco_gas_used.mliter);
		}

		// plan() ends with add_plan_to_notes(), which fills cns and otu of the dive.
		out << id << ' ' << dive->dcs[0].duration.seconds << ' ' << (int)error << ' '
		    << (switches.empty() ? "-" : switches) << ' ' << (stopText.empty() ? "-" : stopText) << ' '
		    << gasText << ' ' << dive->cns << ' ' << dive->otu << '\n';
		if (++done % 5000 == 0)
			std::cerr << done << " dives" << std::endl;
	}
	std::cerr << done << " dives done" << std::endl;
}

QTEST_GUILESS_MAIN(Oracle)
