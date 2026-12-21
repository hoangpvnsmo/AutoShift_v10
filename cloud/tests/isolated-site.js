// Opt-in HTTP test. Never opens a working V8 database or uses external identity keys.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFileSync } from "node:child_process";

import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { localD1 } from "./local-d1.js";
import { createYearContext } from "../src/repositories/context.js";
import worker from "../src/index.js";

const year = 2027;

const email = "solver@example.invalid";
const issuer = "https://access.example.invalid";
const audience = crypto.randomUUID();

export async function isolatedSite(t, assets = null, seed = true, persistDir = null) {
  const db = await localD1(t, persistDir);
  const env = {
    DB: db,
    CF_ACCESS_TEAM_DOMAIN: issuer,
    CF_ACCESS_AUD: audience,
    CSRF_SECRET: crypto.randomUUID(),
    SOLVER_EMAIL: email,
  };
  env.CF_ACCESS_TEAM_DOMAIN = issuer.replace("access", crypto.randomUUID());
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, ...args) =>
    String(url) === env.CF_ACCESS_TEAM_DOMAIN + "/cdn-cgi/access/certs"
      ? Response.json({ keys: [jwk] })
      : originalFetch(url, ...args);
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const existing = persistDir && (await db.prepare("SELECT 1 FROM users LIMIT 1").first());
  const fresh = !existing;
  const tokens = {};
  for (const role of ["admin", "employee", "solver"]) {
    const address = role + "@example.invalid";
    if (fresh)
      await db
        .prepare("INSERT INTO users(username,name,access_email,role) VALUES(?,?,?,?)")
        .bind(role, "Test", address, role === "employee" ? role : "admin")
        .run();
    tokens[role] = await new SignJWT({ email: address })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(env.CF_ACCESS_TEAM_DOMAIN)
      .setSubject(crypto.randomUUID())
      .setAudience(audience)
      .setExpirationTime("24h")
      .sign(privateKey);
  }
  if (seed && fresh) {
    const ctx = JSON.parse(
      execFileSync(
        "python",
        [
          "-B",
          "-c",
          "from autoshift.fixtures import demo_context; print(demo_context(holidays=True).to_json())",
        ],
        {
          cwd: "../solver",
          maxBuffer: 16 * 1024 * 1024,
          encoding: "utf8",
          env: { ...process.env, PYTHONIOENCODING: "utf-8" },
        },
      ),
    );
    await createYearContext(db, year, ctx, { id: 1, username: "admin" });
    await db
      .prepare(
        "INSERT INTO employee_profiles(year,employee_id,name) SELECT ?,CAST(key AS INTEGER),value FROM json_each(?)",
      )
      .bind(year, JSON.stringify(ctx.employees))
      .run();
    await db.prepare("UPDATE years SET demo=1 WHERE year=?").bind(year).run();
    await db
      .prepare("INSERT INTO settings VALUES(?,?)")
      .bind("calendar:" + year, JSON.stringify(["2027-02-05", "2027-02-06"]))
      .run();
  }
  if (assets) env.ASSETS = assets;
  const server = createServer(async (req, res) => {
    try {
      if (req.headers.host !== new URL(origin).host) {
        res.writeHead(403);
        res.end();
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const headers = new Headers(req.headers);
      headers.delete("Cf-Access-Jwt-Assertion");
      const cookie = headers.get("cookie")?.match(/CF_Authorization=([^;]+)/)?.[1];
      if (
        assets &&
        !cookie &&
        // Only the loopback demo supplies a synthetic identity for its static files.
        (req.url === "/" ||
          req.url === "/nsmo.png" ||
          /^\/assets\/[\w.-]+$/.test(req.url) ||
          (req.url.startsWith("/api/") && headers.get("sec-fetch-site") === "same-origin"))
      )
        headers.set("Cf-Access-Jwt-Assertion", tokens.admin);
      if (cookie) headers.set("Cf-Access-Jwt-Assertion", cookie);
      const request = new Request(origin + req.url, {
        headers,
        method: req.method,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      });
      const r = await worker.fetch(request, env);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch {
      res.writeHead(500);
      res.end("{}");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  async function client(role) {
    const headers = {
      "Content-Type": "application/json",
      Origin: origin,
      Cookie: "CF_Authorization=" + tokens[role],
    };
    async function call(path, body, expected = 200, method = body === undefined ? "GET" : "POST") {
      const r = await originalFetch(origin + "/api" + path, {
        method,
        headers,
        body: JSON.stringify(body),
      });
      const value = await r.json();
      assert.equal(r.status, expected, path + " " + (value.detail ?? r.status));
      return value;
    }
    headers["X-CSRF-Token"] = (await call("/auth/me")).csrf;
    return call;
  }
  return { db, client, origin, tokens, fresh, env };
}

export async function publishFirst(api, path, revision) {
  await api(path + "/publish-first", { revision, accept: true });
  return (await api(path + "/proposed")).revision;
}
