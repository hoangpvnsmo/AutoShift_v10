import { publishFirst } from "./isolated-site.js";
import test from "node:test";
import assert from "node:assert/strict";
import { isolatedSite } from "./isolated-site.js";
import { defaults } from "../src/services/catalog.js";
import { monthVersion } from "../src/repositories/year-data.js";
import { renderSwap } from "../src/services/mail-template.js";
import { deliverMail } from "../src/services/mail.js";
import worker from "../src/index.js";

test("V8 notification uses the original event and omits private notes", () => {
  const event = {
    names: JSON.stringify({ 1: "A" }),
    changes: JSON.stringify({
      changes: [
        {
          day: "2027-03-01",
          employee_id: 1,
          old: "OFF",
          code: "1",
          note: "private",
        },
      ],
    }),
    event_id: 8,
    month: "2027-03",
    action: "Đổi ca",
    actor: "admin",
    stamp: "2027-02-20T01:10:00Z",
  };
  const { subject, body } = renderSwap(event, "https://example.invalid");
  assert.ok(subject.endsWith("2027-03 · #8"));
  assert.ok(body.includes("01/03/2027 · A · Nghỉ → Ca 1 (Đêm)"));
  assert.ok(body.includes("https://example.invalid/#schedule"));
  assert.ok(!body.includes("private"));
  assert.ok(body.includes("20/02/2027"));
  const { html } = renderSwap(
    { ...event, actor: "<img>", names: '{"1":"A&B"}' },
    "",
  );
  assert.match(html, /A&amp;B/);
  assert.match(html, /&lt;img&gt;/);
  assert.doesNotMatch(html, /private|<img|href=/);
  assert.match(html, /Nghỉ<\/s>/);
});

