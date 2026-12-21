import { pendingKey, replanInputs } from "./shifts.js";
import { checkAnnualInputs } from "../services/shifts.js";
import { otherRole } from "./other.js";
import { finishAttendance } from "./attendance.js";
import { check, readConfigs } from "../services/catalog.js";
import { isValidYear, standardDays } from "../services/years.js";
import {
  jobOptions,
  isRepair,
  assertSchedule,
  workflows,
} from "../services/planning.js";
import { mergeContext } from "./context.js";
import { snapshotInput, finishSnapshot } from "./snapshots.js";
import { audit, guardedWrite, monthVersion } from "./year-data.js";

const now = () => new Date().toISOString();
const stale = "Nguồn lịch hoặc đăng ký đã thay đổi. Vui lòng chạy lại.";
const sourceGuard = `EXISTS(SELECT 1 FROM years WHERE year=? AND generation=?)
  AND COALESCE((SELECT request_generation FROM month_states WHERE month=?),0)=?
  AND NOT EXISTS(SELECT 1 FROM operation_months WHERE month=? AND current IS NOT NULL)`;
export const sourceArgs = (j) => [
  j.year,
  j.source_generation,
  j.month,
  j.request_generation,
  j.month,
];
export const currentGuard = (status) =>
  sourceGuard +
  " AND EXISTS(SELECT 1 FROM jobs WHERE id=? AND status='" +
  status +
  "' AND applied=0)";

export async function submit(db, user, body) {
  check(isValidYear(body?.year) && workflows.includes(body.workflow));
  const { year, workflow, month = null } = body;
  check(month === null || typeof month === "string");
  const [years, states, mapping, settings, pending] = await db.batch([
    db.prepare("SELECT * FROM years WHERE year=?").bind(year),
    db
      .prepare("SELECT request_generation FROM month_states WHERE month=?")
      .bind(month),
    db
      .prepare(
        `SELECT r.month,coalesce(s.published_id,r.version_id) AS vid FROM revision_months r
      JOIN years y ON y.current_revision_id=r.revision_id LEFT JOIN month_states s ON s.month=r.month
      WHERE y.year=?`,
      )
      .bind(year),
    db
      .prepare("SELECT * FROM settings WHERE workflow IN (?,?,?)")
      .bind(workflow, "calendar:" + year, pendingKey(year)),
    db
      .prepare(
        "SELECT effective_from FROM personnel_changes WHERE year=? AND state='pending'",
      )
      .bind(year),
  ]);
  const row = years.results[0];
  check(row, "Không tìm thấy năm.", 404);
  const ctx = JSON.parse(row.context_json);
  const core = JSON.parse(
    settings.results.find((r) => r.workflow === "calendar:" + year)
      ?.payload_json ?? "[]",
  );
  const options = jobOptions(body, row, core);
  if (isRepair(workflow))
    check(!await db.prepare("SELECT 1 FROM schedule_stages WHERE month=? AND stage='PUBLISH_1' AND recalled_at IS NULL")
      .bind(month).first(),"Thu hồi công bố lần 1 trước khi chạy lại Repair.",409);
  if(workflow==="annual"){
    checkAnnualInputs(ctx);
    const months=Object.keys(ctx.months).filter(m=>ctx.months[m].quota_override>standardDays(ctx,m) && !ctx.months[m].rules.admin_holiday_work);
    if(months.length && !ctx.requests.length){
      const staff=await db.prepare("SELECT day,staff_json FROM year_context_days WHERE year=? AND day LIKE '%-01'").bind(year).all();
      for(const {day,staff_json} of staff.results){
        const m=day.slice(0,7);
        if(!months.includes(m))continue;
        const capacity=standardDays(ctx,m);
        check(!Object.entries(JSON.parse(staff_json)).some(([id,p])=>
          p.role==="ADMIN" && !p.admin_support && !p.admin_holiday_support && ctx.standard_work[m][id]>capacity),
          m+" chỉ có "+capacity+" ngày làm việc cho người bán phần không hỗ trợ trực. Kiểm tra công chuẩn.");
      }
    }
  }
  if(workflow!=="annual")
    check(Object.keys(ctx.employees).length && ctx.days.every(d=>ctx.months[d.slice(0,7)]?.rules?.shift_hours),
      "Kiểm tra nhân sự và giờ ca trong Cấu hình ca trực.");
  const updates=JSON.parse(settings.results.find(r=>r.workflow===pendingKey(year))?.payload_json??"{}");
  const staged=Object.keys(updates);
  if(staged.length) {
    check(workflow==="replan","Có cấu hình ca chờ Replan. Hãy áp dụng hoặc hủy trước.",409);
    check(!options.staff_per_shift,"Để trống số người mỗi ca khi đã cấu hình theo tháng.");
    check(staged.every(m=>m+"-01">=options.effective_from),"Chọn ngày Replan không muộn hơn tháng cấu hình đầu tiên.");
  }
  if (workflow === "year_balance")
    check(
      !pending.results.length,
      "Hãy áp dụng Replan trước khi cân bằng năm.",
      409,
    );
  if (workflow === "replan") {
    check(
      staged.length || options.staff_per_shift || pending.results.length,
      "Replan cần thay đổi nhân sự hoặc định biên.",
    );
    check(
      pending.results.every((r) => r.effective_from >= options.effective_from),
      "Có thay đổi chờ trước ngày Replan.",
    );
  }
  const { order, parameters } = readConfigs(settings.results).workflows[
    workflow
  ];
  const source = Object.fromEntries(
    mapping.results.map((r) => [r.month, r.vid]),
  );
  const generation = states.results[0]?.request_generation ?? 0;
  const result = await guardedWrite(
    db,
    sourceGuard +
      " AND NOT EXISTS(SELECT 1 FROM jobs WHERE workflow <> 'attendance' AND status IN ('queued','running'))",
    [year, row.generation, month, generation, month],
    [
      db
        .prepare(
          `INSERT INTO jobs(workflow,year,month,status,actor,created_at,request_json,source_generation,
        request_generation,source_months_json,log) VALUES(?,?,?,'queued',?,?,?,?,?,?,?) RETURNING id`,
        )
        .bind(
          workflow,
          year,
          month,
          user.username,
          now(),
          JSON.stringify({ config: { order, parameters }, options }),
          row.generation,
          generation,
          JSON.stringify(source),
          "Đang chờ Solver local.",
        ),
      audit(db, user, "Xếp hàng tác vụ", workflow + " · " + year, month),
    ],
  );
  return { id: result[1].results[0].id };
}

