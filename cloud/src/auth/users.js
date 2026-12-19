export async function findActiveUser(db, email) {
  return await db.prepare(`
    SELECT
      id,
      username,
      name,
      role,
      employee_id
    FROM users
    WHERE access_email = ?1
      AND active = 1
  `)
    .bind(email)
    .first();
}
// Resolve only response data. Stored audit records retain the original username.
export async function displayNames(db, rows, field = "actor") {
  const ids = new Set();
  for (const row of rows) {
    if (row[field]) ids.add(row[field]);
    if (row.action === "Tạo tài khoản" && row.detail)
      ids.add(row.detail.split(";")[0]);
  }
  if (!ids.size) return rows;
  const { results } = await db.prepare(
    "SELECT username,name FROM users WHERE username IN (SELECT value FROM json_each(?))",
  ).bind(JSON.stringify([...ids])).all();
  const names = new Map(results.map(u => [u.username, u.name.trim()]));
  const label = id => names.get(id) || (["Python", "Trước nâng cấp", "Solver"].includes(id) ? id : "Chưa xác định");
  for (const row of rows) {
    if (row[field]) row[field] = label(row[field]);
    if (row.action === "Tạo tài khoản" && row.detail)
      row.detail = row.detail.replace(/^[^;]+/, label);
  }
  return rows;
}
