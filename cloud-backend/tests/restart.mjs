// Run only against the disposable docker network created in verify.ps1.
import assert from "node:assert/strict";
import { createHash, randomUUID, scryptSync } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { db, schemaOf } from "../../frontend/cloud-tests/fixtures.mjs";
import { http } from "./http.mjs";

const digest = (value) => createHash("sha256").update(value).digest();
const token = digest("session:" + process.env.DL_GATEWAY_KEY).toString(
  "base64url",
);
const email = "restart-check@example.test";
const password = "test-only-login";
const headers = { "X-DL-IP": "192.0.2.87" };
const dialects = ["PostgreSQL", "MySQL", "SQLite"];
async function api(path, body) {
  const res = await http(body ? "POST" : "GET", path, body, token, headers);
  assert.equal(res.status, 200, path);
  return res.json();
}
const phase = process.argv[2];
if (phase === "seed") {
  const id = randomUUID(),
    salt = randomUUID();
  const hash = scryptSync(password, salt, 64, {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 160 * 1024 * 1024,
  }).toString("base64url");
  await db(
    "insert into dl_private.accounts(id,email,password_hash) values($1,$2,$3)",
    [id, email, ["scrypt", 131072, 8, 1, salt, hash].join("$")],
  );
  await db(
    "insert into dl_private.sessions values($1,$2,now()+interval '1 hour')",
    [digest(token).toString("hex"), id],
  );
  for (const dialect of dialects) {
    const workspace = await api("workspaces", {
      name: "Restart " + dialect,
      mode: "SANDBOX",
      dialect,
    });
    const base = "workspaces/" + workspace.id + "/";
    await api(base + "worksheet", {
      sql: "create table students(id int primary key);insert into students values(42)",
    });
    if (dialect !== "PostgreSQL") continue;
    const schema = schemaOf(workspace);
    assert.match(schema, /^dl_[a-f0-9]{32}$/);
    await db(
      "create table " +
        schema +
        ".notes(id int primary key,student_id int references " +
        schema +
        ".students(id) on delete cascade)",
    );
    await db(
      "insert into " +
        schema +
        ".notes select n,42 from generate_series(1,300) n",
    );
    const cat = await api(base + "schema");
    const table = Object.values(cat.tables).find((t) => t.name === "students");
    const [job, login] = await Promise.all([
      api(base + "simulations", {
        operation: "DELETE",
        keys: [{ id: "42" }],
        tableId: table.id,
        fingerprint: cat.fingerprint,
        overrides: {},
      }),
      http("POST", "auth/login", { email, password }, null, headers),
    ]);
    assert.equal(login.status, 200);
    assert.ok(login.headers.get("set-cookie"));
    let completed = false;
    for (let n = 0; n < 80; n++) {
      const report = await api(
        "simulations/" + job.id + "?workspace=" + workspace.id,
      );
      if (report.state !== "RUNNING") {
        assert.equal(report.state, "DONE");
        assert.equal(report.baseline.summary.totalDeletes, 301);
        completed = true;
        break;
      }
      await pause(250);
    }
    assert.ok(completed, "Preview timed out before restart");
  }
  console.log("Concurrent login and preview submitted with 300 dependent rows");
} else {
  assert.equal(phase, "verify");
  assert.equal((await api("session")).authenticated, true);
  const workspaces = await api("workspaces");
  assert.deepEqual(
    workspaces.map((w) => w.dialect).sort(),
    dialects.slice().sort(),
  );
  for (const workspace of workspaces) {
    const base = "workspaces/" + workspace.id + "/";
    const data = await api(base + "worksheet", {
      sql: "select * from students",
    });
    assert.deepEqual(data.results[0].rows, [["42"]]);
    if (workspace.dialect !== "PostgreSQL") continue;
    const history = await api(base + "simulations");
    assert.equal(history.length, 1);
    const report = await api(
      "simulations/" + history[0].id + "?workspace=" + workspace.id,
    );
    assert.equal(report.state, "DONE");
    assert.equal(report.baseline.summary.totalDeletes, 301);
    const rows = await db(
      "select count(*) as total from " + schemaOf(workspace) + ".notes",
    );
    assert.equal(Number(rows.rows[0].total), 300);
  }
  console.log(
    "Verified the original session, all engines and simulation history after restart",
  );
}
