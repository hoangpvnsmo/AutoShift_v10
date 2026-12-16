"""Summarize the actual solve, independently of job and target status."""

from hashlib import sha256

from ortools import __version__ as solver_version

from autoshift.domain.objective_policy import expand_order
from autoshift.domain.schedule import changed_cells

import json
from pathlib import Path

# The Worker and solver display the same goal names.
_config = Path(__file__).resolve().parents[1] / "cloud/src/services/config-v8.json"
GOAL_LABELS = {
    goal["id"]: goal["name"]
    for workflow in json.loads(_config.read_text(encoding="utf8"))["workflows"].values()
    for goal in workflow["available"]
}

NAMES = {
    **GOAL_LABELS,
    "EDIT_COUNT": "Số ô đổi",
    "EDIT_CLUSTER": "Cụm thay đổi lớn nhất",
    "EDIT_DAILY": "Phân tán thay đổi theo ngày",
}


def stage_rows(order, stages, final, scope=""):
    by_name = {s["name"]: s for s in stages if s.get("phase") != "FEASIBILITY"}
    for name in expand_order(order):
        stage = by_name.get(name, {})
        status = stage.get("status", "NOT_RUN")
        if status == "UNKNOWN" and stage.get("value_source") == "VERIFIED_INCUMBENT":
            status = "TIMEOUT_WITH_INCUMBENT"
        yield dict(
            name=name,
            label=NAMES.get(name, name),
            scope=scope,
            status=status,
            before=stage.get("initial_value"),
            after=final.get(name, stage.get("final_value")),
            seconds=round(stage.get("seconds", 0), 3),
            scale=stage.get("scale", 1),
        )


def run_report(result, request, reference, validation):
    config = request["config"]
    order = config["order"]
    if "monthly_reports" in result:
        blocks = {"+".join(m["block"]): m for m in result["monthly_reports"].values()}
        rows = [
            row
            for key, m in blocks.items()
            for row in stage_rows(order, m["stages"], {}, key)
        ]
    else:
        rows = list(
            stage_rows(
                order,
                result.get("main_stages", result["stages"]),
                result.get("result", {}).get("scores", {}),
            )
        )
    changed = list(changed_cells(reference, result["schedule"])) if reference else []
    missing = [
        s
        for s in rows
        if s["status"] in {"NOT_RUN", "TIMEOUT_WITH_INCUMBENT", "UNKNOWN"}
    ]
    optimization = (
        "INCOMPLETE"
        if missing
        else "OPTIMAL"
        if rows and all(s["status"] == "OPTIMAL" for s in rows)
        else "FEASIBLE"
    )
    selected = result.get(
        "seed_selection", result.get("seed_report", {}).get("selection", {})
    )
    baseline = result.get("ot_baseline_schedule")
    return dict(
        validation=validation,
        solver_status=optimization,
        target_status=result["status"],
        changed_cells=len(changed),
        changed_months=sorted({day[:7] for day, _ in changed})
        if reference
        else sorted({d[:7] for d in result["schedule"]}),
        message=result.get("message", ""),
        objective_order=order,
        stages=rows,
        residual=result.get("residual", {}),
        parameters=config["parameters"],
        options=request["options"],
        selected_seed=selected.get("selected"),
        solver_version=solver_version,
        random_seed=42,
        limits={
            key: result.get("settings", {}).get(key)
            for key in (
                "edit_limit",
                "shift_basic_budget",
                "preserve_work_budget",
                "max_edits",
                "allow_shift_reassignment",
            )
        },
        baseline_hash=sha256(encode(baseline).encode()).hexdigest()
        if baseline
        else None,
    )


def encode(value):
    from autoshift.snapshots import json_default

    return json.dumps(
        value,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
        default=json_default,
        allow_nan=False,
    )


def decode(value):
    return json.loads(value)


def roster(value):
    return {d: {int(i): c for i, c in row.items()} for d, row in value.items()}


def run_workflow(
    workflow, ctx, reference, params, options, personnel, changes, month, log
):
    if workflow == "annual":
        from autoshift.workflows.annual import run_annual

        ctx.reference, ctx.reference_versions = {}, {}
        result = run_annual(
            ctx,
            on_stage=lambda *a: log.append(list(a)),
            on_month=lambda *a: log.append([str(v) for v in a[:2]]),
            **params,
        )
    elif workflow in ("repair", "tet_repair"):
        from autoshift.workflows.repair import run_repair, run_tet_repair

        ctx.reference, ctx.reference_versions = {}, {}
        params.update(
            month=month,
            changes=changes,
            as_of=options["as_of"],
            log=log.append,
        )
        if workflow == "tet_repair":
            params["core_days"] = options["core_days"]
        result = (run_tet_repair if workflow == "tet_repair" else run_repair)(
            ctx, reference, **params
        )
    elif workflow == "year_balance":
        from autoshift.workflows.year_balance import run_balance

        if personnel:
            raise ValueError(
                "Có thay đổi danh sách điều độ viên đang chờ. Chạy REPLAN và áp dụng phương án trước khi cân bằng năm."
            )
        result = run_balance(
            ctx,
            reference,
            start_month=options["start_month"],
            log=log.append,
            **params,
        )
    elif workflow == "replan":
        from autoshift.workflows.replan import run_replan

        selected = [
            p for p in personnel if p["effective_from"] >= options["effective_from"]
        ]
        if len(selected) != len(personnel):
            raise ValueError(
                "Có thay đổi danh sách điều độ viên trước ngày hiệu lực đã chọn. Chọn ngày Replan sớm hơn hoặc hủy thay đổi đó."
            )
        # New ADMIN personnel use the same core role-transition path:
        # represent them as inactive in the original context first.
        for change in selected:
            event = decode(change["payload_json"])
            i = event["employee_id"]
            if i not in ctx.employees and event["role"] == "ADMIN":
                ctx.employees[i] = event["name"]
                for day in ctx.days:
                    ctx.staff[day][i] = {
                        "employee_id": i,
                        "role": "INACTIVE",
                        "leader": False,
                        "can_night": False,
                        "can_morning": False,
                        "can_afternoon": False,
                        "admin_support": False,
                        "admin_holiday_support": False,
                        "starts_on": event["effective_from"],
                        "ends_before": None,
                    }
        result = run_replan(
            ctx,
            reference,
            effective_from=options["effective_from"],
            staff_per_shift=options.get("staff_per_shift"),
            changes=[*changes, *(decode(p["payload_json"]) for p in selected)],
            log=log.append,
            **params,
        )
    else:
        raise ValueError("Unknown workflow")
    return result
