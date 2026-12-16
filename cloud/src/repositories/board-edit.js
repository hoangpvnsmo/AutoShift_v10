import { queueSwap } from "../services/mail.js";
import { check } from "../services/catalog.js";
import { boardChecks } from "../services/operations.js";
import { prepareChanges, reviewChecks, eventData } from "../services/review.js";
import { readBoard } from "./boards.js";
import { packChanges } from "./publication.js";
import { audit, guardedWrite, monthVersion } from "./year-data.js";

export async function editBoard(db, user, month, channel, body, requestId, onOfficialSwap) {
  const admin = user.role === "admin";
  const proposed = channel === "proposed";
  const op = await db
    .prepare("SELECT *, (SELECT max(id) FROM events) AS stamp FROM operation_months WHERE month=?")
    .bind(month)
    .first();
  check(
    op && (proposed ? op.proposal && !op.current : op.current),
    "Lịch chưa sẵn sàng hoặc đã công bố.",
    409,
  );
  const board = await readBoard(db, month, channel);
  check(
    admin || (board.demo && user.role === "employee" && user.employee_id),
    "Chưa xác minh liên kết nhân sự.",
    403,
  );
  const writes = [];
  const commit = () =>
    guardedWrite(
      db,
      "EXISTS(SELECT 1 FROM operation_months WHERE month=? AND revision=?) AND (SELECT max(id) FROM events) IS ?",
      [month, op.revision, op.stamp],
      writes,
    );
  const field = proposed ? "proposal_changes_json" : "official_changes_json";
  const { _notes: notes = {}, _abroad: abroad = {} } = JSON.parse(op[field]);
  const otherField = proposed ? "other_proposed" : "other_official";
  const calendar = JSON.parse(op[otherField]);
  const other = board.employees.filter((p) => p.role === "OTHER").map((p) => p.id);
  for (const [key, entry] of Object.entries(calendar))
    if (entry.note && other.includes(Number(key.split(":")[1]))) notes[key] = entry.note;
  const stamp = new Date().toISOString();
  let result,
    waiting = [];
  let prior = board.history[0]?.epoch === op.epoch ? (board.history[0].exceptions ?? []) : [];
  if (!requestId && body.undo && board.history[1]?.epoch === op.epoch)
    prior = [...prior, ...(board.history[1].exceptions ?? [])];
  if (requestId) {
    const row = await db
      .prepare("SELECT * FROM operation_requests WHERE id=? AND month=? AND channel=? AND status='pending'")
      .bind(requestId, month, channel)
      .first();
    check(row && row.revision === op.revision, "Đề nghị đã thay đổi.", 409);
    waiting = JSON.parse(row.waiting);
    const involved = waiting.includes(user.employee_id);
    if (body.approve === false) {
      check(
        !body.preview && (admin || involved || row.actor === user.username),
        "Không được hủy đề nghị.",
        403,
      );
      writes.push(
        db.prepare("UPDATE operation_requests SET status='rejected' WHERE id=?").bind(requestId),
        audit(db, user, "Hủy đề nghị đổi ca", String(requestId), month),
      );
      await commit();
      return { ok: true };
    }
    check(body.approve === true && involved, "Cần chính người liên quan xác nhận.", 403);
    waiting = waiting.filter((i) => i !== user.employee_id);
    const saved = eventData(row.changes);
    prior = saved.exceptions;
    const schedule = structuredClone(board.schedule);
    for (const c of saved.changes) {
      check(
        c.day >= board.today && schedule[c.day]?.[c.employee_id] === c.old,
        "Đề nghị đã hết hiệu lực.",
        409,
      );
      schedule[c.day][c.employee_id] = c.code;
      delete notes[c.day + ":" + c.employee_id];
    }
    result = { schedule, changes: saved.changes, action: "Đổi ca đã xác nhận" };
  } else {
    check(body.revision === op.revision, "Lịch đã thay đổi.", 409);
    check(
      admin || (Array.isArray(body.pairs) && !Object.hasOwn(body, "cells") && !Object.hasOwn(body, "undo")),
      "Chỉ quản lý được sửa lịch.",
      403,
    );
    result = prepareChanges(board, body, notes, admin);
    if (!admin)
      check(
        result.changes.some((c) => c.employee_id === user.employee_id),
        "Chỉ được đề nghị đổi ca của mình.",
        403,
      );
    if (!admin)
      check(
        result.changes.every((c) => c.day >= board.today),
        "Không được sửa ngày đã qua.",
        403,
      );
    if (body.pairs && board.confirm) {
      waiting = [...new Set(result.changes.map((c) => c.employee_id))].filter(
        (id) => id !== user.employee_id,
      );
      check(
        result.changes.every((c) => c.day >= board.today),
        "Đề nghị đã qua ngày trực.",
      );
    }
  }
  const { schedule, changes, action } = result;
  // Keep informational rows out of version hashes, operating checks and solver inputs.
  for (const c of changes) {
    const key = c.day + ":" + c.employee_id;
    if (!other.includes(c.employee_id)) {
      if (["CT", "DT"].includes(c.code)) {
        const reg = board.registrations.find(
          (r) => r.day === c.day && r.employee_id === c.employee_id && r.code === c.code,
        );
        abroad[key] = body.schedule && reg?.abroad != null ? Boolean(reg.abroad) : (c.abroad ?? null);
      } else delete abroad[key];
      continue;
    }
    check(admin && !body.pairs && !requestId, "Nhóm Khác không đổi ca.", 403);
    calendar[key] = { code: c.code, note: notes[key], abroad: c.abroad };
  }
  for (const day of Object.keys(schedule)) {
    for (const id of other) {
      delete schedule[day][id];
      delete board.before[day][id];
      delete notes[day + ":" + id];
    }
  }
  const names = Object.fromEntries(board.employees.map((e) => [e.id, e.name]));
  const { rules, previous, following } = board.checks;
  const checks = boardChecks(board.days, schedule, rules, previous, following, names);
  const exceptions = await reviewChecks(
    board,
    schedule,
    checks,
    body,
    user,
    prior,
    body.schedule ? null : board.checks.issues,
  );
  const response = { changes, checks, waiting };
  if (body.preview) return response;
  const details = JSON.stringify({ changes, exceptions });
  let filename = null,
    bytes = null;
  if (body.original) {
    const { name, data } = body.original;
    const base = typeof name === "string" ? name.split(/[\\/]/).pop() : "";
    check(
      body.schedule &&
        !requestId &&
        base &&
        base.length <= 255 &&
        /[.]xlsx$/i.test(base) &&
        typeof data === "string" &&
        data.length <= 1398104,
      "Tệp đính kèm không hợp lệ.",
    );
    try {
      bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    } catch {
      check(false, "Không đọc được tệp gốc.");
    }
    check(bytes.length <= 1048576 && bytes[0] === 80 && bytes[1] === 75, "Tệp Excel không hợp lệ.");
    filename = base;
  }
  if (requestId) {
    writes.push(
      db
        .prepare("UPDATE operation_requests SET waiting=?,status=?,changes=? WHERE id=?")
        .bind(JSON.stringify(waiting), waiting.length ? "pending" : "accepted", details, requestId),
    );
  } else if (waiting.length) {
    writes.push(
      db
        .prepare(
          `INSERT INTO operation_requests(month,channel,revision,actor,stamp,changes,waiting,status)
      VALUES(?,?,?,?,?,?,?,'pending')`,
        )
        .bind(month, channel, op.revision, user.username, stamp, details, JSON.stringify(waiting)),
    );
  }
  const notify = !waiting.length && !proposed && (requestId || body.pairs);
  if (!waiting.length) {
    if (other.length)
      writes.push(
        db
          .prepare("UPDATE operation_months SET " + otherField + "=? WHERE month=?")
          .bind(JSON.stringify(calendar), month),
      );
    if (body.schedule && !requestId) {
      const { digest, insert } = await monthVersion(db, month, schedule, user.username);
      writes.push(
        insert,
        db
          .prepare(
            `UPDATE operation_months SET imported=1,revision=revision+1,
        proposal=(SELECT id FROM month_versions WHERE month=?1 AND digest=?2),
        proposal_baseline=(SELECT id FROM month_versions WHERE month=?1 AND digest=?2),
        proposal_changes_json=?3 WHERE month=?1`,
          )
          .bind(month, digest, packChanges(schedule, schedule, notes, abroad)),
      );
    } else {
      writes.push(
        db
          .prepare(`UPDATE operation_months SET ${field}=?,revision=revision+1 WHERE month=?`)
          .bind(packChanges(board.before, schedule, notes, abroad), month),
      );
    }
    writes.push(
      db
        .prepare(
          `INSERT INTO operation_events(month,channel,epoch,action,actor,stamp,before_id,after_id,changes,filename,file_data)
      SELECT month,?,epoch,?,?,?, ?,${proposed ? "proposal" : "current"},?,?,? FROM operation_months WHERE month=?`,
        )
        .bind(channel, action, user.username, stamp, board.version_id, details, filename, bytes, month),
      ...(notify ? [queueSwap(db, month, changes)] : []),
      db
        .prepare("UPDATE operation_requests SET status='stale' WHERE month=? AND status='pending'")
        .bind(month),
    );
  }
  writes.push(
    audit(
      db,
      user,
      waiting.length ? (requestId ? "Xác nhận đổi ca" : "Đề nghị đổi ca") : action,
      channel + " · " + changes.length + " ô · " + exceptions.length + " ngoại lệ",
      month,
    ),
  );
  await commit();
  if (notify) onOfficialSwap?.();
  return response;
}
