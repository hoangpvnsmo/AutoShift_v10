import { check } from "../services/catalog.js";
import { liveRoster, shiftDay } from "../services/operations.js";
import { audit, guardedWrite } from "./year-data.js";
import { otherAt } from "./other.js";

const normal = (s) => s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
const special = (c) => c === "CT" || c === "DT";
const validDate = (d) =>
  typeof d === "string" &&
  /^(19|20|21)\d\d-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  shiftDay(d, 0) === d;
const source = (members) => (new Set(members.map((m) => m.origin)).size > 1 ? "mixed" : members[0].origin);
const stamp = "(SELECT COALESCE(max(id),0) FROM events)";
const startOf = (e) => e.members[0].start;
const byStart = (a, b) => a.start.localeCompare(b.start) || a.person.localeCompare(b.person);

// A profile number alone isn't an identity. Keep renames and reused numbers separate for review.
export function directory(rows, permanent = false) {
  const people = new Map(),
    keys = new Map(),
    ids = new Map(),
    names = new Map();
  for (const { year, employee_id: id, name, job_title: title, display_order } of rows) {
    const n = normal(name),
      key = permanent ? String(id) : id + ":" + n;
    const p = people.get(key) ?? { key, id, name, first: year };
    if (display_order != null) (p.orders ??= {})[year] = display_order;
    people.set(key, { ...p, title: title || "", last: year });
    keys.set(year + ":" + id, key);
    for (const [index, k] of [
      [ids, id],
      [names, n],
    ]) {
      if (!index.has(k)) index.set(k, new Set());
      index.get(k).add(key);
    }
  }
  for (const p of people.values()) p.conflict = ids.get(p.id).size > 1 || names.get(normal(p.name)).size > 1;
  return { people, keys };
}

function collect(months, registrations, keys) {
  const days = new Map();
  for (const m of months) {
    const {
      live,
      notes,
      abroad = {},
    } = liveRoster(
      JSON.parse(m.schedule_json),
      JSON.parse(m.official_changes_json),
      registrations.filter((r) => r.month === m.month),
    );
    const other = JSON.parse(m.other_official);
    const active = new Set(JSON.parse(m.other_ids));
    for (const [k, v] of Object.entries(other)) {
      const [d, id] = k.split(":");
      if (!live[d] || Object.hasOwn(live[d], id) || !active.has(+id)) continue;
      live[d][id] = v.code;
      notes[k] = v.note;
      abroad[k] = v.abroad;
    }
    for (const [day, cells] of Object.entries(live)) {
      for (const [id, code] of Object.entries(cells)) {
        if (!special(code)) continue;
        const person = keys.get(day.slice(0, 4) + ":" + id);
        check(person, "Thiếu hồ sơ nhân sự cho lịch tháng " + m.month, 409);
        const k = day + ":" + id,
          name = notes[k]?.trim() || "",
          scope = abroad[k] ?? null;
        const signature = JSON.stringify([code, scope, normal(name)]);
        days.set(day + ":" + person, {
          person,
          day,
          code,
          name,
          abroad: scope,
          signature,
          origin: "official",
        });
      }
    }
  }
  return days;
}