export async function cancel(db, user, id) {
  await guardedWrite(
    db,
    "EXISTS(SELECT 1 FROM jobs WHERE id=? AND status IN ('queued','running'))",
    [id],
    [
      db
        .prepare(
          "UPDATE jobs SET status='cancelled',finished_at=?,request_json='{}',log=? WHERE id=?",
        )
        .bind(now(), "Đã dừng tác vụ.", id),
      audit(db, user, "Dừng tác vụ", String(id)),
    ],
  );
  return { ok: true };
}

export async function failJob(db, id, reason) {
  const messages = {
    stale,
    invalid: "Kiểm định độc lập từ chối kết quả.",
    no_schedule: "Chưa tìm được lịch hợp lệ trong giới hạn đã đặt.",
    solver:
      "Solver gặp lỗi. Kiểm tra cấu hình, dữ liệu đầu vào và giới hạn giải.",
  };
  await db.batch([
    db
      .prepare(
        `INSERT INTO events(created_at,actor,action,month,detail)
      SELECT ?,actor,'Tác vụ không thành công',month,workflow || ' #' || id FROM jobs WHERE id=? AND status='running'`,
      )
      .bind(now(), id),
    db
      .prepare(
        "UPDATE jobs SET status='failed',finished_at=?,request_json='{}',log=? WHERE id=? AND status='running'",
      )
      .bind(
        now(),
        Object.hasOwn(messages, reason) ? messages[reason] : messages.solver,
        id,
      ),
  ]);
  return { ok: true };
}

export async function heartbeat(db, id, probe) {
  const read = db.prepare("SELECT 1 FROM jobs WHERE id=? AND status='running'").bind(id);
  if (probe) return { running: Boolean(await read.first()) };
  // Poll cancellation every time, but persist at most one liveness update per 30 seconds.
  const [, state] = await db.batch([
    db.prepare(`UPDATE jobs SET heartbeat_at=unixepoch()
      WHERE id=? AND status='running' AND (heartbeat_at IS NULL OR heartbeat_at<=unixepoch()-30)`).bind(id),
    read,
  ]);
  return { running: state.results.length > 0 };
}

export async function interruptStaleJobs(db) {
  const expired = "status='running' AND heartbeat_at<=unixepoch()-900";
  const stamp = now();
  await db.batch([
    db.prepare(`INSERT INTO events(created_at,actor,action,month,detail)
      SELECT ?,'system','Solver mất kết nối',month,workflow || ' #' || id FROM jobs WHERE ${expired}`).bind(stamp),
    db.prepare(`UPDATE jobs SET status='interrupted',finished_at=?,request_json='{}',
      log='Mất kết nối Solver ít nhất 15 phút. Kiểm tra Solver rồi chạy lại tác vụ.'
      WHERE ${expired}`).bind(stamp),
  ]);
}

// Only the outgoing copy uses the solver's office-day code. Keep LD in the calendar.
function solverContext(context) {
  for (const cells of Object.values(context.boundary ?? {}))
    for (const [id, code] of Object.entries(cells))
      if (code === "LD") cells[id] = "T";
  return context;
}

