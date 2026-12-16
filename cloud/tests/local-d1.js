import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { getPlatformProxy } from "wrangler";

export async function localD1(t, persistDir = null) {
  const dir = persistDir ? resolve(persistDir) : await mkdtemp(join(tmpdir(), "autoshift-test-"));
  if (persistDir) await mkdir(dir, { recursive: true });

  let platform;

  t.after(async () => {
    try {
      await platform?.dispose();
    } finally {
      if (!persistDir)
        await rm(dir, {
          recursive: true,
          force: true,
          maxRetries: 5,
        });
    }
  });

  // Apply actual project migrations to temporary D1
  const migration = spawnSync(
    process.execPath,
    [
      resolve("node_modules/wrangler/bin/wrangler.js"),
      "d1",
      "migrations",
      "apply",
      "DB",
      "--local",
      "--persist-to",
      dir,
      "--config",
      "./wrangler.json",
    ],
    {
      encoding: "utf8",
      env: { ...process.env, CI: "true" },
    },
  );

  assert.equal(migration.status, 0, migration.stdout + migration.stderr);

  platform = await getPlatformProxy({
    configPath: "./wrangler.json",
    persist: { path: join(dir, "v3") },
    remoteBindings: false,
  });

  const db = platform.env.DB;

  return db;
}
