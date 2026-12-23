"""Per-event holiday duty shares, with group remainder assigned to SHIFT first."""

from collections import defaultdict
from fractions import Fraction
from math import ceil, floor


def groups(ctx):
    result = defaultdict(list)
    labels = {}
    for day, key in ctx.holidays.items():
        label = str(key).strip()
        result[labels.setdefault(label.casefold(), label)].append(day)
    return {key: sorted(ds) for key, ds in result.items()}


def holiday_spec(ctx, *, tet_core_days=(), core=False, event_days=None):
    result = {}
    core_days = set(tet_core_days)
    if core_days - set(ctx.holidays):
        raise ValueError("Tet core dates must already be configured holidays")
    events = {"TET_CORE": sorted(core_days)} if core else groups(ctx)
    selected = set(event_days) if event_days is not None else None
    for key, original_days in events.items():
        # Select an entire affected event BEFORE subtracting core dates.
        # Its immutable days in the neighboring month still count.
        if selected is not None and not selected.intersection(original_days):
            continue
        days = (
            original_days if core else [d for d in original_days if d not in core_days]
        )
        if not days:
            continue
        eligible = {
            i
            for d in days
            for i, p in ctx.staff.get(d, {}).items()
            if p["role"] == "SHIFT"
            or p["role"] == "ADMIN"
            and p.get("admin_holiday_support", False)
        }
        if not eligible:
            continue
        # A joiner/leaver participates only on their eligible event dates. With
        # stable membership this reduces exactly to base = slots // people.
        roles = {
            i: {
                ctx.staff[d][i]["role"]
                for d in days
                if i in ctx.staff[d]
                and (
                    ctx.staff[d][i]["role"] == "SHIFT"
                    or ctx.staff[d][i]["role"] == "ADMIN"
                    and ctx.staff[d][i].get("admin_holiday_support", False)
                )
            }
            for i in eligible
        }
        if any(len(rs) > 1 for rs in roles.values()):
            raise ValueError(
                "Holiday role change SHIFT/ADMIN needs explicit mixed-role monthly quota"
            )
        shifts = {i for i in eligible if roles[i] == {"SHIFT"}}
        admins = eligible - shifts
        exposure = {
            i: sum(
                i in ctx.staff[d]
                and (
                    ctx.staff[d][i]["role"] == "SHIFT"
                    or ctx.staff[d][i]["role"] == "ADMIN"
                    and ctx.staff[d][i].get("admin_holiday_support", False)
                )
                for d in days
            )
            for i in eligible
        }
        total = sum(
            (q["exact_staff"] if q["exact_staff"] is not None else q["min_staff"])
            for d in days
            for q in ctx.demands[d].values()
        )
        denominator = sum(exposure.values())
        floors = {i: total * n // denominator for i, n in exposure.items()}
        rem = total - sum(floors.values())
        admin_target = sum(floors[i] for i in admins) + max(0, rem - len(shifts))
        result[key] = dict(
            days=days,
            ids=eligible,
            shifts=shifts,
            admins=admins,
            base=total // len(eligible),
            base_by_id=floors,
            exposure=exposure,
            total_slots=total,
            admin_target=admin_target,
        )
    return result


def holiday_cost(ctx, duty, penalty, *, tet_core_days=(), event_days=None):
    """Same priority bounds for CP and roster scoring. A duty is one worked shift."""
    scores = {}
    for core, name in ((False, "HOLIDAY_FAIR"), (True, "TET_CORE_FAIR")):
        shift = admin = annual = 0
        admin_bound = annual_bound = 0
        shares = defaultdict(Fraction)
        dates = defaultdict(list)
        events = holiday_spec(ctx, tet_core_days=tet_core_days, core=core)
        selected = None if event_days is None else set(event_days)
        for item in events.values():
            days = item["days"]
            if not core and item["shifts"]:
                # Prorate the event's SHIFT share for joiners and leavers.
                slots = item["total_slots"] - item["admin_target"]
                exposure = sum(item["exposure"][i] for i in item["shifts"])
                for i in item["shifts"]:
                    shares[i] += Fraction(slots * item["exposure"][i], exposure)
                    dates[i].extend(d for d in days if ctx.staff[d].get(i, {}).get("role") == "SHIFT")
            if selected is not None and selected.isdisjoint(days):
                continue
            counts = {i: sum(duty(d, i) for d in days) for i in item["ids"]}
            # ADMIN share is a soft ceiling, never a guaranteed number of duties.
            extra = sum(counts[i] for i in item["admins"]) - item["admin_target"]
            shift += penalty(extra, 0, item["total_slots"])
            for i, n in counts.items():
                base = item["base_by_id"][i]
                cost = penalty(base - n, n - base - 1, len(days))
                if i in item["shifts"]:
                    shift += cost
                else:
                    admin += cost
                    admin_bound += len(days) ** 2
        for i, target in shares.items():
            n = sum(duty(d, i) for d in dates[i])
            annual += penalty(floor(target) - n, n - ceil(target), len(dates[i]))
            annual_bound += len(dates[i]) ** 2
        # One point at a higher level outweighs all possible lower-level gains.
        scores[name] = (shift * (admin_bound + 1) + admin) * (annual_bound + 1) + annual
    return scores


def holiday_score(ctx, schedule, reference=None, *, tet_core_days=(), event_days=None):
    scores = holiday_cost(
        ctx, lambda d, i: int(schedule[d].get(i) in ("1", "2", "3")),
        lambda a, b, limit: max(0, a, b) ** 2,
        tet_core_days=tet_core_days, event_days=event_days,
    )
    scores["HOLIDAY_KEEP"] = sum(
        schedule.get(d, {}).get(i, "OFF") != row.get(i, "OFF")
        for d, row in (reference or {}).items()
        if d in ctx.holidays
        for i in set(row) | set(schedule.get(d, {}))
    )
    return scores