// Reconcile confirmed ranges with current cells, then group remaining consecutive dates.
// Exact dates, scope and nonempty content can be combined without an admin decision.
export function project(days, records, links) {
  const hidden = new Set(records.flatMap((r) => JSON.parse(r.supersedes)));
  const claimed = new Set(),
    events = [],
    grouped = new Map();
  const membersById = new Map();
  for (const m of links) {
    if (!membersById.has(m.event_id)) membersById.set(m.event_id, []);
    membersById.get(m.event_id).push(m);
  }
  let conflicts = 0;
  for (const row of records) {
    if (row.removed || hidden.has(row.id)) continue;
    const members = [];
    for (const m of membersById.get(row.id) ?? []) {
      const { person, origin, signature } = m;
      let run;
      for (let d = m.start; d <= m.end; d = shiftDay(d, 1)) {
        const key = d + ":" + person,
          current = days.get(key);
        if (origin === "official" ? current?.signature !== signature : !!current) {
          if (origin === "manual") conflicts++;
          continue;
        }
        if (claimed.has(key)) continue;
        claimed.add(key);
        if (run && shiftDay(run.end, 1) === d) run.end = d;
        else {
          run = { person, start: d, end: d, origin, signature };
          members.push(run);
        }
      }
    }
    if (members.length)
      events.push({
        id: String(row.id),
        start: row.start_day,
        end: row.end_day,
        name: row.name,
        code: row.code,
        abroad: row.abroad == null ? null : !!row.abroad,
        source: source(members),
        members: members.sort(byStart),
      });
  }
  const last = new Map(),
    runs = [];
  for (const x of [...days.values()].sort((a, b) => a.day.localeCompare(b.day))) {
    if (claimed.has(x.day + ":" + x.person)) continue;
    const prior = last.get(x.person);
    if (prior && prior.signature === x.signature && shiftDay(prior.end, 1) === x.day) prior.end = x.day;
    else {
      const run = { ...x, start: x.day, end: x.day };
      runs.push(run);
      last.set(x.person, run);
    }
  }
  for (const r of runs) {
    const key = JSON.stringify([r.signature, r.start, r.end, r.name ? "" : r.person]);
    if (!grouped.has(key))
      grouped.set(key, {
        id: "auto-" + grouped.size,
        name: r.name || "Chưa có nội dung",
        code: r.code,
        abroad: r.abroad,
        source: "official",
        members: [],
      });
    const { person, start, end, signature, origin } = r;
    grouped.get(key).members.push({ person, start, end, signature, origin });
  }
  events.push(...grouped.values());
  events.sort((a, b) => startOf(a).localeCompare(startOf(b)) || a.name.localeCompare(b.name));
  return { events, conflicts };
}

function manual(body, people) {
  check(
    validDate(body.start) &&
      validDate(body.end) &&
      body.start <= body.end &&
      Date.parse(body.end) - Date.parse(body.start) < 366 * 86400000,
    "Kiểm tra khoảng ngày (tối đa 366 ngày).",
  );
  check(
    Array.isArray(body.members) && body.members.length && body.members.length <= people.size,
    "Cần chọn nhân sự.",
  );
  const seen = new Set();
  return body.members.map((m) => {
    check(m && people.has(m.person) && !seen.has(m.person), "Nhân sự trùng hoặc không tồn tại.");
    seen.add(m.person);
    const start = m.start || body.start,
      end = m.end || body.end;
    check(
      validDate(start) && validDate(end) && start >= body.start && end <= body.end && start <= end,
      "Ngày của thành viên phải nằm trong thời gian sự kiện.",
    );
    return { person: m.person, start, end, origin: "manual", signature: "" };
  });
}

function decisions(body, events, people) {
  const { action, ids } = body;
  check(Array.isArray(ids) && new Set(ids).size === ids.length);
  const selected = ids.map((id) => events.find((e) => e.id === id));
  check(selected.every(Boolean), "Danh sách đã thay đổi.", 409);
  const first = selected[0];
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const members = selected.flatMap((e) => e.members);
  const named = () => check(name && name.length <= 300, "Cần tên sự kiện, tối đa 300 ký tự.");
  if (action === "add" || action === "edit") {
    check(ids.length === (action === "add" ? 0 : 1));
    named();
    check(special(body.code) && (typeof body.abroad === "boolean" || (first && body.abroad === null)));
    const dateEdit = !first || (first.source === "manual" && body.members !== undefined);
    const rows = dateEdit ? manual(body, people) : members;
    for (const m of rows) {
      if (m.origin !== "manual") continue;
      check(
        !events.some(
          (e) =>
            !ids.includes(e.id) &&
            e.members.some((x) => x.person === m.person && x.start <= m.end && x.end >= m.start),
        ),
        "Thành viên đã có sự kiện trùng ngày.",
      );
    }
    return [
      {
        name,
        code: body.code,
        abroad: body.abroad,
        members: rows,
        start: dateEdit ? body.start : first.start,
        end: dateEdit ? body.end : first.end,
      },
    ];
  }
  if (action === "merge") {
    named();
    check(
      ids.length >= 2 && selected.every((e) => e.code === first.code && e.abroad === first.abroad),
      "Chỉ gộp cùng loại và phạm vi. Hãy sửa phân loại trước.",
    );
    return [{ ...first, start: null, end: null, name, members }];
  }
  check(first && ids.length === 1);
  if (action === "delete") {
    check(first.source === "manual", "Chỉ được xóa sự kiện thủ công.");
    return [{ ...first, removed: true }];
  }
  check(
    action === "split" &&
      (body.date ||
        (Array.isArray(body.parts) &&
          body.parts.every((i) => Number.isInteger(i) && i >= 0 && i < members.length))),
  );
  const left = [],
    right = [];
  for (const [i, m] of members.entries()) {
    if (body.date) {
      check(validDate(body.date));
      if (m.start >= body.date) right.push(m);
      else if (m.end < body.date) left.push(m);
      else {
        left.push({ ...m, end: shiftDay(body.date, -1) });
        right.push({ ...m, start: body.date });
      }
    } else (body.parts?.includes?.(i) ? right : left).push(m);
  }
  check(left.length && right.length, "Chọn một phần thành viên hoặc ngày bắt đầu đợt thứ hai.");
  return [left, right].map((members) => ({ ...first, start: null, end: null, members }));
}

