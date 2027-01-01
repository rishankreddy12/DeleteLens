import { test } from "node:test";
import assert from "node:assert/strict";
import {
  randomUUID,
  randomBytes,
  createHash,
  createHmac,
  scryptSync,
} from "node:crypto";
import { db, initialize } from "../../frontend/cloud-tests/fixtures.mjs";
import { dispatch as secondSession } from "./http.mjs";
import { http } from "./http.mjs";
await initialize();
test("legacy data across cutover, owner isolation, private sharing and account cleanup", async () => {
  const account = { id: randomUUID() },
    email = account.id + "@example.test";
  await db(
    "insert into dl_private.accounts(id,email,password_hash) values($1,$2,'unused')",
    [account.id, email],
  );
  const token = randomBytes(32).toString("base64url");
  const digest = (value) => createHash("sha256").update(value).digest("hex");
  await db(
    "insert into dl_private.sessions values($1,$2,now()+interval '1 hour')",
    [digest(token), account.id],
  );
  const request = async (path, body, session = token) => {
    const res = await http(body ? "POST" : "GET", path, body, session);
    assert.equal(res.status, 200, path);
    return res.json();
  };
  const other = randomUUID() + "@example.test",
    nonce = randomUUID(),
    recipient = digest(other);
  const proof = createHmac("sha256", process.env.DL_OTP_SECRET)
    .update(
      ["DeleteLens-otp-v1", recipient, "signup", nonce, "001122"].join(":"),
    )
    .digest("hex");
  await db(
    "insert into dl_private.email_codes(recipient,purpose,nonce,proof,expires) values($1,'signup',$2,$3,now()+interval '1 minute')",
    [recipient, nonce, proof],
  );
  const signup = await http("POST", "auth/signup", {
    email: other,
    password: "secret123",
    code: "001122",
  });
  assert.equal(signup.status, 200);
  const guest = signup.headers.get("set-cookie").split(";")[0].split("=")[1];
  const stored = (
    await db("select password_hash from dl_private.accounts where email=$1", [
      other,
    ])
  ).rows[0].password_hash.split("$");
  assert.equal(
    scryptSync("secret123", stored[4], 64, {
      N: 131072,
      r: 8,
      p: 1,
      maxmem: 160 * 1024 * 1024,
    }).toString("base64url"),
    stored[5],
  );
  const viaSession = (path, body) =>
    secondSession(
      body ? "POST" : "GET",
      path,
      new URLSearchParams(),
      body,
      () => {},
      account,
    );
  for (const dialect of ["PostgreSQL", "SQLite", "MySQL"]) {
    const workspace = await viaSession("workspaces", {
      name: "Existing",
      mode: "SANDBOX",
      dialect,
    });
    const base = "workspaces/" + workspace.id + "/";
    await viaSession(base + "worksheet", {
      sql: "create table students(id int primary key);insert into students values(42)",
    });
    const cat = await viaSession(base + "schema");
    assert.equal((await request(base + "schema")).fingerprint, cat.fingerprint);
    assert.equal((await http("GET", base + "schema", null, guest)).status, 404);
    assert.deepEqual(
      (await request(base + "worksheet", { sql: "select * from students" }))
        .results[0].rows,
      [["42"]],
    );
    await request(base + "worksheet", {
      sql: "insert into students values(43)",
    });
    assert.equal(
      (await viaSession(base + "worksheet", { sql: "select * from students" }))
        .results[0].rows.length,
      2,
    );
    const { code } = await request(base + "share", { action: "generate" });
    const copy = await request("workspaces/import", { code }, guest);
    assert.deepEqual(
      (
        await request(
          "workspaces/" + copy.id + "/worksheet",
          { sql: "select * from students" },
          guest,
        )
      ).results[0].rows,
      [],
    );
    await request(base + "share", { action: "revoke" });
    assert.equal(
      (await http("POST", "workspaces/import", { code }, guest)).status,
      404,
    );
  }
  assert.equal(
    (
      await http(
        "POST",
        "auth/delete",
        { confirmation: other, password: "wrong" },
        guest,
      )
    ).status,
    403,
  );
  assert.deepEqual(
    await request(
      "auth/delete",
      { confirmation: other, password: "secret123" },
      guest,
    ),
    { deleted: true },
  );
  assert.equal((await http("GET", "workspaces", null, guest)).status, 401);
  assert.equal((await request("workspaces")).length, 3);
});
