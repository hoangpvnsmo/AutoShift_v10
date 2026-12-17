import { check, fields } from "./catalog.js";
import { audit } from "../repositories/year-data.js";

const key = "mail:gmail";
const address =
  /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const delays = [60, 300, 900];

async function settings(env) {
  const row = await env.DB.prepare(
    "SELECT payload_json FROM settings WHERE workflow=?",
  )
    .bind(key)
    .first();
  const sender = env.GMAIL_SENDER || "";
  const configured = Boolean(
    address.test(sender) &&
      sender.toLowerCase().endsWith("@gmail.com") &&
      env.GMAIL_CLIENT_ID &&
      env.GMAIL_CLIENT_SECRET &&
      env.GMAIL_REFRESH_TOKEN,
  );
  return {
    name: "AutoShift - NSMO",
    link: "",
    enabled: false,
    ...JSON.parse(row?.payload_json ?? "{}"),
    sender,
    configured,
  };
}

// Immediately after the event insert, in the same guarded D1 batch.
export function queueSwap(db, month, changes) {
  return db
    .prepare(
      `
    WITH people AS (
      SELECT employee_id,name,lower(trim(email)) AS email,notify_all_swaps,
        employee_id IN (SELECT value FROM json_each(?)) AS affected
      FROM employee_profiles WHERE year=?
    ), snapshot AS (
      SELECT (SELECT json_group_array(DISTINCT email) FROM people
                WHERE email<>'' AND (affected OR notify_all_swaps)) AS recipients,
             (SELECT json_group_object(employee_id,name) FROM people WHERE affected) AS names
    )
    INSERT INTO mail_outbox(event_id,recipients,remaining,names,status)
    SELECT (SELECT max(id) FROM operation_events),recipients,recipients,names,
           CASE WHEN recipients='[]' THEN 'skipped' ELSE 'pending' END
    FROM snapshot WHERE EXISTS(SELECT 1 FROM settings WHERE workflow=? AND json_extract(payload_json,'$.enabled')=1)
  `,
    )
    .bind(
      JSON.stringify(changes.map((c) => c.employee_id)),
      Number(month.slice(0, 4)),
      key,
    );
}

const labels = {
  1: "Ca 1 (Đêm)",
  2: "Ca 2 (Ngày)",
  3: "Ca 3 (Chiều)",
  "1,3": "Ca 1,3 (Đêm và Chiều)",
  OFF: "Nghỉ",
  DT: "Đào tạo",
  CT: "Công tác",
  BKD: "Bất khả dụng",
};
export function renderSwap(event, link) {
  const names = JSON.parse(event.names);
  const { changes } = JSON.parse(event.changes);
  const lines = changes.map(
    ({ day, employee_id, old, code }) =>
      "• " +
      day.split("-").reverse().join("/") +
      " · " +
      (names[employee_id] || "#" + employee_id) +
      " · " +
      (labels[old] ?? old) +
      " → " +
      (labels[code] ?? code),
  );
  const stamp = new Date(event.stamp).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
  });
  return {
    subject:
      "[NSMO] " +
      event.action +
      " · Lịch trực chính thức " +
      event.month +
      " · #" +
      event.event_id,
    body: [
      "Kính gửi anh/chị,",
      "",
      "Lịch trực chính thức đã thay đổi như sau.",
      "",
      ...lines,
      "",
      "Người thực hiện: " + event.actor,
      "Thời gian: " + stamp,
      "",
      link
        ? "Xem lịch chính thức: " + link + "/#schedule"
        : "Vui lòng xem Lịch chính thức trên AutoShift.",
      "NSMO · Thông báo tự động",
    ].join("\r\n"),
  };
}

function base64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function header(value) {
  const chunks = [];
  let part = "";
  for (const ch of value) {
    if (new TextEncoder().encode(part + ch).length > 45) {
      chunks.push(part);
      part = "";
    }
    part += ch;
  }
  return [...chunks, part]
    .map((s) => "=?UTF-8?B?" + base64(s) + "?=")
    .join("\r\n ");
}

async function send(env, config, recipients, message) {
  if (!recipients.length || !recipients.every((r) => address.test(r)))
    return "Địa chỉ nhận không hợp lệ.";
  const mime = [
    "From: " + header(config.name) + " <" + config.sender + ">",
    "Bcc: " + recipients.join(",\r\n "),
    "Subject: " + header(message.subject),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64(message.body)
      .match(/.{1,76}/g)
      .join("\r\n"),
  ].join("\r\n");
  try {
    const token = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(9000),
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: env.GMAIL_CLIENT_ID,
        client_secret: env.GMAIL_CLIENT_SECRET,
        refresh_token: env.GMAIL_REFRESH_TOKEN,
      }),
    });
    if (!token.ok)
      return "Không làm mới được quyền Gmail (" + token.status + ").";
    const { access_token } = await token.json();
    if (!access_token) return "Thiếu quyền Gmail.";
    const response = await fetch(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(12000),
        headers: {
          Authorization: "Bearer " + access_token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          raw: base64(mime)
            .replaceAll("+", "-")
            .replaceAll("/", "_")
            .replace(/=+$/, ""),
        }),
      },
    );
    return response.ok ? "" : "Gmail từ chối gửi (" + response.status + ").";
  } catch {
    return "Không xác nhận được kết quả gửi với Gmail.";
  }
}

