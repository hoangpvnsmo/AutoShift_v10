import { check } from "./catalog.js";
import { duties, shiftDay } from "./operations.js";

export const validCode = (code) =>
  ["1", "2", "3", "1,3", "T", "OFF", "CT", "DT", "LD", "P", "BKD"].includes(code);

// A grant covers one rule and the exact assignments involved, never an entire month.
async function fingerprint(issue, board, schedule, checks) {
  const { day, shift, rule, message } = issue;
  const staff = schedule[day] ?? checks.following;
  const assigned = Object.keys(staff).filter((id) => duties[staff[id]]?.includes(String(shift)));
  const before = schedule[shiftDay(day, -1)] ?? checks.previous;
  const context =
    rule === "overlap"
      ? assigned.filter((id) => Object.hasOwn(duties, before[id]))
      : rule === "rest_3_1"
        ? assigned.filter((id) => duties[before[id]]?.includes("3"))
        : rule === "leader"
          ? board.days.find((d) => d.date === day)?.leader_ids
          : null;
  const bytes = new TextEncoder().encode(
    JSON.stringify([board.month, board.policyRevision, day, shift, rule, message, assigned, context]),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function reviewChecks(board, schedule, checks, body, user, prior = [], baselineIssues = null) {
  const approved = [],
    needed = [];
  const grants = new Map((prior ?? []).map((g) => [g.key, g]));
  const warnKey = (x) => `${x.day}|${x.shift}|${x.rule}|${x.message}`;
  const priorWarns = baselineIssues
    ? new Set(baselineIssues.filter((x) => x.level === "warn").map(warnKey))
    : null;
  for (const issue of checks.issues) {
    if (issue.level === "warn" && priorWarns?.has(warnKey(issue))) {
      issue.existing = true;
      continue;
    }
    if (issue.level !== "block") continue;
    issue.key = await fingerprint(issue, board, schedule, checks);
    const grant = grants.get(issue.key);
    if (grant) {
      issue.approved = true;
      approved.push(grant);
    } else needed.push(issue);
  }
  if (body.preview) return [];
  const keys = body.exceptions ?? [];
  check(
    Array.isArray(keys) && keys.length === needed.length && needed.every((x) => keys.includes(x.key)),
    "Cần duyệt đúng từng lỗi bắt buộc. Hãy kiểm tra lại lịch.",
  );
  if (needed.length) {
    check(user.role === "admin", "Chỉ quản lý được duyệt vi phạm.", 403);
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    check(reason && reason.length <= 500, "Cần lý do duyệt vi phạm (tối đa 500 ký tự).");
    const stamp = new Date().toISOString();
    for (const issue of needed) approved.push({ ...issue, reason, actor: user.username, stamp });
  }
  check(
    !checks.issues.some((x) => x.level === "warn" && !x.existing) || body.accept === true,
    "Cần xác nhận cảnh báo.",
  );
  return approved;
}

export function eventData(raw) {
  const data = JSON.parse(raw);
  return Array.isArray(data) ? { changes: data, exceptions: [] } : data;
}

export function prepareChanges(board, body, notes, admin) {
  const before = board.schedule;
  const schedule = structuredClone(before);
  const used = new Set();
  function cell(c) {
    check(
      c &&
        typeof c.day === "string" &&
        Number.isSafeInteger(c.employee_id) &&
        Object.hasOwn(before, c.day) &&
        Object.hasOwn(before[c.day], c.employee_id),
      "Ô ngoài lịch.",
    );
    const key = c.day + ":" + c.employee_id;
    check(!used.has(key), "Ô bị chọn nhiều lần.");
    used.add(key);
    return key;
  }
  const edits = new Map(),
    scopes = new Map();
  let action;
  const allowDouble = board.kind !== "proposed";
  const allowedCode = (code) => validCode(code) && (allowDouble || code !== "1,3");
  check(["schedule", "cells", "pairs", "undo"].filter((k) => Object.hasOwn(body, k)).length === 1);
  if (body.schedule) {
    check(
      admin &&
        typeof body.schedule === "object" &&
        !Array.isArray(body.schedule) &&
        body.month === board.month,
      "Sai tháng nhập Excel.",
    );
    action = "Nhập Excel lãnh đạo";
    const incoming = body.schedule;
    check(Object.keys(incoming).length === board.days.length, "Sai số ngày.");
    for (const [day, row] of Object.entries(before)) {
      const data = incoming[day];
      check(
        data &&
          typeof data === "object" &&
          !Array.isArray(data) &&
          Object.keys(row).length === Object.keys(data).length,
        "Sai cơ cấu nhân sự ngày " + day,
      );
      for (const id of Object.keys(row)) {
        check(
          allowedCode(data[id]),
          data[id] === "1,3"
            ? "Lịch công bố không cho phép ca kép 1,3 ngày " + day
            : "Thiếu nhân sự hoặc sai mã ca ngày " + day,
        );
        schedule[day][id] = data[id];
      }
    }
  } else if (body.undo) {
    const last = board.history[0];
    check(
      admin &&
        last?.id === body.undo &&
        last.epoch === board.epoch &&
        ["Đổi ca", "Đổi ca đã xác nhận", "Sửa lịch"].includes(last.action),
      "Không thể hoàn tác.",
      409,
    );
    action = "Hoàn tác";
    for (const c of last.changes) {
      const key = cell(c);
      check(before[c.day][c.employee_id] === c.code && validCode(c.old), "Ô đã đổi.", 409);
      schedule[c.day][c.employee_id] = c.old;
      edits.set(key, c.old_manual ? c.old_note : "");
      scopes.set(key, c.old_abroad ?? null);
    }
  } else if (body.cells) {
    check(Array.isArray(body.cells), "Danh sách ô không hợp lệ.");
    action = "Sửa lịch";
    for (const c of body.cells) {
      const key = cell(c);
      check(
        allowedCode(c.code),
        c.code === "1,3"
          ? "Lịch công bố không cho phép ca kép 1,3."
          : "Mã ca không hợp lệ.",
      );
      const note = ["CT", "DT"].includes(c.code) ? c.note?.trim?.() : "";
      check(
        note != null && note.length <= 300 && (note || !["CT", "DT"].includes(c.code)),
        "Cần nội dung công tác hoặc đào tạo.",
      );
      schedule[c.day][c.employee_id] = c.code;
      check(c.abroad == null || (note && typeof c.abroad === "boolean"), "Phạm vi không hợp lệ.");
      if (note && c.abroad != null) scopes.set(key, c.abroad);
      edits.set(key, note);
    }
  } else {
    action = "Đổi ca";
    check(Array.isArray(body.pairs));
    for (const pair of body.pairs) {
      check(Array.isArray(pair) && [2, 3].includes(pair.length));
      const [a, b, target] = pair;
      cell(a);
      cell(b);
      const i = a.employee_id,
        j = b.employee_id;
      check(
        !board.employees?.some((p) => p.role === "OTHER" && (p.id === i || p.id === j)),
        "Nhóm Khác không đổi ca.",
        403,
      );
      const left = before[a.day][i],
        right = before[b.day][j];
      check(
        i !== j && board.swappable.includes(left) && board.swappable.includes(right),
        "Cặp đổi ca không hợp lệ.",
      );
      const options = board.alternatives[left + "|" + right];
      if (target !== undefined)
        check(
          a.day === b.day && options && typeof target === "string" && Object.hasOwn(options, target),
          "Không thể gộp hoặc tách ca.",
        );
      schedule[a.day][i] = target ?? right;
      schedule[b.day][j] = target ? options[target] : left;
    }
  }
  const changes = [];
  for (const [day, row] of Object.entries(schedule)) {
    for (const [id, code] of Object.entries(row)) {
      const old = before[day][id],
        key = day + ":" + id;
      const oldScope = board.abroad?.[key] ?? null;
      const scope = scopes.has(key) ? scopes.get(key) : old === code ? oldScope : null;
      if (
        old === code &&
        oldScope === scope &&
        (!edits.has(key) || edits.get(key) === (board.notes[key] ?? ""))
      )
        continue;
      const c = { day, employee_id: Number(id), old, code };
      if (oldScope !== null || scope !== null) Object.assign(c, { old_abroad: oldScope, abroad: scope });
      if (board.notes[key] || edits.get(key))
        Object.assign(c, {
          old_note: board.notes[key] ?? "",
          old_manual: Object.hasOwn(notes, key),
          note: edits.get(key) ?? "",
          manual: !!edits.get(key),
        });
      if (edits.get(key)) notes[key] = edits.get(key);
      else delete notes[key];
      changes.push(c);
    }
  }
  check(body.schedule || changes.length, "Lịch chưa có thay đổi.");
  return { schedule, action, changes };
}