export async function claim(db) {
  const job = await db
    .prepare(
      `UPDATE jobs SET status='running',heartbeat_at=unixepoch(),log='Solver local đang tính lịch.'
    WHERE id=(SELECT id FROM jobs WHERE status='queued' ORDER BY id LIMIT 1)
    AND NOT EXISTS(SELECT 1 FROM jobs WHERE status='running') RETURNING *`,
    )
    .first();
  if (!job) return { job: null };
  const { year, month, id, workflow } = job;
  try {
    if (workflow === "attendance") return {job:{id,workflow,data:JSON.parse(job.request_json)}};
    if (workflow === "snapshot") {
      const input = await snapshotInput(db, job);
      solverContext(input.data.context);
      return { job: input };
    }
    const [years, days, versions, pending, registrations, operation] =
      await db.batch([
        db
          .prepare(
            "SELECT context_json FROM years WHERE year=? AND generation=?",
          )
          .bind(year, job.source_generation),
        db
          .prepare(
            "SELECT day,staff_json,demands_json FROM year_context_days WHERE year=? ORDER BY day",
          )
          .bind(year),
        db
          .prepare(
            "SELECT schedule_json FROM month_versions WHERE id IN (SELECT value FROM json_each(?))",
          )
          .bind(job.source_months_json),
        db
          .prepare(
            "SELECT effective_from,CASE WHEN json_extract(payload_json,'$.role')='OTHER' THEN json_set(payload_json,'$.role','INACTIVE') ELSE payload_json END AS payload_json FROM personnel_changes WHERE year=? AND state='pending' ORDER BY effective_from,id",
          )
          .bind(year),
        db
          .prepare(
            "SELECT day,employee_id,code FROM registrations WHERE month=? ORDER BY day,employee_id",
          )
          .bind(month),
        db
          .prepare("SELECT rollback_json FROM operation_months WHERE month=?")
          .bind(month),
      ]);
    // Freeze the exact inputs server-side. Do not forward notes or profiles to OR-Tools.
    const valid = isRepair(workflow)
      ? await db.prepare(`UPDATE jobs SET request_json=json_set(request_json,'$.snapshot',
        json_object('captured_at',?,'revision_id',(SELECT current_revision_id FROM years WHERE year=?),
          'registrations',(SELECT json_group_array(json_object('month',month,'day',day,
            'employee_id',employee_id,'code',code,'note',note,'abroad',abroad,
            'updated_by',updated_by,'updated_at',updated_at) ORDER BY day,employee_id)
            FROM registrations WHERE month=?),
          'profiles',(SELECT json_group_array(json_object('employee_id',employee_id,
            'name',name,'job_title',job_title,'is_other',${otherRole})) FROM employee_profiles WHERE year=?),
          'other',json(coalesce((SELECT other_proposed FROM operation_months WHERE month=?),'{}'))))
        WHERE id=? AND ${currentGuard("running")} RETURNING id`)
        .bind(now(),year,month,month+"-01",year,month,id,...sourceArgs(job),id).first()
      : await db.prepare("SELECT " + currentGuard("running") + " AS ok")
          .bind(...sourceArgs(job), id).first("ok");
    check(valid && years.results.length, stale, 409);
    const context = mergeContext(years.results[0].context_json, days.results);
    const reference = Object.assign(
      {},
      ...versions.results.map((r) => JSON.parse(r.schedule_json)),
    );
    const changes = registrations.results;
    if(workflow==="replan"){
      const queued=await db.prepare("SELECT payload_json FROM settings WHERE workflow=?").bind(pendingKey(year)).first();
      const updates=JSON.parse(queued?.payload_json??"{}");
      if(Object.keys(updates).length)
        changes.push({shift_config:replanInputs(structuredClone(context),updates)});
    }
    const rollback = JSON.parse(operation.results[0]?.rollback_json ?? "{}");
    for (const r of rollback.applied_requests ?? []) {
      if (
        !changes.some(
          (c) => c.day === r.day && c.employee_id === r.employee_id,
        ) &&
        reference[r.day]?.[r.employee_id] === r.code
      )
        changes.push({ day: r.day, employee_id: r.employee_id, code: null });
    }
    return {
      job: {
        id,
        workflow,
        month,
        generation: job.source_generation,
        request: JSON.parse(job.request_json),
        context: solverContext(context),
        reference,
        changes,
        personnel: pending.results,
      },
    };
  } catch (error) {
    await failJob(db, id, error.status === 409 ? "stale" : "solver");
    throw error;
  }
}

