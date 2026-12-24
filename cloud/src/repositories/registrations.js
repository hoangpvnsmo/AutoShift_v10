import { check, fields } from "../services/catalog.js";
import { opened, shiftDay } from "../services/operations.js";
import { vietnamToday } from "../services/years.js";
import { audit, guardedWrite } from "./year-data.js";
function validDate(day) {
  return (
    typeof day === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    shiftDay(day, 0) === day
  );
}
export async function saveWindows(db, user, body) {
  check(user.role === "admin", "Chỉ quản trị viên được mở đăng ký.", 403);
  let entries;
  if (Object.hasOwn(body ?? {}, "entries")) {
    fields(body, ["entries"]);
    check(
      Array.isArray(body.entries) &&
        body.entries.length > 0 &&
        body.entries.length <= 12,
    );
    const seen = new Set();
    entries = body.entries.map((item) => {
      const keys = ["month", "opened", "open_from", "deadline"];
      if (Object.hasOwn(item ?? {}, "visible")) keys.push("visible");
      fields(item, keys);
      const { month, visible, opened: enable, open_from = null, deadline = null } = item;
      check(
        typeof month === "string" &&
          /^\d{4}-(0[1-9]|1[0-2])$/.test(month) &&
          !seen.has(month) &&
          typeof enable === "boolean",
      );
      check(visible === undefined || typeof visible === "boolean");
      check(visible !== false || !enable, "Cần cho phép xem lịch trước khi mở đăng ký.");
      seen.add(month);
      check(
        open_from === null || validDate(open_from),
        "Ngày mở không hợp lệ.",
      );
      check(
        deadline === null || validDate(deadline),
        "Ngày đóng không hợp lệ.",
      );
      check(
        !open_from || !deadline || open_from <= deadline,
        "Ngày mở phải trước hoặc bằng ngày đóng.",
      );
      return { month, visible, enable, open_from, deadline };
    });
  } else {
    fields(body, ["months", "opened", "deadline"]);
    const { months, opened: enable, deadline } = body;
    check(
      Array.isArray(months) &&
        months.length > 0 &&
        months.length <= 12 &&
        typeof enable === "boolean",
    );
    check(
      deadline === null ||
        (validDate(deadline) && (!enable || deadline >= vietnamToday())),
      "Hạn đăng ký không hợp lệ.",
    );
    entries = [...new Set(months)].sort().map((month) => {
      check(typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month));
      return { month, enable, open_from: null, deadline: enable ? deadline : null };
    });
  }
  const writes = [];
  for (const { month, visible, enable, open_from, deadline } of entries) {
    writes.push(
      db
        .prepare(
          `INSERT INTO write_guard(id,ok) SELECT 1,0 WHERE NOT EXISTS(
      SELECT 1 FROM years y LEFT JOIN revision_months r ON r.revision_id=y.current_revision_id AND r.month=?1
      LEFT JOIN operation_months o ON o.month=?1 WHERE y.year=?2 AND
      (?3=0 OR ((?4=1 OR (r.version_id IS NOT NULL AND COALESCE(o.is_visible,1)=1)) AND o.current IS NULL
        AND NOT EXISTS(SELECT 1 FROM schedule_stages WHERE id=o.active_stage_id AND stage='PUBLISH_1'))))`,
        )
        .bind(month, Number(month.slice(0, 4)), Number(enable), Number(visible === true)),
      db
        .prepare(
          `INSERT INTO operation_months(month,revision,is_visible,is_open,open_from,deadline)
      VALUES(?1,1,COALESCE(?2,1),?3,?4,?5)
      ON CONFLICT(month) DO UPDATE SET revision=revision+1,
        is_visible=COALESCE(?2,is_visible),is_open=excluded.is_open,
        open_from=excluded.open_from,deadline=excluded.deadline`,
        )
        .bind(month, visible === undefined ? null : Number(visible), Number(enable), open_from, deadline),
      audit(
        db,
        user,
        visible === false ? "Khóa xem lịch đăng ký" : enable ? "Mở đăng ký" : "Đóng đăng ký",
        [open_from, deadline].filter(Boolean).join(" → "),
        month,
      ),
    );
  }
  await db.batch(writes);
  return { ok: true };
}

