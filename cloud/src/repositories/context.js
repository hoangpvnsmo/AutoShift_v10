import { configureMonth, monthRows, historyDates } from "../services/shifts.js";
import { liveRoster } from "../services/operations.js";
import { makeDraftContext } from "../services/years.js";
import { otherAt } from "./other.js";

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Validate daily context structure
function validateDayMaps(days, staff, demands) {
  if (
    !Array.isArray(days) ||
    days.length === 0 ||
    new Set(days).size !== days.length ||
    days.some(
      (day) => typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day),
    )
  ) {
    throw new Error("Invalid context.days");
  }

  for (const map of [staff, demands]) {
    if (
      !isObject(map) ||
      Object.keys(map).length !== days.length ||
      days.some((day) => !Object.hasOwn(map, day) || !isObject(map[day]))
    ) {
      throw new Error("Staff or demands do not match context.days");
    }
  }
}

// Split context for database storage
export function splitContext(context) {
  const { staff, demands, ...base } = context;

  validateDayMaps(base.days, staff, demands);

  return {
    baseJson: JSON.stringify(base),

    rows: base.days.map((day) => ({
      day,
      staff_json: JSON.stringify(staff[day]),
      demands_json: JSON.stringify(demands[day]),
    })),
  };
}

// Restore original context structure
export function mergeContext(baseJson, rows) {
  const base = JSON.parse(baseJson);

  if (
    !isObject(base) ||
    Object.hasOwn(base, "staff") ||
    Object.hasOwn(base, "demands")
  ) {
    throw new Error("Invalid split context metadata");
  }

  const staff = Object.fromEntries(
    rows.map((row) => [row.day, JSON.parse(row.staff_json)]),
  );

  const demands = Object.fromEntries(
    rows.map((row) => [row.day, JSON.parse(row.demands_json)]),
  );

  if (Object.keys(staff).length !== rows.length) {
    throw new Error("Duplicate context day");
  }

  validateDayMaps(base.days, staff, demands);

  return {
    ...base,
    staff,
    demands,
  };
}

// Read a complete year context from D1
export async function readYearContext(db, year) {
  const [years, daily] = await db.batch([
    db
      .prepare(
        `
      SELECT year, generation, context_json
      FROM years
      WHERE year = ?1
    `,
      )
      .bind(year),

    db
      .prepare(
        `
      SELECT day, staff_json, demands_json
      FROM year_context_days
      WHERE year = ?1
      ORDER BY day
    `,
      )
      .bind(year),
  ]);

  const row = years.results[0];

  if (!row) {
    return null;
  }

  return {
    year: row.year,
    generation: row.generation,

    context: mergeContext(row.context_json, daily.results),
  };
}

// Validate full calendar year
function validateFullYear(year, context) {
  if (!Number.isInteger(year) || year < 1900 || year > 9999) {
    throw new Error("Invalid year");
  }

  const days = [];

  const date = new Date(Date.UTC(year, 0, 1));

  while (date.getUTCFullYear() === year) {
    days.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() + 1);
  }

  if (
    context.start !== days[0] ||
    context.end !== days.at(-1) ||
    !Array.isArray(context.days) ||
    context.days.length !== days.length ||
    days.some((day, i) => context.days[i] !== day)
  ) {
    throw new Error("Context must cover the full year");
  }
}

// Prepare daily context statements
export function prepareDailyWrites(db, year, generation, rows) {
  const statements = [];
  const chunkSize = 25;

  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);

    const placeholders = chunk.map(() => "(?, ?, ?)").join(", ");

    const values = chunk.flatMap((row) => [
      row.day,
      row.staff_json,
      row.demands_json,
    ]);

    statements.push(
      db
        .prepare(
          `
        WITH incoming(day, staff_json, demands_json)
        AS (VALUES ${placeholders})

        INSERT INTO year_context_days (
          year, day, staff_json, demands_json
        )

        SELECT ?, day, staff_json, demands_json
        FROM incoming

        WHERE EXISTS (
          SELECT 1 FROM years
          WHERE year = ? AND generation = ?
        )

        ON CONFLICT(year, day) DO UPDATE SET
          staff_json = excluded.staff_json,
          demands_json = excluded.demands_json

        WHERE
          year_context_days.staff_json
            <> excluded.staff_json
          OR year_context_days.demands_json
            <> excluded.demands_json
      `,
        )
        .bind(...values, year, year, generation),
    );
  }

  return statements;
}

