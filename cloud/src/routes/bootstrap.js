import { displayNames } from "../auth/users.js";
import { vietnamToday } from "../services/years.js";

export async function getBootstrap(db, user, version) {
  const { results } = await db.prepare(`
    SELECT year, demo
    FROM years
    ORDER BY year DESC
  `).all();

  const today = vietnamToday();

  return {
    years: results.map(row => ({
      year: row.year,
      demo: Boolean(row.demo)
    })),
    user,
    today,
    version
  };
}


export async function listJobs(db) {
  const { results } = await db.prepare(`
    SELECT
      id,
      workflow,
      year,
      month,
      status,
      actor,
      created_at,
      finished_at,
      result_id,
      applied
    FROM jobs WHERE workflow <> 'attendance' OR status IN ('queued','running')
    ORDER BY id DESC
    LIMIT 100
  `).all();

  await displayNames(db, results);
  return results.map(job => ({
    ...job,
    applied: Boolean(job.applied)
  }));
}
