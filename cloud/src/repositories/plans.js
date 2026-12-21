import { pendingKey, unlocked } from "./shifts.js";
import { check } from "../services/catalog.js";
import { isRepair } from "../services/planning.js";
import { audit, guardedWrite } from "./year-data.js";
import { currentGuard, sourceArgs } from "./solver.js";
import {
  readYearContext,
  splitContext,
  prepareDailyWrites,
} from "./context.js";

function validated(job) {
  check(
    job?.status === "succeeded" && job.result_id && !job.applied,
    "Phương án chưa hoàn tất hoặc đã áp dụng.",
    409,
  );
  const report = JSON.parse(job.report_json);
  check(
    report.validation?.valid && Object.hasOwn(report, "apply_before"),
    "Cần chạy lại để kiểm định phương án trên Cloud.",
    409,
  );
  check(
    report.apply_before === null ||
      Date.parse(report.apply_before) > Date.now(),
    "Ca cần thay đổi đã bắt đầu. Cần chạy lại.",
    409,
  );
}

function contextWrites(db, source, patch) {
  const { year, generation, context } = source;
  const { baseJson, rows } = splitContext({ ...context, ...patch });
  const writes =
    patch.staff || patch.demands
      ? prepareDailyWrites(db, year, generation, rows)
      : [];
  writes.push(
    db
      .prepare(
        "UPDATE years SET generation=generation+1,context_json=? WHERE year=?",
      )
      .bind(baseJson, year),
  );
  return writes;
}

export async function applyYear(db, user, id) {
  const job = await db
    .prepare("SELECT * FROM jobs WHERE id=?")
    .bind(id)
    .first();
  validated(job);
  const { year, workflow, result_id: rid } = job;
  check(
    ["annual", "replan", "year_balance"].includes(workflow),
    "Chỉ áp dụng phương án năm.",
  );
  const source = await readYearContext(db, year);
  check(source.generation === job.source_generation, "Nguồn năm đã đổi.", 409);
  const patch = JSON.parse(job.result_context_patch);
  const writes = contextWrites(db, source, patch);
  writes.push(
    db
      .prepare(
        "UPDATE years SET current_revision_id=?,base_revision_id=coalesce(base_revision_id,?) WHERE year=?",
      )
      .bind(rid, rid, year),
    db
      .prepare("UPDATE jobs SET applied=1,result_context_patch='{}' WHERE id=?")
      .bind(id),
  );
  let scope="[]";
  if (workflow === "replan") {
    const queued=await db.prepare("SELECT payload_json FROM settings WHERE workflow=?").bind(pendingKey(year)).first();
    const pending=JSON.parse(queued?.payload_json??"{}");
    scope=JSON.stringify(Object.keys(pending));
    for(const m of Object.keys(pending))
      check(patch.months?.[m]?.profile_revision===(source.context.months[m].profile_revision??0)+1,
        "Kết quả thiếu cấu hình ca. Cập nhật Solver và chạy lại.",409);
    writes.push(
      db.prepare("DELETE FROM settings WHERE workflow=?").bind(pendingKey(year)),
      db
        .prepare(
          `INSERT OR IGNORE INTO employee_profiles(year,employee_id,name)
      SELECT ?,CAST(key AS INTEGER),value FROM json_each(?)`,
        )
        .bind(
          year,
          JSON.stringify(patch.employees ?? source.context.employees),
        ),
      db
        .prepare(
          "UPDATE personnel_changes SET state='applied' WHERE year=? AND state='pending'",
        )
        .bind(year),
    );
  }
  writes.push(audit(db, user, "Áp dụng kế hoạch năm", year + " · #" + rid));
  await guardedWrite(
    db,
    currentGuard("succeeded") + " AND "+unlocked+
      ` AND (SELECT COUNT(*) FROM revision_months WHERE revision_id=?)=12
    AND NOT EXISTS(SELECT 1 FROM revision_months r JOIN month_states s ON s.month=r.month
      WHERE r.revision_id=? AND s.published_id IS NOT NULL AND s.published_id<>r.version_id)`,
    [...sourceArgs(job), id, scope, scope, rid, rid],
    writes,
  );
  return { ok: true };
}

