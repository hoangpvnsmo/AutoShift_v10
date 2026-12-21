import { otherRole } from "./other.js";
import { linkStatements, accountConflict } from "./accounts.js";
import { audit } from "./year-data.js";

export function photoStatements(db, id, photo, actor) {
  if (photo === undefined) return [];
  return [
    db.prepare("UPDATE employees SET photo=? WHERE employee_id=?").bind(photo,id),
    audit(db, actor, photo === null ? "Xóa ảnh nhân sự" : "Cập nhật ảnh nhân sự", "#" + id),
  ];
}

// Build personnel data for the frontend
export function formatPersonnel(data, admin) {
  const { employees, staff, profiles, changes, accounts } = data;

  const directory = new Map(profiles.map((p) => [p.employee_id, p]));

  const independent = profiles.filter(
    (p) => p.standalone && !Object.hasOwn(employees, p.employee_id),
  );

  const ids = [
    ...new Set([
      ...Object.keys(staff).map(Number),
      ...independent.map((p) => p.employee_id),
      ...profiles.filter(p => p.is_other).map(p => p.employee_id),
    ]),
  ];
  const rank = id => directory.get(id)?.display_order ?? Number.MAX_SAFE_INTEGER;
  ids.sort((a, b) => rank(a) - rank(b) || a - b);
  const people = ids.map((id) => {
    const profile = directory.get(id);
    const info = staff[id] || {};

    return {
      id,
      name: profile?.name ?? employees[id] ?? `#${id}`,
      job_title: profile?.job_title ?? "",

      role: profile?.is_other && (!info.role || info.role === "INACTIVE") ? "OTHER" : info.role ?? "INACTIVE",
      leader: Boolean(info.leader),
      can_night: Boolean(info.can_night),
      can_morning: Boolean(info.can_morning),
      can_afternoon: Boolean(info.can_afternoon),
      admin_support: Boolean(info.admin_support),
      admin_holiday_support: Boolean(info.admin_holiday_support),

      starts_on: info.starts_on ?? null,
      ends_before: info.ends_before ?? null,

      standalone: independent.some((p) => p.employee_id === id),

      ...(admin
        ? {
            profile_revision: profile?.profile_revision ?? null,
            email: profile?.email ?? "",
            notify_all_swaps: Boolean(profile?.notify_all_swaps),
          }
        : {}),
    };
  });

  const pending = changes.map((change) => {
    const payload = JSON.parse(change.payload_json);

    return {
      id: change.id,
      year: change.year,
      employee_id: change.employee_id,
      effective_from: change.effective_from,
      state: change.state,

      person: {
        employee_id: change.employee_id,
        name:
          directory.get(change.employee_id)?.name ??
          payload.name ??
          employees[change.employee_id] ??
          `#${change.employee_id}`,
        role: payload.role,
      },
    };
  });

  return {
    people,
    pending,
    accounts: admin ? accounts : [],
  };
}

// Read personnel for a selected month
export async function readPersonnel(db, year, month, user) {
  const admin = user.role === "admin";
  const day = `${month}-01`;

  const statements = [
    db
      .prepare(
        `
      SELECT
       y.generation,
        json_extract(
          y.context_json, '$.employees'
        ) AS employees_json,
        d.staff_json
      FROM years y
      LEFT JOIN year_context_days d
        ON d.year = y.year AND d.day = ?
      WHERE y.year = ?
    `,
      )
      .bind(day, year),

    db
      .prepare(
        `
      SELECT
        employee_id, name, email,
        job_title, notify_all_swaps, standalone,profile_revision,display_order, ${otherRole} AS is_other
      FROM employee_profiles
      WHERE year = ?
      ORDER BY display_order,employee_id
    `,
      )
      .bind(day, year),

    db
      .prepare(
        `
      SELECT
        id, year, employee_id,
        effective_from, state, payload_json
      FROM personnel_changes
      WHERE year = ? AND state = 'pending'
      ORDER BY effective_from, id
    `,
      )
      .bind(year),
  ];

  if (admin) {
    statements.push(
      db.prepare(`
      SELECT
        id, username, name, access_email,
        role, employee_id, active
      FROM users
      ORDER BY id
    `),
      db.prepare(`SELECT e.employee_id AS id,e.name,e.photo IS NOT NULL AS has_photo,
        EXISTS(SELECT 1 FROM employee_profiles p WHERE p.employee_id=e.employee_id AND p.year=?) AS in_year
        FROM employees e ORDER BY e.employee_id`).bind(year),
    );
  }

  const results = await db.batch(statements);

  const row = results[0].results[0];

  if (!row) {
    return null;
  }

  if (row.staff_json === null || row.employees_json === null) {
    throw new Error("Incomplete personnel context");
  }

  const result = formatPersonnel(
    {
      employees: JSON.parse(row.employees_json),
      staff: JSON.parse(row.staff_json),
      profiles: results[1].results,
      changes: results[2].results,
      accounts: admin ? results[3].results : [],
    },
    admin,
  );
  return {
    ...result,
    ...(admin ? {directory:results[4].results, order:results[1].results.map(p=>p.employee_id)} : {}),
    year,
    month,
    generation: row.generation,
  };
}

