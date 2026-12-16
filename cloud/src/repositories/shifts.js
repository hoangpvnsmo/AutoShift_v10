import { standardDays } from "../services/years.js";
import { check, integer } from "../services/catalog.js";
import { configureMonth, historyDates, monthRows, setHistory, validateShifts } from "../services/shifts.js";
import { mergeContext, splitContext, prepareDailyWrites } from "./context.js";
import { audit, guardedWrite } from "./year-data.js";

export const pendingKey = (year) => "shifts:" + year;
export const unlocked = `NOT EXISTS(SELECT 1 FROM operation_months WHERE month IN (SELECT value FROM json_each(?)) AND current IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM month_states WHERE month IN (SELECT value FROM json_each(?)) AND published_id IS NOT NULL)`;

export async function shiftSettings(db, user, year, body) {
  const key = pendingKey(year);
  const [years, days, queue, locks, profiles] = await db.batch([
    db
      .prepare("SELECT context_json,generation,current_revision_id,base_revision_id FROM years WHERE year=?")
      .bind(year),
    db
      .prepare("SELECT day,staff_json,demands_json FROM year_context_days WHERE year=? ORDER BY day")
      .bind(year),
    db.prepare("SELECT payload_json FROM settings WHERE workflow=?").bind(key),
    db
      .prepare(
        "SELECT month FROM operation_months WHERE current IS NOT NULL AND month LIKE ?1 UNION SELECT month FROM month_states WHERE published_id IS NOT NULL AND month LIKE ?1",
      )
      .bind(year + "-%"),
    db.prepare("SELECT employee_id,name FROM employee_profiles WHERE year=?").bind(year),
  ]);
  const row = years.results[0];
  check(row, "Không tìm thấy năm.", 404);
  const ctx = mergeContext(row.context_json, days.results);
  const planned = !!(row.current_revision_id || row.base_revision_id);
  const pending = JSON.parse(queue.results[0]?.payload_json ?? "{}");
  const months = Object.keys(ctx.months).sort();
  const first = months[0];
  const dates = historyDates(ctx);
  const manual =
    !planned && dates.some((d) => ["MANUAL", "MISSING", undefined].includes(ctx.boundary_sources[d]));
  const locked = locks.results.map((r) => r.month);
  if (body === undefined) {
    // The Solver snapshot can predate a profile rename. Keep the original IDs and row order.
    const names = new Map(profiles.results.map((p) => [String(p.employee_id), p.name]));
    const people = Object.entries(ctx.staff[ctx.start])
      .filter(([, p]) => p.role !== "INACTIVE")
      .map(([id]) => ({ id, name: names.get(id) ?? ctx.employees[id] ?? "#" + id }));
    return {
      generation: row.generation,
      planned,
      locked,
      people: manual ? people : [],
      history: manual
        ? Object.fromEntries(
            dates.map((d) => [
              d,
              Object.fromEntries(people.map(({ id }) => [id, ctx.boundary[d]?.[id] ?? ""])),
            ]),
          )
        : null,
      months: months.map((month) => {
        const cfg = ctx.months[month];
        const auto = standardDays(ctx, month);
        const saved = pending[month];
        const quota = Object.hasOwn(cfg, "quota_override")
          ? cfg.quota_override
          : cfg.standard_work === auto
            ? null
            : cfg.standard_work;
        return {
          month,
          auto,
          quota: saved ? saved.quota : quota,
          rows: saved?.rows ?? monthRows(ctx, month),
          managed: ctx.demands[month + "-01"][1]?.partners != null,
          configured: !!cfg.rules.shift_hours,
          pending: !!saved,
        };
      }),
    };
  }
  check(body?.generation === row.generation, "Dữ liệu năm đã thay đổi. Hãy tải lại.", 409);
  const { from, to, rows, quotas, history, replace, cancel } = body;
  check(integer(from, 1, 12) && integer(to, from, 12), "Khoảng tháng không hợp lệ.");
  const range = months.slice(from - 1, to);
  if (cancel) {
    check(cancel === true && planned && range.some((m) => pending[m]), "Không có cấu hình chờ.");
    for (const m of range) delete pending[m];
  } else {
    check(!range.some((m) => locked.includes(m)), "Không được sửa tháng đã công bố.", 409);
    if (planned)
      check(
        range[0] + "-01" >= new Date(Date.now() + 25200000).toISOString().slice(0, 10),
        "Chỉ Replan từ đầu tháng chưa qua.",
        409,
      );
    validateShifts(rows);
    check(Array.isArray(quotas) && quotas.length === range.length);
    for (const [i, m] of range.entries()) {
      const rules = ctx.months[m].rules;
      check(
        rules.max_consecutive_nights && rules.max_consecutive_shift_days && rules.min_rest_hours,
        "Hãy lưu lễ và quy tắc chuỗi ca trước.",
      );
      const quota = quotas[i];
      check(
        quota === null || integer(quota, 0, ctx.days.filter((d) => d.startsWith(m)).length),
        "Công chuẩn tháng " + m + " không hợp lệ.",
      );
      configureMonth(ctx, m, rows, quota, replace === true);
      if (planned) pending[m] = { rows, quota, replace: replace === true };
    }
    if (history != null) {
      check(
        manual && ctx.months[first].rules.shift_hours,
        "Cần cấu hình tháng 1 trước khi nhập lịch cuối năm.",
      );
      setHistory(ctx, history);
    }
    const previous = dates[0].slice(0, 7);
    if (
      manual &&
      from === 1 &&
      ctx.boundary_months[previous] &&
      dates.some((d) => ctx.boundary_sources[d] === "MANUAL")
    )
      ctx.boundary_months[previous].rules = structuredClone(ctx.months[first].rules);
  }
  const writes = [];
  if (planned) {
    writes.push(
      db
        .prepare(
          "INSERT INTO settings(workflow,payload_json) VALUES(?,?) ON CONFLICT(workflow) DO UPDATE SET payload_json=excluded.payload_json",
        )
        .bind(key, JSON.stringify(pending)),
      db.prepare("UPDATE years SET generation=generation+1 WHERE year=?").bind(year),
    );
  } else {
    const split = splitContext(ctx);
    writes.push(
      ...prepareDailyWrites(
        db,
        year,
        row.generation,
        split.rows.filter((r) => range.includes(r.day.slice(0, 7))),
      ),
      db
        .prepare("UPDATE years SET context_json=?,generation=generation+1 WHERE year=?")
        .bind(split.baseJson, year),
    );
  }
  writes.push(
    audit(
      db,
      user,
      cancel ? "Hủy cấu hình chờ" : planned ? "Cấu hình ca chờ Replan" : "Cấu hình ca trực",
      range[0] + " – " + range.at(-1),
    ),
  );
  const scope = JSON.stringify(cancel ? [] : range);
  await guardedWrite(
    db,
    "EXISTS(SELECT 1 FROM years WHERE year=? AND generation=?) AND " + unlocked,
    [year, row.generation, scope, scope],
    writes,
  );
  return { generation: row.generation + 1, planned };
}

// Only the selected months enter the Solver's working copy. ApplyYear persists the validated patch.
export function replanInputs(ctx, updates) {
  const result = {};
  for (const [month, cfg] of Object.entries(updates)) {
    configureMonth(ctx, month, cfg.rows, cfg.quota, cfg.replace);
    result[month] = {
      config: ctx.months[month],
      quotas: ctx.standard_work[month],
      demands: Object.fromEntries(
        ctx.days.filter((d) => d.startsWith(month)).map((d) => [d, ctx.demands[d]]),
      ),
    };
  }
  return result;
}