export async function monthAction(db, user, month, body) {
  check(
    ["preview", "withdraw"].includes(body?.action) &&
      Number.isSafeInteger(body.revision),
  );
  const preview = body.action === "preview";
  if (preview) check(Number.isSafeInteger(body.expected_job_id));
  const year = Number(month.slice(0, 4));
  const [period, states, jobs, registrations] = await db.batch([
    db.prepare("SELECT * FROM operation_months WHERE month=?").bind(month),
    db.prepare("SELECT * FROM month_states WHERE month=?").bind(month),
    db
      .prepare("SELECT * FROM jobs WHERE id=? AND month=?")
      .bind(preview ? body.expected_job_id : null, month),
    db
      .prepare(
        "SELECT day,employee_id,code FROM registrations WHERE month=? ORDER BY day,employee_id",
      )
      .bind(month),
  ]);
  const op = period.results[0] ?? {
    revision: 0,
    epoch: 0,
    proposal_changes_json: "{}",
    imported: 0,
  };
  const st = states.results[0];
  check(
    st && !op.current && op.revision === body.revision &&
      !(op.active_stage_id && await db.prepare("SELECT 1 FROM schedule_stages WHERE id=? AND stage='PUBLISH_1'")
        .bind(op.active_stage_id).first()),
    "Lịch đã đổi hoặc đã công bố chính thức.",
    409,
  );
  const source = await readYearContext(db, year);
  const undo = JSON.parse(op.rollback_json ?? "null");
  const action = preview ? "Chọn lịch tối ưu" : "Bỏ chọn lịch tối ưu";
  let condition = `COALESCE((SELECT revision FROM operation_months WHERE month=?),0)=?
    AND NOT EXISTS(SELECT 1 FROM operation_months WHERE month=? AND current IS NOT NULL)`;
  const args = [month, op.revision, month];
  let published,
    proposal,
    baseline,
    changes,
    applied,
    rollback,
    sourceJob,
    imported,
    patch;
  if (preview) {
    const job = jobs.results[0];
    validated(job);
    check(
      isRepair(job.workflow) &&
        job.source_generation === source.generation &&
        job.request_generation === st.request_generation,
      "Nguồn Repair đã thay đổi.",
      409,
    );
    check(
      !undo ||
        (!op.imported &&
          !Object.keys(JSON.parse(op.proposal_changes_json)).length &&
          op.proposal === st.published_id),
      "Thu hồi lịch tạm đã chỉnh sửa trước khi thay thế.",
      409,
    );
    condition += " AND " + currentGuard("succeeded");
    args.push(...sourceArgs(job), job.id);
    patch = JSON.parse(job.result_context_patch);
    const priorPatch = Object.fromEntries(
      Object.keys(patch).map((k) => [k, source.context[k]]),
    );
    rollback = JSON.stringify({
      previous: st.published_id,
      proposal: op.proposal ?? null,
      proposal_changes_json: op.proposal_changes_json,
      other_proposed: op.other_proposed,
      proposal_baseline: op.proposal_baseline ?? null,
      imported: op.imported,
      applied_generation: op.applied_generation ?? null,
      applied_requests: registrations.results,
      prior: undo,
      source: op.source_job ?? null,
      original: JSON.parse(job.source_months_json)[month],
      patch: priorPatch,
      generation: source.generation + 1,
    });
    published = proposal = baseline = job.result_id;
    changes = "{}";
    applied = st.request_generation;
    sourceJob = job.id;
    imported = 0;
  } else {
    check(
      undo && undo.generation === source.generation,
      "Nguồn năm đã đổi hoặc không có bản tạm để thu hồi. Cần kiểm định lại.",
      409,
    );
    condition +=
      " AND EXISTS(SELECT 1 FROM years WHERE year=? AND generation=?)";
    args.push(year, source.generation);
    patch = undo.patch;
    published = undo.previous;
    proposal = undo.proposal ?? null;
    baseline = undo.proposal_baseline ?? null;
    changes = undo.proposal_changes_json ?? "{}";
    applied = undo.applied_generation ?? null;
    sourceJob = undo.source ?? null;
    imported = undo.imported ?? 0;
    rollback = undo.prior
      ? JSON.stringify({ ...undo.prior, generation: source.generation + 1 })
      : null;
  }
  const writes = contextWrites(db, source, patch);
  if (preview)
    writes.push(
      db.prepare("UPDATE jobs SET applied=1 WHERE id=?").bind(sourceJob),
    );
  writes.push(
    db
      .prepare(
        `UPDATE month_states SET published_id=?,visible_id=?,visible_kind=?,visible_status=?,repair_status=? WHERE month=?`,
      )
      .bind(
        published,
        published,
        published ? "repair" : "year",
        published ? "published" : "planned",
        published ? "published" : "draft",
        month,
      ),
    db
      .prepare("INSERT OR IGNORE INTO operation_months(month) VALUES(?)")
      .bind(month),
    db
      .prepare(
        `UPDATE operation_months SET revision=revision+1,proposal=?,proposal_baseline=?,proposal_changes_json=?,
      is_open=0,open_from=NULL,deadline=NULL,applied_generation=?,rollback_json=?,source_job=?,imported=?,other_proposed=?,
      active_stage_id=(SELECT id FROM schedule_stages WHERE job_id=? AND stage='REPAIR') WHERE month=?`,
      )
      .bind(
        proposal,
        baseline,
        changes,
        applied,
        rollback,
        sourceJob,
        imported,
        (preview ? op.other_proposed : undo.other_proposed) ?? "{}",
        sourceJob,
        month,
      ),
    db
      .prepare(
        `INSERT INTO operation_events(month,channel,epoch,action,actor,stamp,before_id,after_id,changes,stage_id)
      VALUES(?,'proposed',?,?,?,?,?,?,'[]',CASE WHEN ? THEN (SELECT active_stage_id FROM operation_months WHERE month=?) ELSE ? END)`,
      )
      .bind(
        month,
        op.epoch,
        action,
        user.username,
        new Date().toISOString(),
        op.proposal ?? null,
        proposal,
        Number(preview), month, op.active_stage_id ?? null,
      ),
    audit(db, user, action, "proposed", month),
  );
  await guardedWrite(db, condition, args, writes);
  return { ok: true };
}
