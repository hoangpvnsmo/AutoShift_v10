"""Compile holiday fairness without imposing any new roster constraints."""

from autoshift.metrics.holiday import holiday_cost


def holiday_expressions(
    model, x, ctx, reference=None, *, tet_core_days=(), event_days=None
):
    editable = {d for d, i, c in x}
    represented = {(d, i) for d, i, c in x}

    def cell(d, i, c):
        if d in editable:
            # An absent joiner/leaver has a virtual OFF cell, like EDIT_COUNT.
            return x.get((d, i, c), 0) if (d, i) in represented else int(c == "OFF")
        return int((reference or {}).get(d, {}).get(i, "OFF") == c)

    def penalty(a, b, limit):
        if isinstance(a, int) and isinstance(b, int):
            return max(0, a, b) ** 2
        gap = model.NewIntVar(0, limit, "holiday_gap")
        model.AddMaxEquality(gap, [0, a, b])
        if limit == 1:
            return gap
        square = model.NewIntVar(0, limit ** 2, "holiday_square")
        model.AddMultiplicationEquality(square, [gap, gap])
        return square

    expressions = holiday_cost(
        ctx, lambda d, i: sum(cell(d, i, c) for c in ("1", "2", "3")),
        penalty, tet_core_days=tet_core_days, event_days=event_days,
    )
    expressions["HOLIDAY_KEEP"] = sum(
        1 - cell(d, i, row.get(i, "OFF"))
        for d, row in (reference or {}).items()
        if d in ctx.holidays and d in editable
        for i in set(row) | set(ctx.staff.get(d, {}))
    )
    return expressions