test("Gmail: official swaps, permission, snapshots, lease, retries and pause", async (t) => {
  const { db, client, env, origin } = await isolatedSite(t);
  const admin = await client("admin"),
    employee = await client("employee");
  const config = { enabled: true, link: origin, name: "Thông báo" };
  const save = (data, expected = 200) => admin("/mail", data, expected, "PUT");
  await employee("/mail", undefined, 403);
  await employee("/mail/test", {}, 403);
  await employee("/mail", config, 403, "PUT");
  await employee("/mail/1/retry", {}, 403);
  await save(config, 409);
  assert.equal((await admin("/mail")).configured, false);
  const local = globalThis.fetch;
  const sent = [];
  let status = 200;
  const bearer = crypto.randomUUID();
  t.after(() => {
    globalThis.fetch = local;
  });
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/cdn-cgi/access/certs")) return local(url, init);
    assert.equal(init.redirect, "manual");
    if (url === "https://oauth2.googleapis.com/token") {
      assert.equal(init.body.get("refresh_token"), env.GMAIL_REFRESH_TOKEN);
      return Response.json({ access_token: bearer });
    }
    assert.equal(
      url,
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    );
    assert.equal(init.headers.Authorization, "Bearer " + bearer);
    sent.push(Buffer.from(JSON.parse(init.body).raw, "base64url").toString());
    return new Response("private error", {
      status: sent.at(-1).includes("b@example.invalid") ? status : 200,
    });
  };
  Object.assign(env, {
    GMAIL_SENDER: crypto.randomUUID() + "@gmail.com",
    GMAIL_CLIENT_ID: crypto.randomUUID(),
    GMAIL_CLIENT_SECRET: crypto.randomUUID(),
    GMAIL_REFRESH_TOKEN: crypto.randomUUID(),
  });
  const month = "2027-03",
    path = "/operations/" + month;
  const schedule = Object.fromEntries(
    Array.from({ length: 31 }, (_, i) => [
      month + "-" + String(i + 1).padStart(2, "0"),
      { 1: "1", 2: "2", 3: "3", 4: "OFF" },
    ]),
  );
  const { insert, digest } = await monthVersion(db, month, schedule, "test");
  await db.batch([
    insert,
    db
      .prepare(
        `INSERT INTO operation_months(month,proposal,proposal_baseline,applied_generation)
    SELECT month,id,id,0 FROM month_versions WHERE digest=?`,
      )
      .bind(digest),
    db.prepare(`UPDATE employee_profiles SET notify_all_swaps=employee_id IN (1,4),
      email=CASE employee_id WHEN 1 THEN 'all@example.invalid' WHEN 2 THEN 'A@example.invalid'
      WHEN 3 THEN 'b@example.invalid' WHEN 4 THEN 'a@example.invalid' ELSE 'other@example.invalid' END`),
  ]);
  const rules = { ...defaults, leaders: 0, headcount: 1, overlap: "warn" };
  await admin(
    "/operations/policy",
    { revision: 0, proposed: rules, official: rules },
    200,
    "PUT",
  );
  await save({ ...config, link: "https://external.invalid" }, 400);
  const saved = await save(config);
  assert.equal(saved.enabled, true);
  assert.ok(!JSON.stringify(saved).includes(env.GMAIL_REFRESH_TOKEN));
  await admin("/mail/test", {});
  assert.ok(sent.pop().includes("To: " + env.GMAIL_SENDER));
  const swap = async (channel, preview = false) => {
    const { revision } = await admin(path + "/" + channel);
    const day = month + "-15";
    await admin(path + "/" + channel + "/edit", {
      revision,
      preview,
      accept: true,
      pairs: [
        [
          { day, employee_id: 2 },
          { day, employee_id: 3 },
        ],
      ],
    });
  };
  const history = () => admin("/mail/history");
  await swap("proposed");
  const { revision, changed } = await admin(path + "/proposed");
  assert.equal(changed[month + "-15:2"].actor, "Test");
  await admin(path + "/publish", { revision: await publishFirst(admin, path, revision), accept: true });
  await swap("official", true);
  assert.deepEqual(await history(), []);
  await swap("official");
  const [row] = await history();
  assert.equal(row.actor, "Test");
  assert.deepEqual(row.recipients.sort(), [
    "a@example.invalid",
    "all@example.invalid",
    "b@example.invalid",
  ]);
  await db
    .prepare("UPDATE employee_profiles SET name='Changed' WHERE employee_id=2")
    .run();
  await Promise.all([deliverMail(env), deliverMail(env)]);
  assert.equal(sent.length, 1);
  const to = (mail) => mail.match(/^To: (.+)$/m)[1];
  const envelope = (mail) => mail.split("\r\n\r\n")[0].replaceAll("\r\n ", " ");
  const first = envelope(sent[0]);
  assert.deepEqual(to(first).split(", ").sort(), [
    "a@example.invalid",
    "b@example.invalid",
  ]);
  assert.equal(first.match(/^Cc: (.+)$/m)[1], "all@example.invalid");
  assert.doesNotMatch(first, /^Bcc:/im);
  assert.equal(first.match(/@example.invalid/g).length, 3);
  const [headers, plain, rich] = sent[0].split(/\r\n--autoshift-[\da-f-]+\r\n/);
  assert.match(headers, /multipart\/alternative/);
  assert.match(plain, /text\/plain/);
  assert.match(rich, /text\/html/);
  const decode = (part) =>
    Buffer.from(
      part.split("\r\n\r\n")[1].split("\r\n--")[0],
      "base64",
    ).toString();
  const body = decode(plain);
  const html = decode(rich);
  assert.match(html, /Người thực hiện &nbsp; Test<br>/);
  assert.match(body, /Người thực hiện: Test/);
  assert.doesNotMatch(html + body, /admin/);
  assert.match(html, /TH\u00d4NG TIN \u0110\u1ed4I L\u1ecaCH CA/);
  assert.match(html, /Ca 3 \(Chi\u1ec1u\)<\/s>/);
  assert.match(html, /Ca 2 \(Ng\u00e0y\)<\/strong>/);
  assert.ok(html.split("Ca tr\u01b0\u1edbc").length >= 3);
  assert.doesNotMatch(html, /Changed/);
  assert.ok(!headers.includes("other@example.invalid"));
  assert.ok(
    body.includes("15/03/2027") &&
      body.includes("Ca 3 (Chiều) → Ca 2 (Ngày)") &&
      !body.includes("Changed"),
  );
  assert.equal((await history())[0].status, "sent");
  await admin("/mail/" + row.event_id + "/retry", {}, 409);
  await swap("official");
  await save({ ...config, enabled: false });
  await swap("official");
  await deliverMail(env);
  assert.equal(sent.length, 1);
  assert.equal((await history()).length, 2);
  await save(config);
  status = 503;
  for (const delay of [60, 300, 900, 0]) {
    await worker.scheduled({}, env);
    const latest = (await history())[0];
    assert.ok(!latest.last_error.includes("private error"));
    assert.equal(latest.status, delay ? "pending" : "failed");
    const due = await db
      .prepare("SELECT next_attempt_at FROM mail_outbox WHERE event_id=?")
      .bind(latest.event_id)
      .first();
    if (delay)
      assert.ok(Math.abs(due.next_attempt_at - Date.now() / 1000 - delay) < 5);
    await db.prepare("UPDATE mail_outbox SET next_attempt_at=0").run();
  }
  status = 200;
  await admin("/mail/" + (await history())[0].event_id + "/retry", {});
  await deliverMail(env);
  assert.equal((await history())[0].status, "sent");
  assert.equal(sent.length, 6);
  for (const retry of sent.slice(1)) {
    assert.equal(to(envelope(retry)), to(first));
    assert.match(envelope(retry), /^Cc: all@example.invalid$/m);
  }
  // Legacy rows continue as separate private messages.
  await swap("official");
  const group = Array.from(
    { length: 14 },
    (_, i) => "demo" + i + "@example.invalid",
  );
  await db
    .prepare(
      "UPDATE mail_outbox SET recipients=?1, remaining=?1 WHERE event_id=?2",
    )
    .bind(JSON.stringify(group), (await history())[0].event_id)
    .run();
  await deliverMail(env);
  assert.equal((await history())[0].status, "pending");
  assert.deepEqual(sent.slice(6).map(to), group.slice(0, 12));
  await deliverMail(env);
  assert.equal((await history())[0].status, "sent");
  assert.deepEqual(sent.slice(6).map(to), group);
  for (const mail of sent.slice(6)) {
    assert.doesNotMatch(mail, /^Bcc:|^Cc:/im);
    assert.equal(mail.match(/@example.invalid/g).length, 1);
  }
  // Supervisors become direct recipients when neither participant has an address.
  await db
    .prepare("UPDATE employee_profiles SET email='' WHERE employee_id IN (2,3)")
    .run();
  await swap("official");
  await db.prepare("UPDATE employee_profiles SET email=''").run();
  await deliverMail(env);
  assert.equal(sent.length, 21);
  assert.deepEqual(
    to(envelope(sent.at(-1)))
      .split(", ")
      .sort(),
    ["a@example.invalid", "all@example.invalid"],
  );
  assert.doesNotMatch(sent.at(-1), /^Cc:/im);
  await swap("official");
  assert.equal((await history())[0].status, "skipped");
  await deliverMail(env);
  assert.equal(sent.length, 21);
});