export async function workEvents(db, user, body) {
  const admin = user.role === "admin";
  check(admin || (body === undefined && user.role === "employee"), "Không có quyền.", 403);
  const [version, profiles, months, regs, records, links] = await db.batch([
    db.prepare("SELECT " + stamp + " AS revision"),
    db.prepare(`SELECT year,employee_id,name,job_title,display_order FROM employee_profiles
      UNION ALL SELECT y.year,e.employee_id,e.name,'',NULL FROM years y,json_each(y.context_json,'$.employees') j
      JOIN employees e ON e.employee_id=CAST(j.key AS INTEGER)
      WHERE NOT EXISTS(SELECT 1 FROM employee_profiles p WHERE p.year=y.year AND p.employee_id=CAST(j.key AS INTEGER))
      ORDER BY year,employee_id`),
    db.prepare(`SELECT o.month,o.official_changes_json,o.other_official,v.schedule_json,
      (SELECT json_group_array(employee_id) FROM employee_profiles
       WHERE year=CAST(substr(o.month,1,4) AS INTEGER) AND ${otherAt("o.month || '-01'")}) AS other_ids
      FROM operation_months o JOIN month_versions v ON v.id=o.current AND v.month=o.month ORDER BY o.month`),
    db.prepare("SELECT month,day,employee_id,code,note,abroad FROM registrations WHERE code IN ('CT','DT')"),
    db.prepare("SELECT * FROM work_events WHERE undone=0 ORDER BY id"),
    db.prepare(`SELECT event_id,person_key AS person,m.start_day AS start,m.end_day AS end,origin,signature
      FROM work_event_members m JOIN work_events ON id=event_id WHERE undone=0 ORDER BY event_id,m.start_day,person_key`),
  ]);
  const revision = version.results[0].revision,
    last = records.results.at(-1);
  const { people, keys } = directory(profiles.results,true);
  const current = project(collect(months.results, regs.results, keys), records.results, links.results);
  if (body === undefined)
    return {
      revision,
      people: [...people.values()],
      conflicts: current.conflicts,
      canUndo: admin && !!last,
      events: current.events.map((e) => ({ ...e, members: e.members.map(({ signature, ...m }) => m) })),
    };
  check(body && body.revision === revision, "Dữ liệu đã thay đổi. Hãy tải lại.", 409);
  const writes = [],
    actionId = crypto.randomUUID();
  if (body.action === "undo") {
    check(last, "Không còn thay đổi để hoàn tác.");
    writes.push(db.prepare("UPDATE work_events SET undone=1 WHERE action_id=?").bind(last.action_id));
  } else {
    const output = decisions(body, current.events, people);
    const prior = JSON.stringify(body.ids.filter((id) => !id.startsWith("auto-")).map(Number));
    for (const e of output) {
      writes.push(
        db
          .prepare(
            `INSERT INTO work_events(action_id,start_day,end_day,name,code,abroad,source,supersedes,removed)
        VALUES(?,?,?,?,?,?,?,?,?)`,
          )
          .bind(
            actionId,
            e.start ?? null,
            e.end ?? null,
            e.name,
            e.code,
            e.abroad == null ? null : Number(e.abroad),
            source(e.members),
            prior,
            Number(!!e.removed),
          ),
      );
      if (!e.removed)
        writes.push(
          db
            .prepare(
              `INSERT INTO work_event_members
        SELECT (SELECT max(id) FROM work_events WHERE action_id=?),value->>'person',value->>'start',
        value->>'end',value->>'origin',value->>'signature' FROM json_each(?)`,
            )
            .bind(actionId, JSON.stringify(e.members)),
        );
    }
  }
  writes.push(
    audit(
      db,
      user,
      "Sự kiện CT/ĐT",
      JSON.stringify({ action: body.action, id: body.action === "undo" ? last.action_id : actionId }),
    ),
  );
  await guardedWrite(db, stamp + "=?", [revision], writes);
  return { ok: true };
}
