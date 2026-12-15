// AutoShift Cloud - Context Repository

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

// Create a new year

export async function createYearContext(db, year, context, actor) {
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
      VALUES (?, ?, 0, 0)
    `,
      )
      .bind(year, baseJson),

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
