import { reviewChecks } from "../services/review.js";
import { check } from "../services/catalog.js";
import { readBoard } from "./boards.js";
import { guardedWrite, audit, monthVersion } from "./year-data.js";

export function packChanges(base, selected, notes = {}, abroad = {}) {
  check(Object.keys(base).length === Object.keys(selected).length, "Khác phạm vi ngày.");
  const patch = {};
  for (const [day, cells] of Object.entries(selected)) {
    const prior = base[day];
    check(prior && Object.keys(prior).length === Object.keys(cells).length, "Khác cơ cấu nhân sự.");
    for (const [id, code] of Object.entries(cells)) {
      check(Object.hasOwn(prior, id), "Khác nhân sự.");
      if (prior[id] !== code) (patch[day] ??= {})[id] = code;
    }
  }
  if (Object.keys(notes).length) patch._notes = notes;
  if (Object.keys(abroad).length) patch._abroad = abroad;
  return JSON.stringify(patch);
}

export async function publication(db, user, month, action, body) {
  const publish = action === "publish";
  const allowed = publish
    ? ["revision", "preview", "accept", "reason", "exceptions"]
    : ["revision", "keep"];
  check(
    Number.isSafeInteger(body?.revision) &&
      Object.keys(body).every(
        (k) =>
          allowed.includes(k) &&
          (["revision", "reason", "exceptions"].includes(k) || typeof body[k] === "boolean"),
      ),
  );
  const op = await db
    .prepare(`SELECT *, (SELECT max(id) FROM events) AS stamp FROM operation_months WHERE month=?`)
    .bind(month)
    .first();
  check(op && op.revision === body.revision, "Lịch đã thay đổi. Vui lòng tải lại.", 409);
  const proposal = await readBoard(db, month, "proposed", "official", false);
  const writes = [];
  const now = new Date().toISOString();
  const log = (channel, label, before, after, changes = [], exceptions = []) => {
    writes.push(
      db
        .prepare(
          `INSERT INTO operation_events(month,channel,epoch,action,actor,stamp,before_id,after_id,changes)
      VALUES(?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          month,
          channel,
          op.epoch + Number(publish),
          label,
          user.username,
          now,
          before,
          after,
          JSON.stringify(exceptions.length ? { changes, exceptions } : changes),
        ),
      audit(db, user, label, channel + " · " + changes.length + " ô", month),
    );
  };
  if (publish) {
    check(op.proposal && !op.current, "Cần có bản tạm và chưa công bố chính thức.", 409);
    check(!proposal.stale, "Có đăng ký mới chưa qua Repair.", 409);
    check(
      !(await db
        .prepare("SELECT 1 FROM operation_requests WHERE month=? AND status='pending'")
        .bind(month)
        .first()),
      "Còn yêu cầu đổi ca chờ xác nhận.",
      409,
    );
    const last = proposal.history[0];
    const exceptions = await reviewChecks(
      proposal,
      proposal.schedule,
      proposal.checks,
      body,
      user,
      last?.epoch === op.epoch ? last.exceptions : [],
    );
    if (body.preview) return proposal.checks;
    const { digest, insert } = await monthVersion(db, month, proposal.schedule, user.username);
    const notes = JSON.parse(op.proposal_changes_json)._notes;
    const delta = packChanges(proposal.schedule, proposal.schedule, notes, proposal.abroad);
    writes.push(
      insert,
      db
        .prepare(
          `UPDATE operation_months SET revision=revision+1,epoch=epoch+1,
      current=(SELECT id FROM month_versions WHERE month=?1 AND digest=?2),
      baseline=(SELECT id FROM month_versions WHERE month=?1 AND digest=?2),
      other_official=other_proposed,official_changes_json=?3,is_open=0,deadline=NULL WHERE month=?1`,
        )
        .bind(month, digest, delta),
      db
        .prepare(
          `INSERT INTO operation_events(month,channel,epoch,action,actor,stamp,after_id,changes)
        SELECT month,'official',epoch,'Công bố chính thức',?,?,current,? FROM operation_months WHERE month=?`,
        )
        .bind(user.username, now, JSON.stringify({ changes: [], exceptions }), month),
      audit(db, user, "Công bố chính thức", "official", month),
    );
  } else {
    check(op.current && op.proposal, "Tháng chưa công bố.", 409);
    const official = await readBoard(db, month, "official", "official", false);
    const keep = body.keep ?? true;
    const selected = keep ? official.schedule : official.before;
    const notes = JSON.parse(keep ? op.official_changes_json : op.proposal_changes_json)._notes;
    const changes = [];
    for (const [day, cells] of Object.entries(selected))
      for (const [id, code] of Object.entries(cells)) {
        const old = proposal.schedule[day]?.[id];
        if (code !== old) changes.push({ day, employee_id: Number(id), old, code });
      }
    const recallSource = keep
      ? official.history[0]
      : official.history.find((e) => e.epoch === op.epoch && e.action === "Công bố chính thức");
    const exceptions = recallSource?.epoch === op.epoch ? (recallSource.exceptions ?? []) : [];
    log("official", "Thu hồi chính thức", op.current, null);
    log(
      "proposed",
      keep ? "Nhận lại lịch hiện hành" : "Khôi phục lúc công bố",
      op.proposal,
      null,
      changes,
      exceptions,
    );
    writes.push(
      db
        .prepare(
          `UPDATE operation_months SET revision=revision+1,current=NULL,baseline=NULL,
      other_proposed=?,other_official='{}',proposal_changes_json=?,official_changes_json='{}',is_open=0 WHERE month=?`,
        )
        .bind(keep ? op.other_official : op.other_proposed, packChanges(proposal.before, selected, notes, keep ? official.abroad : proposal.abroad), month),
    );
  }
  writes.push(
    db
      .prepare("UPDATE operation_requests SET status='stale' WHERE month=? AND status='pending'")
      .bind(month),
  );
  // Include edits to bordering months and changes to operating rules during validation.
  await guardedWrite(
    db,
    `EXISTS(SELECT 1 FROM operation_months WHERE month=? AND revision=?)
    AND (SELECT max(id) FROM events) IS ?`,
    [month, op.revision, op.stamp],
    writes,
  );
  return publish ? proposal.checks : { ok: true };
}