export function validateCell(day, original, code, rules, lock, now) {
  const today = vietnamToday(now);
  let elapsed = day <= today && !["OFF", "BKD"].includes(original);
  if (["1", "2", "3"].includes(original)) {
    const hours = rules.shift_hours?.[original];
    const dateTime = (key) => {
      const offset = hours?.[key + "_day_offset"];
      check(
        [-1, 0, 1].includes(offset) &&
          /^(?:[01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(hours[key]),
        "Thiếu cấu hình giờ ca hợp lệ.",
        409,
      );
      return Date.parse(shiftDay(day, offset) + "T" + hours[key] + "+07:00");
    };
    const start = dateTime("start"),
      end = dateTime("end");
    check(
      end > start && end - start <= 86400000,
      "Thời lượng ca không hợp lệ.",
      409,
    );
    elapsed = start <= now;
  }
  check(
    !(["CT", "DT", "T"].includes(code) && day === today && code !== original),
    "Không thể thêm CT, ĐT hoặc T sau khi ngày đã bắt đầu.",
  );
  const fixed = lock ? lock.code : elapsed ? original : undefined;
  check(
    fixed === undefined || fixed === code,
    "Ô lịch bị khóa hoặc ca đã bắt đầu.",
    409,
  );
}

export async function registerDays(db, user, month, body) {
  check(body && typeof body === "object");
  const item = { abroad: null, until: null, note: "", revision: null, ...body };
  fields(item, ["abroad", "day", "until", "note", "employee_id", "revision", "code"]);
  const { day, employee_id: id, code, revision } = item;
  check(
    user.role === "admin" ||
      (user.role === "employee" && user.employee_id === id),
    "Bạn chỉ được đăng ký cho chính mình.",
    403,
  );
  const last = item.until ?? day;
  const now = Date.now(),
    today = vietnamToday(now);
  check(
    Number.isSafeInteger(id) &&
      id > 0 &&
      ["BKD", "CT", "DT", "T", "DELETE"].includes(code),
  );
  check(
    validDate(day) &&
      validDate(last) &&
      day >= today &&
      last >= day &&
      day.startsWith(month + "-") &&
      last.startsWith(month + "-"),
    "Khoảng đăng ký phải cùng tháng và chưa qua.",
  );
  check(typeof item.note === "string" && item.note.length <= 300);
  const special = ["CT", "DT"].includes(code);
  check(item.abroad === null || (special && typeof item.abroad === "boolean"));
  const abroad = item.abroad === null ? null : Number(item.abroad);
  const note = special ? item.note.trim() : "";
  check(
    !special || (note && !/[\r\n\u2028\u2029]/.test(note)),
    "Cần nhập nội dung CT hoặc ĐT trên một dòng.",
  );
  const year = Number(month.slice(0, 4));
  const [snapshot, existing, days] = await db.batch([
    db
      .prepare(
        `SELECT y.generation,y.context_json,o.current,(SELECT stage FROM schedule_stages WHERE id=o.active_stage_id) AS phase,o.is_visible,o.is_open,o.open_from,o.deadline,COALESCE(o.revision,0) AS revision,
      v.schedule_json FROM years y LEFT JOIN operation_months o ON o.month=?1
      LEFT JOIN revision_months r ON r.revision_id=y.current_revision_id AND r.month=?1
      LEFT JOIN month_states s ON s.month=?1
      LEFT JOIN month_versions v ON v.id=COALESCE(s.published_id,r.version_id) AND v.month=?1
      WHERE y.year=?2`,
      )
      .bind(month, year),
    db
      .prepare(
        "SELECT day,code,note,abroad FROM registrations WHERE month=? AND employee_id=?",
      )
      .bind(month, id),
    db
      .prepare(
        "SELECT day,staff_json FROM year_context_days WHERE year=? AND day LIKE ? ORDER BY day",
      )
      .bind(year, month + "-%"),
  ]);
  const row = snapshot.results[0];
  check(
    row && !row.current && row.phase !== "PUBLISH_1" && (user.role === "admin" || opened(row, today)),
    "Tháng này không nhận đăng ký.",
    409,
  );
  check(
    revision === null || revision === row.revision,
    "Lịch đã thay đổi. Vui lòng tải lại.",
    409,
  );
  check(row.schedule_json, "Chưa có lịch nền.", 409);
  const roster = JSON.parse(row.schedule_json),
    ctx = JSON.parse(row.context_json);
  if (code !== "DELETE") {
    const roles = days.results.map((d) =>
      JSON.stringify(
        Object.entries(JSON.parse(d.staff_json))
          .filter(([, p]) => p.role !== "INACTIVE")
          .map(([i, p]) => [i, p.role]),
      ),
    );
    check(
      roles.length ===
        new Date(Date.UTC(year, Number(month.slice(5)), 0)).getUTCDate() &&
        new Set(roles).size === 1,
      "Thay đổi nhân sự giữa tháng cần Replan.",
      409,
    );
  }
  const writes = [],
    history = [];
  for (let d = day; d <= last; d = shiftDay(d, 1)) {
    check(
      roster[d] && Object.hasOwn(roster[d], id),
      "Không tìm thấy ô lịch của điều độ viên.",
    );
    if (code !== "DELETE") {
      const lock = ctx.requests.find(
        (r) =>
          r.day === d &&
          r.employee_id === id &&
          r.kind === "LOCK" &&
          ["APPROVED", "APPLIED"].includes(r.status),
      );
      const rules = ctx.months[month].rules;
      check(code !== "T" || !Object.hasOwn(ctx.holidays, d) || rules.admin_holiday_work,
        "Cấu hình không cho phép đi T ngày lễ.");
      validateCell(d, roster[d][id], code, rules, lock, now);
    }
    const prev = existing.results.find((r) => r.day === d);
    if (code === "DELETE" ? !prev : prev?.code === code && prev.note === note && prev.abroad === abroad)
      continue;
    if (code === "DELETE")
      writes.push(
        db
          .prepare("DELETE FROM registrations WHERE day=? AND employee_id=?")
          .bind(d, id),
      );
    else
      writes.push(
        db
          .prepare(
            `INSERT INTO registrations(month,day,employee_id,code,updated_by,note,abroad,updated_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(day,employee_id) DO UPDATE SET code=excluded.code,
      updated_by=excluded.updated_by,note=excluded.note,abroad=excluded.abroad,updated_at=excluded.updated_at`,
          )
          .bind(
            month,
            d,
            id,
            code,
            user.username,
            note,
            abroad,
            new Date(now).toISOString(),
          ),
      );
    history.push({
      day: d,
      old: prev ? { code: prev.code, note: prev.note, abroad: prev.abroad } : null,
      employee_id: id,
      code,
      note,
      abroad,
    });
  }
  if (!writes.length) return { ok: true };
  writes.push(
    db
      .prepare(
        `INSERT INTO month_states(month,request_generation) VALUES(?,1)
    ON CONFLICT(month) DO UPDATE SET request_generation=request_generation+1`,
      )
      .bind(month),
    db
      .prepare(
        `INSERT INTO operation_months(month,revision,is_open) VALUES(?,1,1)
    ON CONFLICT(month) DO UPDATE SET revision=revision+1`,
      )
      .bind(month),
    audit(db, user, "Đăng ký", JSON.stringify(history), month),
  );
  await guardedWrite(
    db,
    `EXISTS(SELECT 1 FROM years WHERE year=? AND generation=?) AND
    COALESCE((SELECT revision FROM operation_months WHERE month=?),0)=?`,
    [year, row.generation, month, row.revision],
    writes,
  );
  return { ok: true };
}
