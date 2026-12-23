"""Synthetic staffing scenarios for the monthly and cumulative holiday goals."""
import unittest
from types import SimpleNamespace

from ortools.sat.python import cp_model

from autoshift.metrics.holiday import groups, holiday_score
from autoshift.solver.holiday import holiday_expressions


def context(labels, full=15, support=6, slots=9):
    days = [f"2027-02-{d:02}" for d in range(4, 4 + len(labels))]
    return SimpleNamespace(
        holidays=dict(zip(days, labels)),
        staff={d: {i: dict(role="SHIFT" if i <= full else "ADMIN",
                           admin_holiday_support=i > full)
                   for i in range(1, full + support + 1)} for d in days},
        demands={d: {"1": dict(exact_staff=slots)} for d in days},
    )


class HolidayTests(unittest.TestCase):
    def solve(self, ctx, *, core=(), history=None, blocked=()):
        history = history or {}
        model = cp_model.CpModel()
        x = {}
        for d, people in ctx.staff.items():
            if d in history:
                continue
            # Aggregate daily model: nine seats, at least three leaders.
            for i in people:
                x[d, i, "1"] = model.NewBoolVar(f"{d}_{i}")
                if i in blocked:
                    model.Add(x[d, i, "1"] == 0)
            slots = ctx.demands[d]["1"]["exact_staff"]
            model.Add(sum(x[d, i, "1"] for i in people) == slots)
            if slots == 9:
                model.Add(sum(x[d, i, "1"] for i in range(1, 7)) >= 3)
        key = "TET_CORE_FAIR" if core else "HOLIDAY_FAIR"
        expr = holiday_expressions(model, x, ctx, history, tet_core_days=core)[key]
        model.Minimize(expr)
        solver = cp_model.CpSolver()
        solver.parameters.num_search_workers = 1
        solver.parameters.max_time_in_seconds = 10
        status = solver.Solve(model)
        self.assertIn(status, (cp_model.OPTIMAL, cp_model.FEASIBLE))
        roster = {**history}
        for (d, i, code), v in x.items():
            roster.setdefault(d, {})[i] = code if solver.Value(v) else "OFF"
        self.assertEqual(solver.Value(expr), holiday_score(ctx, roster, tet_core_days=core)[key])
        return [sum(row.get(i) == "1" for row in roster.values())
                for i in next(iter(ctx.staff.values()))]

    def test_tet_and_core(self):
        ctx = context(["Tet"] * 7)
        for core in ((), tuple(ctx.holidays)):
            counts = self.solve(ctx, core=core)
            self.assertEqual(sorted(counts[:6]), [3]*3 + [4]*3)
            self.assertEqual(counts[6:15], [3]*9)
            self.assertEqual(sorted(counts[15:]), [2]*3 + [3]*3)

    def test_single_day_and_forced_support(self):
        ctx = context(["Holiday"])
        self.assertEqual(sum(self.solve(ctx)[15:]), 0)
        self.assertEqual(sum(self.solve(ctx, blocked=range(9, 16))[15:]), 1)

    def test_previous_event_breaks_tie(self):
        ctx = context(["A", "B"], 2, 0, 1)
        history = {"2027-02-04": {1: "1", 2: "OFF"}}
        self.assertEqual(self.solve(ctx, history=history), [1, 1])

    def test_shortage_is_spread_even_when_support_cannot_drop(self):
        ctx = context(["Tet"] * 7)
        def score(counts):
            roster = {d: {i: "1" for i, n in enumerate(counts, 1) if n > index}
                      for index, d in enumerate(ctx.holidays)}
            return holiday_score(ctx, roster)["HOLIDAY_FAIR"]

        leaders = [4, 4, 4, 3, 3, 3]
        original = score(leaders + [3]*8 + [0] + [3]*6)
        spread = score(leaders + [3]*6 + [2]*3 + [3]*6)
        preferred = score(leaders + [3]*9 + [3]*3 + [2]*3)
        self.assertLess(preferred, spread)
        self.assertLess(spread, original)

    def test_joiner_and_names(self):
        ctx = context(["A", "a ", "B"], 2, 0, 1)
        self.assertEqual(len(groups(ctx)), 2)
        del ctx.staff["2027-02-04"][2]
        del ctx.staff["2027-02-05"][2]
        self.assertEqual(holiday_score(ctx, {"2027-02-04": {1: "1"},
            "2027-02-05": {1: "1"}, "2027-02-06": {2: "1"}})["HOLIDAY_FAIR"], 0)
