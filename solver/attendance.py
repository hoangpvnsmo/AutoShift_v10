"""Monthly attendance only. Never modifies a schedule."""
from ortools.sat.python import cp_model


def balance(data):
    model = cp_model.CpModel()
    days = data["days"]
    people = data["people"]
    holidays = set(data["holidays"])
    shifts = ("1", "2", "3")
    rows, costs = {}, []
    for person in people:
        pid = str(person["id"])
        row = rows[pid] = []
        target = data["quota"] - person["source"].count("P")
        if target < 0:
            return {"error": "leave"}
        for i, day in enumerate(days):
            old = person["source"][i]
            holiday = day["date"] in holidays
            choices = [""]
            if person["shift"]:
                choices.extend(shifts)
            if day["weekday"] < 5:
                choices.extend(["+", "L"])
            if old == "P":
                choices = ["P"]
            elif holiday and day["weekday"] < 5 and (not person["shift"] or old not in (*shifts, "1,3")):
                choices = ["L"]
            cells = {c: model.new_bool_var("") for c in choices}
            model.add_exactly_one(list(cells.values()))
            row.append(cells)
            preferred = person["base"][i]
            for code, var in cells.items():
                cost = 0 if code == preferred else 10
                if old == "1,3" and code != "1":
                    cost += 25
                if code in shifts and code not in old.split(","):
                    cost += 18
                if code == "L":
                    cost = 0 if holiday else 10 + min(
                        (abs(i-j) for j,d in enumerate(days) if d["date"] in holidays), default=0)
                costs.append(cost * var)
        model.add(sum(v for cells in row for c,v in cells.items() if c in (*shifts, "+")) == target)
        model.add(sum(c.get("L", 0) for c in row) == data["leave"])
    for i, day in enumerate(days):
        for code, minimum in zip(shifts, day["minimum"]):
            eligible = [row[i][code] for row in rows.values() if code in row[i]]
            if len(eligible) < minimum:
                return {"error": "staff", "date": day["date"], "shift": code}
            model.add(sum(eligible) >= minimum)
            if "maximum" in day:
                model.add(sum(eligible) <= day["maximum"][int(code)-1])
    if sum(sum(d["minimum"]) for d in days) > sum(
        data["quota"] - p["source"].count("P") for p in people if p["shift"]
    ):
        return {"error": "capacity"}
    model.minimize(sum(costs))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 20
    solver.parameters.num_search_workers = 4
    status = solver.solve(model)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {"error": "conflict" if status == cp_model.INFEASIBLE else "timeout"}
    return {"rows": {pid: [next(c for c,v in cells.items() if solver.value(v))
                           for cells in row] for pid,row in rows.items()}}