// Only a fresh draft inherits staff. Snapshot imports keep their own roster.
export async function createDraftYear(db, year, actor) {
  const context = makeDraftContext(year);
  const previous = year - 1;
  const last = previous + "-12-31";
  const source = await db.prepare(`
    SELECT y.generation,y.demo,y.context_json,d.staff_json,
      (SELECT json_group_object(e.employee_id,e.name) FROM employees e
       JOIN json_each(d.staff_json) j ON e.employee_id=CAST(j.key AS INTEGER)) AS names
    FROM years y LEFT JOIN year_context_days d ON d.year=y.year AND d.day=?
    WHERE y.year=?`).bind(last,previous).first();
  if (!source) return createYearContext(db, year, context, actor);
  if (!source.staff_json) throw new Error("Missing December staff");

  const names = JSON.parse(source.names);
  for (const [id, person] of Object.entries(JSON.parse(source.staff_json))) {
    if (!["SHIFT","ADMIN"].includes(person.role) ||
        (person.ends_before && person.ends_before <= context.start)) continue;
    if (!names[id]) throw new Error("Missing employee identity");
    context.employees[id] = names[id];
    const initial = { ...person, employee_id: Number(id), starts_on: context.start, ends_before: null };
    for (const day of context.days) context.staff[day][id] = initial;
    for (const month of Object.values(context.standard_work)) month[id] = null;
  }
  // Carry the monthly template only, never last year's holiday dates, exceptions or job pointers.
  const prior=JSON.parse(source.context_json);
  const inputs=await db.prepare("SELECT day,demands_json FROM year_context_days WHERE year=? ORDER BY day").bind(previous).all();
  prior.demands=Object.fromEntries(inputs.results.map(d=>[d.day,JSON.parse(d.demands_json)]));
  for(const [month,cfg] of Object.entries(context.months)){
    const old=previous+month.slice(4);
    const rules=prior.months[old]?.rules;
    if(!rules?.shift_hours || !prior.demands[old+"-01"]?.[3]) continue;
    for(const k of ["max_consecutive_nights","max_consecutive_shift_days","min_rest_hours","forbidden_transitions","admin_holiday_work"])
      cfg.rules[k]=rules[k];
    configureMonth(context,month,monthRows(prior,old),null);
  }
  const december=previous+"-12";
  const published=await db.prepare(`SELECT o.current,o.revision,o.official_changes_json,v.schedule_json
    FROM operation_months o JOIN month_versions v ON v.id=o.current WHERE o.month=?`).bind(december).first();
  if(published && prior.months[december].rules.shift_hours){
    const {live}=liveRoster(JSON.parse(published.schedule_json),JSON.parse(published.official_changes_json),[]);
    const dates=historyDates({...context,boundary_months:{[december]:prior.months[december]}});
    const days=await db.prepare("SELECT day,staff_json FROM year_context_days WHERE year=? AND day>=?").bind(previous,dates[0]).all();
    if(dates.every(d=>live[d] && Object.values(live[d]).every(c=>["1","2","3","OFF","T","CT","DT","BKD"].includes(c)))){
      context.boundary_months[december]=prior.months[december];
      for(const d of days.results){
        context.boundary[d.day]=live[d.day];
        context.boundary_staff[d.day]=JSON.parse(d.staff_json);
        context.boundary_sources[d.day]=published.current;
      }
    }
  }
  // Copy only annual contact fields. The insert trigger also rejects a concurrent rename.
  const staff = JSON.stringify(context.employees);
  const writes = [
    ...(published ? [db.prepare("INSERT INTO write_guard(id,ok) SELECT 1,0 WHERE NOT EXISTS(SELECT 1 FROM operation_months WHERE month=? AND current=? AND revision=?)")
      .bind(december,published.current,published.revision)] : []),
    db.prepare(`INSERT INTO write_guard(id,ok) SELECT 1,0 WHERE NOT EXISTS(
      SELECT 1 FROM years WHERE year=? AND generation=? AND demo=?)`)
      .bind(previous,source.generation,source.demo),
    db.prepare(`INSERT INTO employee_profiles(year,employee_id,name,email,job_title,notify_all_swaps,standalone,display_order)
      SELECT ?,CAST(j.key AS INTEGER),j.value,coalesce(p.email,''),coalesce(p.job_title,''),coalesce(p.notify_all_swaps,0),0,p.display_order
      FROM json_each(?) j LEFT JOIN employee_profiles p ON p.year=? AND p.employee_id=CAST(j.key AS INTEGER)
      UNION ALL
      SELECT ?,employee_id,name,email,job_title,notify_all_swaps,1,display_order
      FROM employee_profiles WHERE year=? AND ${otherAt("?")}
      AND employee_id NOT IN (SELECT CAST(key AS INTEGER) FROM json_each(?))`)
      .bind(year,staff,previous,year,previous,last,staff),
    db.prepare(`INSERT INTO personnel_changes(year,employee_id,effective_from,payload_json,state,created_by)
      SELECT year,employee_id,?,json_object('role','OTHER'),'applied',? FROM employee_profiles
      WHERE year=? AND standalone=1`).bind(context.start,actor.username,year),
  ];
  return createYearContext(db, year, context, actor, writes, source.demo);
}

