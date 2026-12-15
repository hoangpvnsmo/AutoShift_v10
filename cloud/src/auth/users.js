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