export async function createDraftPersonnel(db, year, person, actor) {
  const id = person.employee_id;
  const jsonPath = `$."${id}"`;

  const [years, profiles, daily] = await db.batch([
    db
      .prepare(
        `
      SELECT *
      FROM years
      WHERE year = ?
    `,
      )
      .bind(year),

    db
      .prepare(
        `
      SELECT EXISTS (
        SELECT 1 FROM employee_profiles
        WHERE year = ? AND employee_id = ?

        UNION ALL

        SELECT 1 FROM personnel_changes
        WHERE year = ? AND employee_id = ?
          AND state = 'pending'
      ) AS taken
    `,
      )
      .bind(year, id, year, id),

    db
      .prepare(
        `
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(
          json_type(staff_json, ?) IS NOT NULL
        ), 0) AS occupied
      FROM year_context_days
      WHERE year = ?
    `,
      )
      .bind(jsonPath, year),
  ]);

  const row = years.results[0];

  if (!row) {
    return { status: "missing" };
  }

  const other = person.role === "OTHER";
  const locked = row.current_revision_id !== null ||
    row.base_revision_id !== null || row.input_status !== "draft";
  if (!other && locked) {
    return { status: "locked" };
  }

  const context = JSON.parse(row.context_json);

  if (
    profiles.results[0].taken ||
    daily.results[0].occupied ||
    Object.hasOwn(context.employees, id)
  ) {
    return { status: "duplicate" };
  }

  if (daily.results[0].total !== context.days.length) {
    throw new Error("Incomplete year context");
  }

  const standalone = other || person.role === "INACTIVE";

  const condition = other ? "year = ? AND generation = ?" : `
    year = ? AND generation = ?
    AND input_status = 'draft'
    AND current_revision_id IS NULL
    AND base_revision_id IS NULL
  `;

  const guard = `
    EXISTS (
      SELECT 1 FROM years
      WHERE ${condition}
    )
  `;

  const version = [year, row.generation];

  const statements = [
    // Explicit choice of a returning person. A stale suggestion must never
    // attach a new hire to an existing ID, even with identical names.
    db.prepare(`INSERT INTO write_guard(id,ok)
      SELECT 1,0 WHERE EXISTS(SELECT 1 FROM employees WHERE employee_id=?)<>?`)
      .bind(id,Number(person.reuse === true)),
    // A reused ID must not silently give a different person access to this year.
    db.prepare(`INSERT INTO write_guard(id,ok)
      SELECT 1, CASE WHEN ${guard} AND NOT EXISTS(
        SELECT 1 FROM users WHERE employee_id=? AND name<>?
      ) THEN 1 ELSE 0 END`).bind(...version, id, person.name),
    db.prepare("DELETE FROM write_guard WHERE id=1"),
    // Save personnel profile
    db
      .prepare(
        `
      INSERT INTO employee_profiles (
        year, employee_id, name, email,
        job_title, notify_all_swaps, standalone
      )
      SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE ${guard}
    `,
      )
      .bind(
        year,
        id,
        person.name,
        person.email,
        person.job_title,
        Number(person.notify_all_swaps),
        Number(standalone),
        ...version,
      ),
  ];

  if (other) {
    statements.push(db.prepare(
      "INSERT INTO personnel_changes(year,employee_id,effective_from,payload_json,state,created_by) VALUES(?,?,?,?,'applied',?)"
    ).bind(year, id, person.effective_from, JSON.stringify({ role: "OTHER" }), actor.username));
  }
  if (!standalone) {
    context.employees[id] = person.name;

    const staff = {
      employee_id: id,
      role: person.role,
      leader: person.leader,
      can_night: person.can_night,
      can_morning: person.can_morning,
      can_afternoon: person.can_afternoon,
      admin_support: person.admin_support,
      admin_holiday_support: person.admin_holiday_support,
      starts_on: person.effective_from,
      ends_before: null,
    };

    // Add permissions from the effective date
    statements.push(
      db
        .prepare(
          `
      UPDATE year_context_days
      SET staff_json = json_set(
        staff_json, ?, json(?)
      )
      WHERE year = ? AND day >= ?
        AND ${guard}
    `,
        )
        .bind(
          jsonPath,
          JSON.stringify(staff),
          year,
          person.effective_from,
          ...version,
        ),
    );

    // Preserve V8 behavior for new ADMIN staff
    if (person.role === "ADMIN") {
      const inactive = {
        ...staff,
        role: "INACTIVE",
        leader: false,
        can_night: false,
        can_morning: false,
        can_afternoon: false,
        admin_support: false,
        admin_holiday_support: false,
      };

      statements.push(
        db
          .prepare(
            `
        UPDATE year_context_days
        SET staff_json = json_set(
          staff_json, ?, json(?)
        )
        WHERE year = ? AND day < ?
          AND ${guard}
      `,
          )
          .bind(
            jsonPath,
            JSON.stringify(inactive),
            year,
            person.effective_from,
            ...version,
          ),
      );
    }

    // Initialize monthly work quota
    for (const month of Object.keys(context.months)) {
      if (month >= person.effective_from.slice(0, 7)) {
        context.standard_work[month][id] = context.months[month].standard_work;
      }
    }

    // Record applied staffing change
    const change = {
      ...staff,
      name: person.name,
      effective_from: person.effective_from,
    };

    delete change.starts_on;
    delete change.ends_before;

    statements.push(
      db
        .prepare(
          `
      INSERT INTO personnel_changes (
        year, effective_from, employee_id,
        payload_json, state, created_by
      )
      SELECT ?, ?, ?, ?, 'applied', ?
      WHERE ${guard}
    `,
        )
        .bind(
          year,
          person.effective_from,
          id,
          JSON.stringify(change),
          actor.username,
          ...version,
        ),
    );
  }

  // Audit event
  statements.push(
    db
      .prepare(
        `
    INSERT INTO events (
      created_at, actor, actor_user_id,
      action, month, detail
    )
    SELECT ?, ?, ?, ?, ?, ?
    WHERE ${guard}
  `,
      )
      .bind(
        new Date().toISOString(),
        actor.username,
        actor.id,
        "Thêm nhân sự",
        standalone ? null : person.effective_from.slice(0, 7),
        `${year} - #${id}`,
        ...version,
      ),
  );

  statements.push(...photoStatements(db, id, person.photo, actor), ...linkStatements(db, person.account, actor));

  // A display-only profile does not invalidate an in-flight solver job.
  if (!other) statements.push(
    db
      .prepare(
        `
    UPDATE years
    SET
      context_json = ?,
      generation = generation + 1
    WHERE ${condition}
  `,
      )
      .bind(JSON.stringify(context), ...version),
  );

  let results;
  try {
    results = await db.batch(statements);
  } catch (error) {
    return { status: "conflict", detail: accountConflict(error) };
  }

  if (!other && results.at(-1).meta.changes !== 1) {
    return { status: "conflict" };
  }

  return {
    status: "ok",
    generation: row.generation + Number(!other),
    profile: true,
    schedule: standalone ? "unchanged" : "applied",
  };
}

