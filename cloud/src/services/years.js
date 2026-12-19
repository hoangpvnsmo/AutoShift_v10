
export function vietnamToday(now = Date.now()) {
  const time = typeof now === "number" ? now : now.getTime();
  return new Date(time + 7 * 3600000).toISOString().slice(0, 10);
}

export function isValidYear(year) {
  return Number.isInteger(year) &&
    year >= 2000 &&
    year <= 2100;
}

export function makeDraftContext(year) {
  if (!isValidYear(year)) {
    throw new Error("Nam khong hop le");
  }

  const DAY = 86400000;

  const first = Date.UTC(year, 0, 1);
  const next = Date.UTC(year + 1, 0, 1);

  const iso = time =>
    new Date(time).toISOString().slice(0, 10);

  const days = [];

  for (let time = first; time < next; time += DAY) {
    days.push(iso(time));
  }

  const monthKeys = Array.from(
    { length: 12 },
    (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`
  );

  const makeMap = (keys, factory) =>
    Object.fromEntries(
      keys.map(key => [key, factory(key)])
    );

  // Month configuration is not yet provided
  const months = makeMap(monthKeys, month => ({
    month,
    rule_profile_id: null,
    profile_name: null,
    profile_revision: null,
    standard_work: null,
    rules: {},
    v0_id: null,
    v1_id: null,
    v2_id: null,
    v1_approved_at: null,
    v1_approved_by: null
  }));

  // Six days before and after the year
  const boundaryDays = [
    ...Array.from(
      { length: 6 },
      (_, i) => iso(first + (i - 6) * DAY)
    ),
    ...Array.from(
      { length: 6 },
      (_, i) => iso(next + i * DAY)
    )
  ];

  const boundaryMonths = [
    ...new Set(boundaryDays.map(day => day.slice(0, 7)))
  ];

  return {
    start: days[0],
    end: days.at(-1),
    days,

    employees: {},
    staff: makeMap(days, () => ({})),

    months,
    standard_work: makeMap(monthKeys, () => ({})),
    demands: makeMap(days, () => ({})),

    holidays: {},
    requests: [],
    overtime_entries: [],

    reference: {},
    reference_versions: {},

    boundary: makeMap(boundaryDays, () => ({})),
    boundary_staff: makeMap(boundaryDays, () => ({})),
    boundary_months: makeMap(boundaryMonths, () => null),
    boundary_sources: makeMap(boundaryDays, () => "MISSING"),

    warnings: [
      "Chưa hoàn thành cấu hình dữ liệu đầu vào."
    ]
  };
}

export function standardDays(ctx, month) {
  return ctx.days.filter(d=>d.startsWith(month) && !ctx.holidays[d] && (new Date(d).getUTCDay()+6)%7<5).length;
}

export function setQuota(ctx, month, value) {
  const cfg = ctx.months[month];
  const quotas = ctx.standard_work[month];
  for (const id of Object.keys(quotas))
    if (quotas[id]==null || quotas[id]===cfg.standard_work) quotas[id]=value;
  cfg.standard_work=value;
}
