// Only explicitly assigned OTHER profiles appear. Never infer from INACTIVE.
export const otherAt = (date, pending = "0") => `(SELECT json_extract(c.payload_json,'$.role')
  FROM personnel_changes c WHERE c.year=employee_profiles.year
  AND c.employee_id=employee_profiles.employee_id AND (c.state='applied' OR (${pending} AND c.state='pending'))
  AND c.effective_from<=${date} ORDER BY c.effective_from DESC,c.id DESC LIMIT 1)='OTHER'`;

export const otherRole = otherAt("?");

// Only decorate read models. Explicit OFF must survive a weekday default.
export function showOther(view, profiles, raw, holidays = {}, staff) {
  const saved = JSON.parse(raw ?? "{}");
  const known = new Set(view.employees.map(p => p.id));
  for (const { employee_id: id, name, job_title, is_other } of profiles) {
    if (!is_other || known.has(id)) continue;
    view.employees.push({
      id,
      name,
      ...(job_title ? { job_title } : {}),
      role: "OTHER",
      leader: false,
    });
    for (const [day, cells] of Object.entries(view.schedule)) {
      const entry = saved[day + ":" + id];
      const weekday = new Date(day).getUTCDay();
      const working = weekday !== 0 && weekday !== 6 && !Object.hasOwn(holidays, day);
      cells[id] = entry?.code ?? (working ? "T" : "OFF");
      if (staff?.[day]) staff[day][id] = { role: "OTHER" };
      if (view.before?.[day]) view.before[day][id] = cells[id];
      if (entry?.abroad != null && view.abroad) view.abroad[day + ":" + id] = entry.abroad;
      if (entry?.note && view.notes) view.notes[day + ":" + id] = entry.note;
    }
  }
  return view;
}
