import { readBoard } from "./boards.js";
import { audit, guardedWrite } from "./year-data.js";
import { check } from "../services/catalog.js";
import { duties } from "../services/operations.js";

const shifts = ["1", "2", "3"];
export function validate(data, rows) {
  const { people, days, quota, leave, holidays } = data;
  check(
    rows && !Array.isArray(rows) && Object.keys(rows).length === people.length,
  );
  const counts = days.map(() => [0, 0, 0]);
  const errors = [];
  for (const p of people) {
    const row = rows[p.id];
    check(Array.isArray(row) && row.length === days.length);
    let total = 0,
      l = 0;
    row.forEach((c, i) => {
      const d = days[i],
        old = p.source[i];
      const shift = shifts.includes(c);
      check(shift || ["", "+", "L", "P"].includes(c));
      if (
        (old === "P") !== (c === "P") ||
        (shift && !p.shift) ||
        (d.weekday >= 5 && ["+", "L"].includes(c)) ||
        (holidays.includes(d.date) &&
          d.weekday < 5 &&
          (!p.shift || !duties[old]) &&
          old !== "P" &&
          c !== "L")
      )
        errors.push(p.name + " · " + d.date + " sai mã công");
      if (shift) counts[i][Number(c) - 1]++;
      if (shift || c === "+") total++;
      if (c === "L") l++;
    });
    const required = quota - p.source.filter((c) => c === "P").length;
    if (total !== required || l !== leave)
      errors.push(
        p.name +
          ": " +
          total +
          "/" +
          required +
          " công, " +
          l +
          "/" +
          leave +
          " L",
      );
  }
  days.forEach((d, i) =>
    d.minimum.forEach((n, k) => {
      if (d.maximum && counts[i][k] > d.maximum[k])
        errors.push(d.date + " ca " + (k + 1) + " vượt số ca có căn cứ");
      if (counts[i][k] < n)
        errors.push(d.date + " ca " + (k + 1) + " thiếu " + (n - counts[i][k]));
    }),
  );
  return errors;
}