export async function finish(db, id, result) {
  const job = await db
    .prepare("SELECT * FROM jobs WHERE id=? AND status='running'")
    .bind(id)
    .first();
  check(job, "Tác vụ đã kết thúc hoặc bị hủy.", 409);
  if (result?.failure) return failJob(db, id, result.failure);
  if (job.workflow === "attendance") return finishAttendance(db,job,result);
  if (job.workflow === "snapshot") return finishSnapshot(db, job, result);
  const { year, month, actor, workflow } = job;
  const { schedule, patch, report, audit: details, expires } = result;
  check(
    report?.validation?.valid === true &&
      details?.generation === job.source_generation &&
      details.workflow === workflow &&
      patch &&
      (expires === null || Number.isFinite(Date.parse(expires))),
    "Kết quả không hợp lệ.",
  );
  const [base, days] = await db.batch([
    db
      .prepare("SELECT * FROM years WHERE year=? AND generation=?")
      .bind(year, job.source_generation),
    db
      .prepare(
        "SELECT day,staff_json,demands_json FROM year_context_days WHERE year=?",
      )
      .bind(year),
  ]);
  const row = base.results[0];
  check(row, stale, 409);
  const ctx = mergeContext(row.context_json, days.results);
  check(
    Object.keys(patch).every(
      (k) =>
        Object.hasOwn(ctx, k) && !["year", "start", "end", "days"].includes(k),
    ),
  );
  assertSchedule({ ...ctx, ...patch }, schedule);
  const writes = [];
  const repair = isRepair(workflow);
  if (!repair)
    writes.push(
      db
        .prepare(
          `INSERT INTO year_revisions(year,parent_id,workflow,name,created_at,created_by)
    VALUES(?,?,?,?,?,?)`,
        )
        .bind(
          year,
          row.current_revision_id,
          workflow,
          workflow.toUpperCase() + " · " + now().slice(0, 16),
          now(),
          actor,
        ),
    );
  // All statements share one D1 transaction. No other revision can interleave here.
  const revision = "(SELECT MAX(id) FROM year_revisions WHERE year=?)";
  for (const key of repair ? [month] : Object.keys(ctx.months).sort()) {
    const { digest, insert } = await monthVersion(db, key, schedule, actor);
    writes.push(insert);
    if (repair) {
      const source = JSON.parse(job.source_months_json)[month];
      writes.push(
        db
          .prepare(
            `INSERT INTO month_states(month,draft_id,draft_source_id,draft_job_id)
        VALUES(?,(SELECT id FROM month_versions WHERE month=? AND digest=?),?,?)
        ON CONFLICT(month) DO UPDATE SET draft_id=excluded.draft_id,draft_source_id=excluded.draft_source_id,
        draft_job_id=excluded.draft_job_id`,
          )
          .bind(month, month, digest, source, id),
        db.prepare(`INSERT INTO schedule_stages(month,stage,version_id,job_id,metadata_json,created_at,created_by)
          SELECT month,'REGISTRATION',?,id,json_extract(request_json,'$.snapshot'),
            json_extract(request_json,'$.snapshot.captured_at'),(SELECT id FROM users WHERE username=jobs.actor)
          FROM jobs WHERE id=?`).bind(source,id),
        db.prepare(`INSERT INTO schedule_stages(month,stage,version_id,source_id,job_id,created_at,created_by)
          SELECT s.month,'REPAIR',m.draft_id,s.id,s.job_id,?,s.created_by
          FROM schedule_stages s JOIN month_states m ON m.month=s.month
          WHERE s.job_id=? AND s.stage='REGISTRATION'`).bind(now(),id),
      );
    } else {
      writes.push(
        db
          .prepare(
            `INSERT INTO revision_months(revision_id,month,version_id)
        SELECT ${revision},month,id FROM month_versions WHERE month=? AND digest=?`,
          )
          .bind(year, key, digest),
      );
    }
  }
  const rid = repair
    ? "(SELECT draft_id FROM month_states WHERE month=?)"
    : revision;
  writes.push(
    db
      .prepare(
        `UPDATE jobs SET status='succeeded',finished_at=?,result_id=${rid},
    result_context_patch=?,report_json=?,request_json='{}',log=? WHERE id=?`,
      )
      .bind(
        now(),
        repair ? month : year,
        JSON.stringify(patch),
        JSON.stringify({ ...report, apply_before: expires }),
        "Đã kiểm định lịch. Kết quả chưa tự công bố hoặc áp dụng.",
        id,
      ),
    db
      .prepare("INSERT INTO job_audits(job_id,audit_json) VALUES(?,?)")
      .bind(id, JSON.stringify(details)),
    db
      .prepare(
        "INSERT INTO events(created_at,actor,action,month,detail) VALUES(?,?,?,?,?)",
      )
      .bind(now(), actor, "Chạy hoàn tất", month, workflow + " #" + id),
  );
  await guardedWrite(
    db,
    currentGuard("running"),
    [...sourceArgs(job), id],
    writes,
  );
  return { ok: true };
}
