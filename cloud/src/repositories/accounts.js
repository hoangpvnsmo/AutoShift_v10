// Each guard aborts the entire D1 batch, including any profile/staffing writes.
function guard(db, condition, ...args) {
  return db.prepare(`INSERT INTO write_guard(id,ok) SELECT 1, CASE WHEN
    ${condition} THEN 1 ELSE 0 END`).bind(...args);
}
const release = db => db.prepare("DELETE FROM write_guard WHERE id=1");
const audit = (db, actor, action, detail) => db.prepare(
  "INSERT INTO events(created_at,actor,actor_user_id,action,detail) VALUES(?,?,?,?,?)",
).bind(new Date().toISOString(), actor.username, actor.id, action, detail);

function createStatements(db, a, actor) {
  return [
    guard(db, `EXISTS(SELECT 1 FROM years WHERE year=?)
      AND (? IS NULL OR (EXISTS(SELECT 1 FROM employee_profiles WHERE year=? AND employee_id=?)
      AND NOT EXISTS(SELECT 1 FROM users WHERE employee_id=?)))`,
      a.year, a.employee_id, a.year, a.employee_id, a.employee_id),
    db.prepare(`INSERT INTO users(username,name,access_email,role,employee_id,active)
      VALUES(?,?,?,?,?,1) RETURNING id,username,name,access_email,role,employee_id,active`)
      .bind(a.username, a.name, a.access_email, a.role, a.employee_id),
    audit(db, actor, "Tạo tài khoản", `${a.username}; role=${a.role}`),
    release(db),
  ];
}

function editStatements(db, id, a, actor, independent = false) {
  const old = a.expected;
  const values = [a.name, a.access_email, a.active, a.role ?? null];
  return [
    guard(db, `EXISTS(SELECT 1 FROM users WHERE id=? AND name IS ?
      AND access_email COLLATE BINARY IS ? AND active=?
      AND (? IS NULL OR (role=? AND employee_id=?))
      AND (?=0 OR employee_id IS NULL))
      AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='admin' AND active=1)`,
      id, old.name, old.access_email, old.active, a.role ?? null, old.role ?? null,
      a.employee_id ?? null, Number(independent), actor.id),
    db.prepare(`UPDATE users SET name=?,access_email=?,active=?,role=COALESCE(?,role)
      WHERE id=? AND (name IS NOT ? OR access_email COLLATE BINARY IS NOT ?
        OR active IS NOT ? OR role IS NOT COALESCE(?,role))`)
      .bind(...values, id, ...values),
    db.prepare(`INSERT INTO events(created_at,actor,actor_user_id,action,detail)
      SELECT ?,?,?,?,? WHERE changes()=1`).bind(new Date().toISOString(), actor.username,
        actor.id, "Cập nhật tài khoản", `User #${id}; active=${a.active}; role=${a.role ?? old.role ?? "unchanged"}`),
    release(db),
  ];
}

// Check global ID consistency against every year's profile (fall back to the original roster).
export function linkStatements(db, a, actor) {
  if (!a) return [];
  return [
    guard(db, `EXISTS(SELECT 1 FROM users WHERE id=? AND role='admin' AND active=1)
      AND NOT EXISTS(
        SELECT 1 FROM years y LEFT JOIN employee_profiles p
          ON p.year=y.year AND p.employee_id=?
        WHERE y.year<>? AND COALESCE(p.name,json_extract(y.context_json, ?)) <> ?
      )`, actor.id, a.employee_id, a.year, '$.employees."' + a.employee_id + '"', a.name),
    release(db),
    ...(a.expected ? editStatements(db, a.expected.id, a, actor) : createStatements(db, a, actor)),
  ];
}

export function accountConflict(error) {
  const message = String(error.message);
  if (message.includes("UNIQUE constraint failed"))
    return "Email đăng nhập hoặc mã tài khoản đã được sử dụng.";
  if (message.includes("stale_personnel_edit"))
    return "Dữ liệu đã thay đổi hoặc ID nhân sự không nhất quán giữa các năm. Hãy kiểm tra lại.";
  throw error;
}

export async function createAccount(db, account, actor) {
  try {
    const results = await db.batch(createStatements(db, account, actor));
    return { status: "ok", account: results[1].results[0] };
  } catch (error) {
    return { status: "conflict", detail: accountConflict(error) };
  }
}

export async function updateAccount(db, id, account, actor, independent = false) {
  if (id === actor.id && (!account.active || account.access_email !== account.expected.access_email))
    return { status: "forbidden", detail: "Không được tự khóa hoặc đổi email đăng nhập của chính mình." };
  try {
    const results = await db.batch(editStatements(db, id, account, actor, independent));
    return { status: "ok", changed: results[1].meta.changes === 1 };
  } catch (error) {
    return { status: "conflict", detail: accountConflict(error) };
  }
}
