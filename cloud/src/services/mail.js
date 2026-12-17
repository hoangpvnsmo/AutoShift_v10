import { renderSwap } from "./mail-template.js";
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
    ), addresses AS (
      SELECT email, max(affected) AS direct FROM people
      WHERE email<>'' AND (affected OR notify_all_swaps) GROUP BY email
    ), snapshot AS (
      SELECT json_group_array(email) AS recipients,
             json_group_array(email) FILTER (WHERE direct) AS affected_emails,
             json_group_array(email) FILTER (WHERE NOT direct) AS copies,
             (SELECT json_group_object(employee_id,name) FROM people WHERE affected) AS names
      FROM addresses
    )
    INSERT INTO mail_outbox(event_id,recipients,remaining,names,status)
    SELECT (SELECT max(id) FROM operation_events),recipients,
           CASE WHEN recipients='[]' THEN '[]'
                ELSE json_array(json_object('to',json(affected_emails),'cc',json(copies))) END,
           names,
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

function encodeMail(config, to, cc, message) {
  const boundary = "autoshift-" + crypto.randomUUID();
  const part = (type, text) => [
    "Content-Type: text/" + type + "; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64(text)
      .match(/.{1,76}/g)
      .join("\r\n"),
  ];
  const mime = [
    "From: " + header(config.name) + " <" + config.sender + ">",
    "To: " + to.join(",\r\n "),
    ...(cc.length ? ["Cc: " + cc.join(",\r\n ")] : []),
    "Subject: " + header(message.subject),
    "MIME-Version: 1.0",
    ...(message.html
      ? [
          'Content-Type: multipart/alternative; boundary="' + boundary + '"',
          "",
          "--" + boundary,
          ...part("plain", message.body),
          "--" + boundary,
          ...part("html", message.html),
          "--" + boundary + "--",
          "",
        ]
      : part("plain", message.body)),
  ].join("\r\n");
  return base64(mime)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

async function send(env, config, recipients, message) {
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
      return {
        error: "Không làm mới được quyền Gmail (" + token.status + ").",
        failed: recipients,
      };
    const { access_token } = await token.json();
    if (!access_token)
      return { error: "Thiếu quyền Gmail.", failed: recipients };
    const results = await Promise.all(
      recipients.map(async (recipient) => {
        // Old queued messages and connectivity tests have a single private recipient.
        const group =
          typeof recipient === "string"
            ? { to: [recipient], cc: [] }
            : recipient;
        const { to, cc } = group.to.length ? group : { to: group.cc, cc: [] };
        if (
          !to.length ||
          ![...to, ...cc].every(
            (email) => typeof email === "string" && address.test(email),
          )
        )
          return "Địa chỉ nhận không hợp lệ.";
        try {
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
                raw: encodeMail(config, to, cc, message),
              }),
            },
          );
          return response.ok
            ? ""
            : "Gmail từ chối gửi (" + response.status + ").";
        } catch {
          return "Không xác nhận được kết quả gửi với Gmail.";
        }
      }),
    );
    return {
      error: results.find(Boolean) || "",
      failed: recipients.filter((_, i) => results[i]),
    };
  } catch {
    return { error: "Không làm mới được quyền Gmail.", failed: recipients };
  }
}

export async function deliverMail(env, limit = 1) {
  if (!env.GMAIL_REFRESH_TOKEN) return;
  const db = env.DB;
  const config = await settings(env);
  if (
    !config.enabled ||
    !config.configured ||
    !Number.isSafeInteger(config.after)
  )
    return;
  // Bound concurrent Gmail requests and save progress after each batch.
  for (let budget = 12; limit > 0 && budget > 0; budget -= 4) {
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
        `SELECT e.changes,e.action,e.stamp,e.month,
          COALESCE(NULLIF(trim(u.name),''),'Chưa xác định') AS actor
         FROM operation_events e LEFT JOIN users u ON u.username=e.actor
         WHERE e.id=?`,
      )
      .bind(row.event_id)
      .first();
    let error, remaining;
    try {
      remaining = JSON.parse(row.remaining);
      const batch = remaining.slice(0, 4);
      const result = await send(
        env,
        config,
        batch,
        renderSwap({ ...event, ...row }, config.link),
      );
      error = result.error;
      remaining = [...remaining.slice(batch.length), ...result.failed];
    } catch {
      error = "Dữ liệu thông báo không hợp lệ.";
    }
    const more = !error && remaining.length > 0;
    if (!more) limit--;
    const delay = delays[row.attempts - 1];
    const status =
      more || (error && delay) ? "pending" : error ? "failed" : "sent";
    await db
      .prepare(
        `UPDATE mail_outbox SET status=?,last_error=?,sent_at=?,next_attempt_at=?,
      remaining=COALESCE(?,remaining),attempts=attempts-?
      WHERE event_id=? AND status='sending' AND attempts=?`,
      )
      .bind(
        status,
        error,
        status === "sent" ? new Date().toISOString() : null,
        error && delay ? Math.floor(Date.now() / 1000) + delay : 0,
        JSON.stringify(remaining) ?? null,
        Number(more),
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
    const { error } = await send(env, config, [config.sender], {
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