export async function createYearContext(db, year, context, actor, writes = [], demo = 0) {
  validateFullYear(year, context);

  if (!Number.isSafeInteger(actor?.id) || actor.id < 1 || !actor.username) {
    throw new Error("Invalid actor");
  }

  const { baseJson, rows } = splitContext(context);

  await db.batch([
    db
      .prepare(
        `
      INSERT INTO years (
        year, context_json, generation, demo
      )
      VALUES (?, ?, 0, ?)
    `,
      )
      .bind(year, baseJson, demo),
    ...writes,
    ...prepareDailyWrites(db, year, 0, rows),

    db
      .prepare(
        `
      INSERT INTO events (
        created_at,
        actor,
        actor_user_id,
        action,
        detail
      )
      VALUES (?, ?, ?, ?, ?)
    `,
      )
      .bind(
        new Date().toISOString(),
        actor.username,
        actor.id,
        "Tạo năm",
        String(year),
      ),
  ]);

  return { year, generation: 0 };
}

// Update an existing year safely
export async function replaceYearContext(
  db,
  year,
  expectedGeneration,
  context,
) {
  validateFullYear(year, context);

  if (
    !Number.isSafeInteger(expectedGeneration) ||
    expectedGeneration < 0 ||
    expectedGeneration >= Number.MAX_SAFE_INTEGER
  ) {
    throw new Error("Invalid generation");
  }

  const { baseJson, rows } = splitContext(context);

  const results = await db.batch([
    ...prepareDailyWrites(db, year, expectedGeneration, rows),

    db
      .prepare(
        `
      UPDATE years
      SET
        context_json = ?,
        generation = generation + 1
      WHERE year = ? AND generation = ?
    `,
      )
      .bind(baseJson, year, expectedGeneration),
  ]);

  const updated = results.at(-1);

  if (updated.meta.changes !== 1) {
    return null;
  }

  return {
    year,
    generation: expectedGeneration + 1,
  };
}
