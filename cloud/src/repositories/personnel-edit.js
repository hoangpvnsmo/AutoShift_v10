import { photoStatements } from "./personnel.js";
import { otherRole } from "./other.js";
import { linkStatements, accountConflict } from "./accounts.js";
import { mergeContext, splitContext, prepareDailyWrites } from "./context.js";

import {
  planStaffingEdit,
  planStandaloneStaffingEdit,
} from "../services/staffing.js";

export async function savePersonnelEdit(
  db,
  year,
  id,
  profile,
  staffing,
  expectedGeneration,
  actor,
  account = null,
) {
  const queries = [
    db
      .prepare(
        `
      SELECT * FROM years WHERE year = ?
    `,
      )
      .bind(year),

    db
      .prepare(
        `
      SELECT *, ${otherRole} AS is_other FROM employee_profiles
      WHERE year = ? AND employee_id = ?
    `,
      )
      .bind(staffing?.effective_from ?? null, year, id),
  ];

  if (staffing) {
    queries.push(
      db
        .prepare(
          `
        SELECT day, staff_json, demands_json
        FROM year_context_days
        WHERE year = ? ORDER BY day
      `,
        )
        .bind(year),

      db
        .prepare(
          `
        SELECT id, payload_json
        FROM personnel_changes
        WHERE year = ? AND employee_id = ?
          AND effective_from = ?
          AND state = 'pending'
      `,
        )
        .bind(year, id, staffing.effective_from),
    );
  }

  const results = await db.batch(queries);
  const row = results[0].results[0];
  const old = results[1].results[0];

  if (!row || !old) {
    return { status: "missing" };
  }

  if (
    old.profile_revision !== profile.profile_revision ||
    (staffing && row.generation !== expectedGeneration)
  ) {
    return { status: "conflict" };
  }

  const other = staffing?.role === "OTHER";
  const displayChanged = staffing && other !== Boolean(old.is_other);
  const profileChanged =
    Boolean(displayChanged) || old.name !== profile.name ||
    old.email !== profile.email ||
    old.job_title !== profile.job_title ||
    Boolean(old.notify_all_swaps) !== profile.notify_all_swaps;

  let plan = {
    schedule: "unchanged",
  };

  let existing = null;
  let scheduleChanged = false;
  let onboarding = false;

  if (staffing) {
    const context = mergeContext(row.context_json, results[2].results);

    onboarding = !Object.hasOwn(context.employees, id);

    if (onboarding && !old.standalone) {
      return { status: "unsupported" };
    }

    const pending = results[3].results;

    if (pending.length > 1) {
      return { status: "conflict" };
    }

    existing = pending[0];

    try {
      const hasAnnual =
        row.current_revision_id !== null || row.base_revision_id !== null;

      const solverChange = other ? { ...staffing, role: "INACTIVE" } : staffing;
      plan = onboarding
        ? planStandaloneStaffingEdit(
            context,
            id,
            profile.name,
            solverChange,
            hasAnnual,
          )
        : planStaffingEdit(context, id, solverChange, hasAnnual);
      if (other && plan.change) plan.change.role = "OTHER";
    } catch (error) {
      return {
        status: "invalid",
        detail: error.message,
      };
    }

    scheduleChanged = plan.schedule !== "unchanged";

    if (existing && plan.schedule === "applied") {
      return { status: "conflict" };
    }

    if (existing && plan.schedule === "pending") {
      const previous = JSON.parse(existing.payload_json);

      scheduleChanged = Object.keys(plan.change).some(
        (key) => previous[key] !== plan.change[key],
      );
    }

    if (existing && plan.schedule === "unchanged") {
      if (displayChanged) return { status: "conflict" };
      plan.schedule = "pending";
    }
  }

  if (!profileChanged && !scheduleChanged && !account && profile.photo === undefined) {
    return {
      status: "ok",
      profile: false,
      schedule: plan.schedule,
      generation: row.generation,
      profile_revision: old.profile_revision,
    };
  }

  // Assert snapshot is still current
  const statements = [
    db
      .prepare(
        `
      INSERT INTO write_guard (id, ok)
      SELECT 1, CASE WHEN
        EXISTS (
          SELECT 1 FROM years
          WHERE year = ? AND generation = ?
            AND base_revision_id IS ?
            AND current_revision_id IS ?
            AND input_status = ?
        )
        AND EXISTS (
          SELECT 1 FROM employee_profiles
          WHERE year = ? AND employee_id = ?
            AND profile_revision = ?
        )
      THEN 1 ELSE 0 END
    `,
      )
      .bind(
        year,
        row.generation,
        row.base_revision_id,
        row.current_revision_id,
        row.input_status,
        year,
        id,
        old.profile_revision,
      ),
  ];

  // Update personal profile
  if (profileChanged) {
    statements.push(
      db
        .prepare(
          `
      UPDATE employee_profiles
      SET name = ?, email = ?, job_title = ?,
          notify_all_swaps = ?,
          profile_revision = profile_revision + 1
      WHERE year = ? AND employee_id = ?
    `,
        )
        .bind(
          profile.name,
          profile.email,
          profile.job_title,
          Number(profile.notify_all_swaps),
          year,
          id,
        ),
    );
  }

  if (displayChanged && !scheduleChanged && plan.schedule === "unchanged") {
    statements.push(db.prepare(
      "INSERT INTO personnel_changes(year,employee_id,effective_from,payload_json,state,created_by) VALUES(?,?,?,?,'applied',?)"
    ).bind(year, id, staffing.effective_from, JSON.stringify({ role: staffing.role }), actor.username));
  }

  // Update scheduling information
  if (scheduleChanged) {
    const payload = JSON.stringify(plan.change);

    if (existing) {
      statements.push(
        db
          .prepare(
            `
        UPDATE personnel_changes
        SET payload_json = ?, created_by = ?
        WHERE id = ? AND state = 'pending'
      `,
          )
          .bind(payload, actor.username, existing.id),
      );
    } else {
      statements.push(
        db
          .prepare(
            `
        INSERT INTO personnel_changes (
          year, employee_id, effective_from,
          payload_json, state, created_by
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `,
          )
          .bind(
            year,
            id,
            staffing.effective_from,
            payload,
            plan.schedule,
            actor.username,
          ),
      );
    }

    if (plan.schedule === "applied") {
      if (onboarding) {
        statements.push(
          db
            .prepare(
              `
      UPDATE employee_profiles
      SET standalone = 0
      WHERE year = ? AND employee_id = ?
    `,
            )
            .bind(year, id),
        );
      }

      const { baseJson, rows } = splitContext(plan.context);

      const dailyRows = rows.filter(
        (r) => onboarding || r.day >= staffing.effective_from,
      );

      statements.push(
        ...prepareDailyWrites(db, year, row.generation, dailyRows),
      );

      statements.push(
        db
          .prepare(
            `
    UPDATE years
    SET context_json = ?,
        generation = generation + 1,
        input_status = 'draft'
    WHERE year = ?
  `,
          )
          .bind(baseJson, year),
      );
    } else {
      statements.push(
        db
          .prepare(
            `
    UPDATE years
    SET generation = generation + 1
    WHERE year = ?
  `,
          )
          .bind(year),
      );
    }
  }

  // Audit log
  if (profileChanged || scheduleChanged) statements.push(
    db
      .prepare(
        `
    INSERT INTO events (
      created_at, actor, actor_user_id,
      action, month, detail
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `,
      )
      .bind(
        new Date().toISOString(),
        actor.username,
        actor.id,
        "Chỉnh sửa nhân sự",
        scheduleChanged ? staffing.effective_from.slice(0, 7) : null,
        `${year} - #${id}; profile=${profileChanged}; schedule=${plan.schedule}`,
      ),
  );

  // Release transaction guard
  statements.push(
    db.prepare(`
    DELETE FROM write_guard WHERE id = 1
  `),
  );

  statements.push(...photoStatements(db, id, profile.photo, actor), ...linkStatements(db, account, actor));
  if (!account && profile.name !== old.name)
    statements.push(db.prepare("UPDATE users SET name=? WHERE employee_id=?").bind(profile.name,id));
  try {
    await db.batch(statements);
  } catch (error) {
    return { status: "conflict", detail: accountConflict(error) };
  }

  return {
    status: "ok",
    profile: profileChanged,
    schedule: plan.schedule,
    generation: row.generation + Number(scheduleChanged),
    profile_revision: old.profile_revision + Number(profileChanged),
  };
}
export async function cancelPendingChange(db, id, actor) {
  const results = await db.batch([
    // Audit log
    db
      .prepare(
        `
      INSERT INTO events (
        created_at, actor, actor_user_id,
        action, month, detail
      )
      SELECT ?, ?, ?, ?,
        substr(c.effective_from, 1, 7),
        CAST(c.id AS TEXT)
      FROM personnel_changes c
      JOIN years y ON y.year = c.year
      WHERE c.id = ? AND c.state = 'pending'
    `,
      )
      .bind(
        new Date().toISOString(),
        actor.username,
        actor.id,
        "Hủy thay đổi quyền đi ca",
        id,
      ),

    // Invalidate previous solver input
    db
      .prepare(
        `
      UPDATE years
      SET generation = generation + 1
      WHERE year IN (
        SELECT year FROM personnel_changes
        WHERE id = ? AND state = 'pending'
      )
    `,
      )
      .bind(id),

    // Remove pending change
    db
      .prepare(
        `
      DELETE FROM personnel_changes
      WHERE id = ? AND state = 'pending'
      AND EXISTS (
        SELECT 1 FROM years
        WHERE year = personnel_changes.year
      )
    `,
      )
      .bind(id),
  ]);

  return {
    status: results[2].meta.changes === 1 ? "ok" : "missing",
  };
}