export async function attendance(db, user, month, body, job) {
  if (job) {
    const task = await db
      .prepare(
        "SELECT status,report_json,log FROM jobs WHERE workflow='attendance' AND id=? AND month=? AND actor=?",
      )
      .bind(job, month, user.username)
      .first();
    check(task, "Không tìm thấy tác vụ.", 404);
    return {
      status: task.status,
      log: task.log,
      ...JSON.parse(task.report_json),
    };
  }
  const board = await readBoard(db, month, "official");
  check(
    board.published && board.days?.length,
    "Tháng chưa có lịch chính thức.",
    409,
  );
  const year = Number(month.slice(0, 4));
  const profiles = await db
    .prepare(
      "SELECT employee_id,job_title,display_order FROM employee_profiles WHERE year=?",
    )
    .bind(year)
    .all();
  const directory = new Map(profiles.results.map((p) => [p.employee_id, p]));
  const days = board.days.map(({ date, weekday, staffing }) => ({
    date,
    weekday,
    minimum: staffing.map((s) => s.minimum),
  }));
  const people = board.employees
    .filter((p) => p.role !== "INACTIVE")
    .map((p) => {
      const title = directory.get(p.id)?.job_title || "";
      const shift =
        ["SHIFT", "ADMIN"].includes(p.role) && !/KSTS|tập sự/i.test(title);
      const source = days.map((d) => board.schedule[d.date][p.id] ?? "OFF");
      const base = source.map((c, i) =>
        c === "P"
          ? "P"
          : shift && duties[c]
            ? duties[c][0]
            : !["OFF", "BKD", ""].includes(c) && days[i].weekday < 5
              ? "+"
              : "",
      );
      return { id: p.id, name: p.name, title, shift, source, base };
    });
  const saved = await db
    .prepare("SELECT revision,data_json FROM attendance WHERE month=?")
    .bind(month)
    .first();
  const revision = saved?.revision ?? 0;
  if (!body)
    return {
      pending: await db
        .prepare(
          "SELECT id FROM jobs WHERE workflow='attendance' AND month=? AND status IN ('queued','running')",
        )
        .bind(month)
        .first(),
      people: people
        .map((p) => ({
          ...p,
          display_order:
            directory.get(p.id)?.display_order ?? Number.MAX_SAFE_INTEGER,
        }))
        .sort((a, b) => a.display_order - b.display_order),
      days,
      revision,
      stamp: board.revision,
      saved: JSON.parse(saved?.data_json ?? "null"),
      quota_override: board.quota_override,
      defaults: board.days.filter((d) => d.holiday).map((d) => d.date),
    };
  check(
    body.revision === revision && body.stamp === board.revision,
    "Nguồn hoặc bảng công đã thay đổi. Hãy tải lại.",
    409,
  );
  const { holidays, rows, action } = body;
  check(
    Array.isArray(holidays) &&
      holidays.length <= days.length &&
      holidays.every((h) => days.some((d) => d.date === h)),
  );
  const weekdays = days.filter((d) => d.weekday < 5);
  const leave = weekdays.filter((d) => holidays.includes(d.date)).length;
  for (const [i, d] of days.entries()) {
    d.maximum = shifts.map((s, k) =>
      Math.max(
        d.minimum[k],
        people.filter((p) => p.shift && duties[p.source[i]]?.includes(s))
          .length,
      ),
    );
  }
  const data = {
    days,
    people,
    holidays,
    leave,
    quota: board.quota_override ?? weekdays.length - leave,
  };
  const guard =
    "EXISTS(SELECT 1 FROM operation_months WHERE month=? AND revision=? AND current IS NOT NULL) AND COALESCE((SELECT revision FROM attendance WHERE month=?),0)=?";
  const args = [month, body.stamp, month, revision];
  if (action === "solve") {
    const result = await guardedWrite(
      db,
      guard +
        " AND NOT EXISTS(SELECT 1 FROM jobs WHERE workflow='attendance' AND month=? AND status IN ('queued','running'))",
      [...args, month],
      [
        db
          .prepare(
            "INSERT INTO jobs(workflow,year,month,status,actor,created_at,request_json,source_generation) VALUES('attendance',?,?,'queued',?,?,?,?) RETURNING id",
          )
          .bind(
            year,
            month,
            user.username,
            new Date().toISOString(),
            JSON.stringify({
              ...data,
              people: people.map(({ id, shift, source, base }) => ({
                id,
                shift,
                source,
                base,
              })),
            }),
            body.stamp,
          ),
        db
          .prepare(
            "UPDATE jobs SET report_json='{}' WHERE workflow='attendance' AND month=? AND status IN ('succeeded','failed')",
          )
          .bind(month),
        audit(db, user, "Tự động chấm", "", month),
      ],
    );
    return { id: result[1].results[0].id };
  }
  const errors = validate(data, rows);
  if (action === "check") return { errors };
  check(
    action === "save" && body.confirmed === true && !errors.length,
    errors[0] || "Cần xác nhận bảng công.",
  );
  await guardedWrite(db, guard, args, [
    db
      .prepare(
        "INSERT OR REPLACE INTO attendance(month,revision,data_json,updated_at,updated_by) VALUES(?,?,?,?,?)",
      )
      .bind(
        month,
        revision + 1,
        JSON.stringify({ holidays, rows }),
        new Date().toISOString(),
        user.username,
      ),
    db
      .prepare(
        "UPDATE jobs SET report_json='{}' WHERE workflow='attendance' AND month=? AND status='succeeded'",
      )
      .bind(month),
    audit(db, user, "Lưu chấm công", "Bản " + (revision + 1), month),
  ]);
  return { revision: revision + 1 };
}

export async function finishAttendance(db, job, result) {
  const data = JSON.parse(job.request_json);
  const messages = {
    capacity: "Tổng định biên ca vượt số công khả dụng sau khi trừ phép.",
    leave: "Số ngày phép vượt công chuẩn.",
    staff: "Thiếu người đủ điều kiện trực",
    conflict:
      "Không thể đồng thời đủ công, giữ P, bố trí L và đáp ứng định biên ca.",
    timeout: "Hết thời gian tìm phương án. Hãy thử lại.",
  };
  if (!result.error) check(!validate(data, result.rows).length);
  if (result.error === "staff")
    check(
      data.days.some((d) => d.date === result.date) &&
        shifts.includes(result.shift),
    );
  const message = messages[result.error];
  check(!result.error || typeof message === "string");
  const log = message
    ? result.error === "staff"
      ? message + " " + result.date + " ca " + result.shift
      : message
    : "Đã cân đối công";
  await guardedWrite(
    db,
    "EXISTS(SELECT 1 FROM jobs WHERE id=? AND status='running')",
    [job.id],
    [
      db
        .prepare(
          "UPDATE jobs SET status=?,finished_at=?,log=?,request_json='{}',report_json=? WHERE id=?",
        )
        .bind(
          message ? "failed" : "succeeded",
          new Date().toISOString(),
          log,
          JSON.stringify(message ? {} : { rows: result.rows }),
          job.id,
        ),
    ],
  );
  return { ok: true };
}