export async function deliverMail(env, limit = 1) {
  if (!env.GMAIL_REFRESH_TOKEN) return;
  const db = env.DB;
  const config = await settings(env);
  if (!config.enabled || !config.configured || !Number.isSafeInteger(config.after)) return;
  for (let n = 0; n < limit; n++) {
    // Lease one row atomically across concurrent fetch and cron invocations.
    const now = Math.floor(Date.now() / 1000);
    const row = await db
      .prepare(
        `UPDATE mail_outbox SET status='sending',next_attempt_at=?1+120,attempts=attempts+1
      WHERE event_id=(SELECT event_id FROM mail_outbox WHERE event_id>?2 AND status IN ('pending','sending')
      AND next_attempt_at<=?1 ORDER BY next_attempt_at,event_id LIMIT 1)
      AND EXISTS(SELECT 1 FROM settings WHERE workflow=?3 AND json_extract(payload_json,'$.enabled')=1)
      RETURNING event_id,remaining,names,attempts`,
      )
      .bind(now, config.after, key)
      .first();
    if (!row) return;
    const event = await db
      .prepare(
        "SELECT changes,action,actor,stamp,month FROM operation_events WHERE id=?",
      )
      .bind(row.event_id)
      .first();
    let error;
    try {
      error = await send(
        env,
        config,
        JSON.parse(row.remaining),
        renderSwap({ ...event, ...row }, config.link),
      );
    } catch {
      error = "Dữ liệu thông báo không hợp lệ.";
    }
    const delay = delays[row.attempts - 1];
    const status = !error ? "sent" : delay ? "pending" : "failed";
    await db
      .prepare(
        `UPDATE mail_outbox SET status=?,last_error=?,sent_at=?,next_attempt_at=?,
      remaining=CASE WHEN ?='sent' THEN '[]' ELSE remaining END
      WHERE event_id=? AND status='sending' AND attempts=?`,
      )
      .bind(
        status,
        error,
        error ? null : new Date().toISOString(),
        status === "pending" ? Math.floor(Date.now() / 1000) + delay : 0,
        status,
        row.event_id,
        row.attempts,
      )
      .run();
  }
}

export async function manageMail(env, user, action, body, origin) {
  const db = env.DB;
  const config = await settings(env);
  if (!action && body === undefined)
    return { ...config, link: config.after == null ? origin : config.link };
  if (!action) {
    fields(body, ["enabled", "name", "link"]);
    const { enabled, name, link } = body;
    check(
      typeof enabled === "boolean" &&
        typeof name === "string" &&
        name.trim() &&
        name.length <= 80 &&
        !/[\r\n]/.test(name),
    );
    check(
      link === origin || link === "",
      "Địa chỉ phải trùng với trang AutoShift đang sử dụng.",
    );
    check(
      !enabled || config.configured,
      "Chưa cấu hình Gmail trên Worker.",
      409,
    );
    // Never revive imported V8 notifications. Preserve the cutoff across toggles.
    await db.batch([
      db
        .prepare(
          `INSERT INTO settings(workflow,payload_json)
        VALUES(?,json_set(?,'$.after',(SELECT coalesce(max(id),0) FROM operation_events)))
        ON CONFLICT(workflow) DO UPDATE SET payload_json=json_set(excluded.payload_json,'$.after',json_extract(settings.payload_json,'$.after'))`,
        )
        .bind(key, JSON.stringify({ enabled, name: name.trim(), link })),
      audit(db, user, "Cấu hình email", enabled ? "Bật" : "Tắt"),
    ]);
    return settings(env);
  }
  check(config.configured, "Chưa cấu hình Gmail trên Worker.", 409);
  if (action === "test") {
    const error = await send(env, config, [config.sender], {
      subject: "[NSMO] Thư thử AutoShift",
      body: "Kết nối Gmail của AutoShift hoạt động.",
    });
    await audit(db, user, "Gửi thử email", error || "Thành công").run();
    check(!error, error, 502);
  } else {
    check(config.enabled, "Hãy bật thông báo email trước khi gửi lại.", 409);
    const [result] = await db.batch([
      db
        .prepare(
          `UPDATE mail_outbox SET status='pending',attempts=0,next_attempt_at=0,last_error=''
        WHERE event_id=? AND event_id>? AND status='failed' AND remaining<>'[]'`,
        )
        .bind(Number(action), config.after),
      audit(db, user, "Yêu cầu gửi lại email", action),
    ]);
    check(
      result.meta.changes === 1,
      "Thư đã xử lý hoặc thuộc lịch sử cũ.",
      409,
    );
  }
  return { ok: true };
}
