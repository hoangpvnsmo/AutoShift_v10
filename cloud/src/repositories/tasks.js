import { check, fields, integer } from "../services/catalog.js";
import { audit, guardedWrite } from "./year-data.js";

export async function listTasks(db, year, user) {
  const [years, profiles, tasks] = await db.batch([
    db.prepare("SELECT context_json FROM years WHERE year=?").bind(year),
    db
      .prepare("SELECT employee_id,name FROM employee_profiles WHERE year=?")
      .bind(year),
    db
      .prepare(
        "SELECT * FROM extra_tasks WHERE year=? ORDER BY day DESC,id DESC",
      )
      .bind(year),
  ]);
  check(years.results.length, "Không tìm thấy năm.", 404);
  const { employees, overtime_entries } = JSON.parse(
    years.results[0].context_json,
  );
  for (const p of profiles.results)
    if (Object.hasOwn(employees, p.employee_id))
      employees[p.employee_id] = p.name;
  const rows = tasks.results;
  for (const item of overtime_entries) {
    if (String(item.external_key).startsWith("web-task-")) continue;
    rows.push({
      id: null,
      employee_id: item.employee_id,
      day: item.day,
      minutes: item.minutes,
      description: item.description ?? item.external_key ?? "Nguồn Python",
      status: "confirmed",
      created_by: "Python",
    });
  }
  for (const task of rows) {
    task.employee_name = employees[task.employee_id] ?? null;
    if (user.role !== "admin") delete task.created_by;
  }
  return rows.sort((a, b) => b.day.localeCompare(a.day));
}

export async function saveTask(db, user, year, body, id = null) {
  let task = body;
  const editing = id !== null;
  const status = editing ? body?.action : "confirmed";
  if (editing) {
    check(user.role === "admin", "Chỉ quản trị viên được cập nhật OT.", 403);
    fields(body, ["action"]);
    check(
      ["confirmed", "cancelled"].includes(status),
      "Trạng thái không hợp lệ.",
    );
    task = await db
      .prepare("SELECT * FROM extra_tasks WHERE id=?")
      .bind(id)
      .first();
    check(task, "Không tìm thấy công việc.", 404);
    if (task.status === status) return { ok: true };
    check(
      status !== "confirmed" || task.status === "draft",
      "Không thể ghi nhận lại công việc đã hủy.",
    );
    year = task.year;
  } else {
    fields(body, ["employee_id", "day", "minutes", "description"]);
    check(
      user.role === "admin" ||
        (user.role === "employee" && user.employee_id === body.employee_id),
      "Chỉ nhập công việc của chính mình.",
      403,
    );
  }
  const { day, employee_id, minutes, description } = task;
  check(
    typeof day === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(day) &&
      Number.isSafeInteger(employee_id) &&
      employee_id > 0 &&
      integer(minutes, 1, 100000) &&
      typeof description === "string" &&
      description.trim() &&
      description.length <= 1000,
    "Kiểm tra ngày, thời lượng và nội dung công việc.",
  );
  const row = await db
    .prepare(
      `SELECT y.generation,y.context_json,d.staff_json
    FROM years y JOIN year_context_days d ON d.year=y.year WHERE y.year=? AND d.day=?`,
    )
    .bind(year, day)
    .first();
  check(row, "Không tìm thấy ngày trong năm đã chọn.");
  const role = JSON.parse(row.staff_json)[employee_id]?.role;
  const writes = [];
  let condition = "EXISTS(SELECT 1 FROM years WHERE year=? AND generation=?)";
  const args = [year, row.generation];
  if (editing) {
    condition +=
      " AND EXISTS(SELECT 1 FROM extra_tasks WHERE id=? AND status=?)";
    args.push(id, task.status);
    writes.push(
      db.prepare("UPDATE extra_tasks SET status=? WHERE id=?").bind(status, id),
    );
  } else {
    writes.push(
      db
        .prepare(
          `INSERT INTO extra_tasks(year,employee_id,day,minutes,description,status,created_by)
      VALUES(?,?,?,?,?,'confirmed',?)`,
        )
        .bind(
          year,
          employee_id,
          day,
          minutes,
          description.trim(),
          user.username,
        ),
    );
  }
  if (status === "confirmed") {
    check(
      ["SHIFT", "ADMIN"].includes(role),
      "Điều độ viên không hoạt động vào ngày đã chọn.",
    );
    if (role === "SHIFT") {
      // SQLite assigns the new maximum integer primary key inside this same transaction.
      writes.push(
        db
          .prepare(
            `UPDATE years SET generation=generation+1,
        context_json=json_insert(context_json,'$.overtime_entries[#]',json_object(
          'external_key','web-task-' || COALESCE(CAST(? AS INTEGER),(SELECT MAX(id) FROM extra_tasks)),
          'employee_id',CAST(? AS INTEGER),'day',?,'minutes',CAST(? AS INTEGER),'status','CONFIRMED'))
        WHERE year=?`,
          )
          .bind(id, employee_id, day, minutes, year),
      );
    }
  } else {
    const ctx = JSON.parse(row.context_json);
    const entries = ctx.overtime_entries.filter(
      (e) => e.external_key !== "web-task-" + id,
    );
    if (entries.length !== ctx.overtime_entries.length) {
      ctx.overtime_entries = entries;
      writes.push(
        db
          .prepare(
            "UPDATE years SET generation=generation+1,context_json=? WHERE year=?",
          )
          .bind(JSON.stringify(ctx), year),
      );
    }
  }
  const action = !editing
    ? "Nhập công việc ngoài giờ"
    : status === "confirmed"
      ? "Xác nhận OT"
      : "Hủy OT";
  writes.push(
    audit(
      db,
      user,
      action,
      editing ? String(id) : employee_id + " · " + minutes + " phút",
      day.slice(0, 7),
    ),
  );
  await guardedWrite(db, condition, args, writes);
  return { ok: true };
}
