import { importPKCS8, SignJWT } from "jose";
import { readBoard } from "../repositories/boards.js";
import { sheetRequests } from "./sheets-grid.js";
import { vietnamToday } from "./years.js";

function fileId(env) {
  const id = env.SHEETS_FILE_ID?.trim();
  if (id && !/^[\w-]{20,128}$/.test(id)) throw new Error("config");
  return id;
}

// Only read small version markers while idle. A recall also needs delivery if a previous
// attempt timed out after Google accepted it.
async function months(db, id, year) {
  const prefix = "sheets:"+id+":";
  const [info, list] = await db.batch([
    db.prepare(`SELECT y.year, y.generation,
        (SELECT json_extract(value,'$.revision') FROM web_meta WHERE key='operating_policy') AS policy,
        (SELECT total(profile_revision+1) FROM employee_profiles WHERE year=y.year) AS profiles,
        (SELECT max(id) FROM personnel_changes WHERE year=y.year AND state='applied') AS staffing
      FROM years y WHERE y.year BETWEEN ? AND ?`).bind(year ?? 2000, year ?? 2100),
    db.prepare(`SELECT m.month,m.current,m.revision,w.value FROM operation_months m
      LEFT JOIN web_meta w ON w.key=?1||m.month
      WHERE m.month BETWEEN ?2 AND ?3 AND (m.current IS NOT NULL OR w.value IS NOT NULL)
      ORDER BY m.month`).bind(prefix,(year ?? 2000)+"-01",(year ?? 2100)+"-12"),
  ]);
  const sources = new Map(info.results.map(row => [row.year, row]));
  return list.results.map(({month,current,revision,value}) => {
    const source = sources.get(Number(month.slice(0,4)));
    const saved = JSON.parse(value ?? "{}");
    const version = current ? ["checks3",source.policy,current,revision,source.generation,source.profiles,source.staffing].join("/") : "recalled";
    return { month, id, key: prefix+month, saved, value, version, pending: saved.version !== version };
  });
}

export async function sheetsStatus(env, year) {
  try {
    const id = fileId(env);
    if (!id) return;
    if (!env.SHEETS_SERVICE_ACCOUNT) return { error: "config" };
    const list = await months(env.DB, id, Number(year));
    return {
      id, pending: list.filter(m => m.pending).length,
      error: list.find(m => m.pending && m.saved.error)?.saved.error,
      last: list.map(m => m.saved.at).filter(Boolean).sort().at(-1),
    };
  } catch { return { error: "config" }; }
}

async function google(url, options) {
  const response = await fetch(url, { ...options, redirect: "manual", signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Google " + response.status);
  return response.json();
}

async function upload(env, job, board, now) {
  const { client_email, private_key } = JSON.parse(env.SHEETS_SERVICE_ACCOUNT);
  const tokenUrl = "https://oauth2.googleapis.com/token";
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/spreadsheets" })
    .setProtectedHeader({ alg: "RS256" }).setIssuer(client_email).setAudience(tokenUrl)
    .setIssuedAt().setExpirationTime("5m").sign(await importPKCS8(private_key, "RS256"));
  const { access_token } = await google(tokenUrl, { method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
  if (!access_token) throw new Error("token");
  const headers = { Authorization: "Bearer " + access_token, "Content-Type": "application/json" };
  const url = "https://sheets.googleapis.com/v4/spreadsheets/" + job.id;
  const { sheets } = await google(url+"?fields=sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),merges,conditionalFormats(booleanRule(condition(values(userEnteredValue)))))", { headers });
  const local = new Date(now + 7*3600000).toISOString();
  const stamp = local.slice(11,19)+" · "+local.slice(0,10).split("-").reverse().join("/");
  const requests = sheetRequests(job.month, board, stamp, sheets);
  if (requests.length) await google(url+":batchUpdate", { method: "POST", headers, body: JSON.stringify({ requests }) });
}

export async function syncSheets(env) {
  const id = fileId(env);
  if (!id || !env.SHEETS_SERVICE_ACCOUNT) return;
  const db = env.DB, now = Date.now(), today = vietnamToday(now).slice(0,7);
  const list = await months(db,id);
  const rank = m => m.saved.error ? 3 : m.version === "recalled" ? 0 : m.month === today ? 1 : 2;
  const job = list.filter(m => m.pending && !(m.saved.until > now))
    .sort((a,b) => rank(a)-rank(b) || (a.saved.tried ?? 0)-(b.saved.tried ?? 0))[0];
  if (!job) return;

  // Compare-and-set prevents overlapping cron runs from publishing the same snapshot.
  const claim = JSON.stringify({ ...job.saved, tried: now, until: now+120000 });
  const result = await db.prepare(`INSERT INTO web_meta(key,value) VALUES(?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value=?`).bind(job.key,claim,job.value).run();
  if (!result.meta.changes) return;
  let state;
  try {
    const board = job.version === "recalled" ? null : await readBoard(db,job.month,"official");
    if (board && !board.published) throw new Error("recalled");
    await upload(env,job,board,now);
    state = { version: job.version, at: new Date().toISOString() };
  } catch (error) {
    const reason = /^Google (400|401|403|404|429|5\d\d)$/.test(error.message) ? error.message : "sync";
    state = { ...job.saved, error: reason, tried: now, until: now+60000 };
  }
  await db.prepare("UPDATE web_meta SET value=? WHERE key=? AND value=?")
    .bind(JSON.stringify(state),job.key,claim).run();
}
