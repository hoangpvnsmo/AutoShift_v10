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
  const first = action.endsWith("-first");
  const publish = action.startsWith("publish");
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
  const active = op.active_stage_id && await db.prepare(
    "SELECT * FROM schedule_stages WHERE month=? AND id=? AND recalled_at IS NULL"
  ).bind(month, op.active_stage_id).first();
  const swapping = active?.stage === "PUBLISH_1";
  const proposal = await readBoard(db, month, "proposed", "official", false);
  const writes = [];
  const now = new Date().toISOString();
  const log = (channel, label, before, after, changes = [], exceptions = []) => {
    writes.push(
      db
        .prepare(
          `INSERT INTO operation_events(month,channel,epoch,action,actor,stamp,before_id,after_id,changes,stage_id)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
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
          op.active_stage_id,
        ),
      audit(db, user, label, channel + " · " + changes.length + " ô", month),
    );
  };
  if (publish) {
    check(op.proposal && !op.current, "Cần có bản tạm và chưa công bố chính thức.", 409);
    check(first ? !swapping : swapping, "Kiểm tra lại giai đoạn công bố.", 409);
    check(!proposal.stale, "Có đăng ký mới chưa qua Repair.", 409);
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
    const notes = proposal.notes;
    const delta = packChanges(proposal.schedule, proposal.schedule, notes, proposal.abroad);
    const stage = first ? "PUBLISH_1" : "PUBLISH_2";
    const label = first ? "Công bố lần 1" : "Công bố chính thức";
    const pointer = first
      ? "proposal=v.version_id,proposal_baseline=v.version_id,proposal_changes_json=?1"
      : "current=v.version_id,baseline=v.version_id,official_changes_json=?1,other_official=other_proposed";
    writes.push(
      insert,
      db.prepare(`INSERT INTO schedule_stages(month,stage,version_id,source_id,metadata_json,created_at,created_by)
        SELECT month,?,id,?,?,?,? FROM month_versions WHERE month=? AND digest=?`)
        .bind(stage,op.active_stage_id,JSON.stringify({
          notes, abroad: proposal.abroad, exceptions, other: JSON.parse(op.other_proposed),
          previous: op.proposal, epoch: op.epoch, imported: op.imported,
        }), now,user.id,month,digest),
      db.prepare(`UPDATE operation_months SET revision=revision+1,epoch=epoch+1,
        active_stage_id=v.id,is_open=0,open_from=NULL,deadline=NULL,${pointer}
        FROM schedule_stages v WHERE operation_months.month=?2 AND v.month=?2
          AND v.stage=?3 AND v.recalled_at IS NULL`).bind(delta,month,stage),
      db.prepare(`INSERT INTO operation_events(month,channel,epoch,action,actor,stamp,after_id,changes,stage_id)
        SELECT month,?,epoch,?,?,?,${first ? "proposal" : "current"},?,active_stage_id
        FROM operation_months WHERE month=?`)
        .bind(first ? "proposed" : "official", label,user.username,now,
          JSON.stringify({ changes: [], exceptions }),month),
      audit(db,user,label,stage,month),
    );
  } else if (first) {
    check(swapping && !op.current, "Cần thu hồi lần 2 trước.",409);
    const meta = JSON.parse(active.metadata_json);
    const original = await db.prepare("SELECT schedule_json FROM month_versions WHERE id=? AND month=?")
      .bind(meta.previous,month).first();
    check(original,"Không tìm thấy lịch nguồn.",409);
    const keep = body.keep ?? true;
    const delta = packChanges(JSON.parse(original.schedule_json),keep ? proposal.schedule : proposal.before,
      keep ? proposal.notes : meta.notes,keep ? proposal.abroad : meta.abroad);
    log("proposed","Thu hồi lần 1",op.proposal,meta.previous);
    writes.push(
      db.prepare(`UPDATE schedule_stages SET recalled_at=?,metadata_json=json_set(metadata_json,
        '$.at_recall',json_object('changes',json(?),'other',json(?))) WHERE id=?`)
        .bind(now,op.proposal_changes_json,op.other_proposed,active.id),
      db.prepare(`UPDATE operation_months SET revision=revision+1,epoch=epoch+1,proposal=?,
        proposal_baseline=?,proposal_changes_json=?,other_proposed=?,active_stage_id=?,imported=?
        WHERE month=?`).bind(meta.previous,meta.previous,delta,
          keep ? op.other_proposed : JSON.stringify(meta.other),active.source_id,meta.imported,month),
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
      db.prepare(`UPDATE schedule_stages SET recalled_at=?,
        metadata_json=json_set(metadata_json,'$.at_recall',json_object('changes',json(?),'other',json(?)))
        WHERE id=? AND month=? AND stage='PUBLISH_2' `)
        .bind(now, op.official_changes_json, op.other_official, op.active_stage_id, month),
      db
        .prepare(
          `UPDATE operation_months SET revision=revision+1,current=NULL,baseline=NULL,
      active_stage_id=COALESCE(?,(SELECT id FROM schedule_stages WHERE job_id=operation_months.source_job AND stage='REPAIR')),
      other_proposed=?,other_official='{}',proposal_changes_json=?,official_changes_json='{}',is_open=0 WHERE month=?`,
        )
        .bind(active?.source_id ?? null, keep ? op.other_official : op.other_proposed, packChanges(proposal.before, selected, notes, keep ? official.abroad : proposal.abroad), month),
    );
  }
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