export async function updatePersonnelProfile(db, year, id, profile, actor) {
  const values = [
    profile.name,
    profile.email,
    profile.job_title,
    Number(profile.notify_all_swaps),
  ];

  const condition = `
    year = ? AND employee_id = ?
    AND profile_revision = ?
    AND (
      name IS NOT ?
      OR email IS NOT ?
      OR job_title IS NOT ?
      OR notify_all_swaps IS NOT ?
    )
  `;

  const guard = [year, id, profile.profile_revision, ...values];

  const [audit, updated, current] = await db.batch([
    // Audit only when profile actually changes
    db
      .prepare(
        `
      INSERT INTO events (
        created_at, actor, actor_user_id,
        action, detail
      )
      SELECT ?, ?, ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM employee_profiles
        WHERE ${condition}
      )
    `,
      )
      .bind(
        new Date().toISOString(),
        actor.username,
        actor.id,
        "Cập nhật hồ sơ nhân sự",
        `${year} - #${id}`,
        ...guard,
      ),

    // Update profile using optimistic locking
    db
      .prepare(
        `
      UPDATE employee_profiles
      SET
        name = ?,
        email = ?,
        job_title = ?,
        notify_all_swaps = ?,
        profile_revision = profile_revision + 1
      WHERE ${condition}
    `,
      )
      .bind(...values, ...guard),

    db
      .prepare(
        `
      SELECT profile_revision
      FROM employee_profiles
      WHERE year = ? AND employee_id = ?
    `,
      )
      .bind(year, id),
    db.prepare(`UPDATE users SET name=? WHERE employee_id=? AND name<>?
      AND changes()=1`)
      .bind(profile.name, id, profile.name),
  ]);

  if (updated.meta.changes >= 1) {
    return {
      status: "ok",
      profile: true,
      schedule: "unchanged",
      profile_revision: profile.profile_revision + 1,
    };
  }

  const row = current.results[0];

  if (!row) {
    return { status: "missing" };
  }

  if (row.profile_revision !== profile.profile_revision) {
    return { status: "conflict" };
  }

  return {
    status: "ok",
    profile: false,
    schedule: "unchanged",
    profile_revision: row.profile_revision,
  };
}
