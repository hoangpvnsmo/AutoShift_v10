
export async function checkDatabase(db) {
  const result = await db
    .prepare("SELECT 1 AS connected")
    .first();

  return {
    connected: result?.connected === 1
  };
}
