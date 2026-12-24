// Local, one-time migration from a V8 snapshot. Never loaded by the Worker.
import { DatabaseSync } from "node:sqlite";
import { mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { getPlatformProxy } from "wrangler";
import {
  splitContext,
  prepareDailyWrites,
  readYearContext,
} from "../src/repositories/context.js";
import { isValidYear } from "../src/services/years.js";

const tables = [
  "web_meta",
  "years",
  "employee_profiles",
  "month_versions",
  "month_records",
  "year_revisions",
  "revision_months",
  "month_states",
  "registrations",
  "jobs",
  "settings",
  "personnel_changes",
  "extra_tasks",
  "events",
  "swap_requests",
  "job_audits",
  "operation_months",
  "operation_events",
  "operation_requests",
  "mail_outbox",
];

function requireValid(condition, reason) {
  if (!condition) throw new Error(reason);
}

export async function importV8(source, db) {
  source.exec("BEGIN");
  try {
    requireValid(
      source
        .prepare("SELECT value FROM web_meta WHERE key='schema_version'")
        .get()?.value === "7",
      "Expected V8 schema version 7",
    );
    requireValid(
      source.prepare("PRAGMA quick_check").get().quick_check === "ok" &&
        !source.prepare("PRAGMA foreign_key_check").get(),
      "Invalid SQLite snapshot",
    );
    requireValid(
      !source
        .prepare("SELECT 1 FROM jobs WHERE status IN ('running','queued')")
        .get(),
      "Active jobs in snapshot",
    );
    requireValid(
      !source
        .prepare(
          `SELECT 1 FROM years y WHERE
      (current_revision_id IS NOT NULL AND NOT EXISTS
        (SELECT 1 FROM year_revisions r WHERE r.id=y.current_revision_id AND r.year=y.year))
      OR (base_revision_id IS NOT NULL AND NOT EXISTS
        (SELECT 1 FROM year_revisions r WHERE r.id=y.base_revision_id AND r.year=y.year))`,
        )
        .get(),
      "Invalid year revision",
    );
    const counts = { year_context_days: 0 };
    const all = [...tables, "year_context_days"];
    const guard = (condition) =>
      db.prepare(
        "INSERT INTO write_guard(id,ok) SELECT 1,0 WHERE NOT (" +
          condition +
          ")",
      );
    const writes = [
      guard(
        all.map((t) => "NOT EXISTS(SELECT 1 FROM " + t + ")").join(" AND "),
      ),
    ];
    const schemas = await db.batch(
      tables.map((t) => db.prepare("PRAGMA table_info(" + t + ")")),
    );
    const checks = [];
    for (const [i, table] of tables.entries()) {
      // Only target identifiers are used in SQL. V8 must have all original columns.
      const fields = schemas[i].results
        .map((c) => c.name)
        .filter(
          (c) =>
            !["active_stage_id", "stage_id", "is_visible", "open_from", "heartbeat_at", "actor_user_id", "input_status", "profile_revision", "display_order", "other_proposed", "other_official", "abroad"].includes(c),
        );
      const columns = fields.join(",");
      const sql =
        "INSERT INTO " +
        table +
        "(" +
        columns +
        ") VALUES (" +
        fields.map(() => "?").join(",") +
        ")";
      counts[table] = 0;
      const filter =
        table === "web_meta"
          ? " WHERE key='operating_policy'"
          : table === "mail_outbox"
            ? " WHERE status IN ('sent','skipped')"
            : "";
      const order = schemas[i].results
        .filter((c) => c.pk)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name)
        .join(",");
      checks.push({ table, columns, filter, order });
      for (const row of source
        .prepare(
          "SELECT " + columns + " FROM " + table + filter + " ORDER BY rowid",
        )
        .iterate()) {
        let daily = [];
        if (table === "years") {
          const ctx = JSON.parse(row.context_json);
          const y = row.year;
          requireValid(
            isValidYear(y) &&
              ctx.start === y + "-01-01" &&
              ctx.end === y + "-12-31" &&
              ctx.days.length ===
                (Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / 86400000 &&
              ctx.days.every(
                (d, i) =>
                  d ===
                  new Date(Date.UTC(y, 0, i + 1)).toISOString().slice(0, 10),
              ),
            "Invalid year dates",
          );
          const { baseJson, rows } = splitContext(ctx);
          row.context_json = baseJson;
          daily = prepareDailyWrites(db, y, row.generation, rows);
          counts.year_context_days += rows.length;
        }
        if (table === "jobs") row.pid = null;
        if (table === "settings")
          requireValid(
            /^(annual|year_balance|repair|tet_repair|replan|calendar:\d{4})$/.test(
              row.workflow,
            ),
            "Unknown setting",
          );
        const values = fields.map((k) =>
          row[k] instanceof Uint8Array ? Array.from(row[k]) : row[k],
        );
        writes.push(db.prepare(sql).bind(...values), ...daily);
        counts[table]++;
      }
    }
    requireValid(counts.years > 0, "No years");
    // A fresh import runs after migrations, so legacy publication pointers need mapping here too.
    writes.push(
      db.prepare(`INSERT INTO schedule_stages(month,stage,version_id,metadata_json)
        SELECT month,'PUBLISH_2',coalesce(baseline,current),'{"legacy":true}' FROM operation_months
        WHERE current IS NOT NULL`),
      db.prepare(`UPDATE operation_months SET active_stage_id=(SELECT id FROM schedule_stages
        WHERE month=operation_months.month AND stage='PUBLISH_2') WHERE current IS NOT NULL`),
    );
    // Some older V8 years have names only in the solver context.
    writes.push(db.prepare(`INSERT INTO employees(employee_id,name)
      SELECT DISTINCT CAST(j.key AS INTEGER),j.value FROM years y,json_each(y.context_json,'$.employees') j
      WHERE NOT EXISTS(SELECT 1 FROM employee_profiles p WHERE p.year=y.year AND p.employee_id=CAST(j.key AS INTEGER))
      AND NOT EXISTS(SELECT 1 FROM employees e WHERE e.employee_id=CAST(j.key AS INTEGER) AND e.name=j.value)`));
    writes.push(
      guard(
        all
          .map((t) => "(SELECT COUNT(*) FROM " + t + ")=" + counts[t])
          .join(" AND "),
      ),
    );
    await db.batch(writes);
    // Re-read persisted values, including BLOBs and the expanded daily context.
    // Never include the contents or the differing keys in an error message.
    for (const { table, columns, filter, order } of checks) {
      const select = "SELECT " + columns + " FROM " + table;
      const expected = source
        .prepare(select + filter + " ORDER BY " + order)
        .all();
      const actual = (await db.prepare(select + " ORDER BY " + order).all())
        .results;
      requireValid(expected.length === actual.length, "Count mismatch");
      for (const [i, record] of expected.entries()) {
        if (table === "years") {
          const restored = await readYearContext(db, record.year);
          requireValid(
            isDeepStrictEqual(
              restored.context,
              JSON.parse(record.context_json),
            ),
            "Context mismatch",
          );
          delete record.context_json;
          delete actual[i].context_json;
        }
        if (table === "jobs") record.pid = null;
        for (const [key, value] of Object.entries(record)) {
          const same =
            value instanceof Uint8Array
              ? isDeepStrictEqual(Array.from(value), actual[i][key])
              : value === actual[i][key];
          requireValid(same, "Value mismatch");
        }
      }
    }
    return counts;
  } finally {
    source.exec("ROLLBACK");
  }
}

async function main() {
  const [input, folder] = process.argv.slice(2);
  if (!input || !folder)
    throw new Error("Expected a source and a new local folder");
  const source = new DatabaseSync(resolve(input), { readOnly: true });
  let platform;
  try {
    const target = resolve(folder);
    await mkdir(target);
    const migration = spawnSync(
      process.execPath,
      [
        resolve("node_modules/wrangler/bin/wrangler.js"),
        "d1",
        "migrations",
        "apply",
        "DB",
        "--local",
        "--persist-to",
        target,
        "--config",
        "./wrangler.json",
      ],
      { env: { ...process.env, CI: "true" } },
    );
    if (migration.status !== 0) throw new Error("Migration failed");
    platform = await getPlatformProxy({
      configPath: "./wrangler.json",
      persist: { path: join(target, "v3") },
      remoteBindings: false,
    });
    console.log(await importV8(source, platform.env.DB));
  } finally {
    source.close();
    await platform?.dispose();
  }
}

if (import.meta.main)
  main().catch(() => {
    console.error(
      "Import failed. Check the V8 schema, inactive jobs, year data and new target folder.",
    );
    process.exitCode = 1;
  });
