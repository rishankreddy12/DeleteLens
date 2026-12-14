import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash, scryptSync } from "node:crypto";
const secret = randomBytes(32).toString("base64url");
process.env.DL_TEST_CLAIM_HASH = createHash("sha256")
  .update(secret)
  .digest("hex");
const { default: handler } = await import("../api/index.js");
import { db } from "../cloud/store.mjs";

const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.NODE_ENV, "test");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, "55481");
assert.equal(url.pathname, "/playground");
process.env.VERCEL_ENV = "production";
process.env.DL_EMAIL_FROM = "test@example.com";
process.env.RESEND_API_KEY = randomUUID();
const mail = new Map();
globalThis.fetch = async (url, options) => {
  assert.equal(url, "https://api.resend.com/emails");
  const envelope = JSON.parse(options.body);
  mail.set(envelope.to[0], envelope.text.match(/\b\d{6}\b/)[0]);
  return new Response("{}", { status: 200 });
};
async function send(email, purpose) {
  const key = email.toLowerCase();
  mail.delete(key);
  const ack = await request("auth/code", { email, purpose });
  assert.deepEqual(ack.body, { accepted: true });
  for (let i = 0; i < 100 && !mail.has(key); i++)
    await new Promise((r) => setTimeout(r, 20));
  assert.ok(mail.has(key));
  return mail.get(key);
}
async function signup(details) {
  return request("auth/signup", {
    ...details,
    code: await send(details.email, "signup"),
  });
}
process.env.VERCEL_PROJECT_ID = "prj_2XOsYaLCZ6WltO3t3joEuJINrrHm";
async function request(path, body, cookie = "") {
  const host = "deletelens.vercel.app";
  const response = {
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.code = code;
      return this;
    },
    end(s) {
      this.body = JSON.parse(s);
    },
    json(b) {
      this.body = b;
    },
  };
  await handler(
    {
      url: "/api/" + path,
      method: body ? "POST" : "GET",
      headers: {
        host,
        cookie,
        origin: "https://" + host,
        "content-type": "application/json",
        "x-deletelens": "workspace",
      },
      body,
    },
    response,
  );
  return response;
}
test("only a signed-in owner can use private workspace data", async () => {
  const credentials = {
    email: "Owner@example.com",
    password: randomBytes(10).toString("hex"),
  };
  assert.equal((await request("workspaces")).code, 401);
  assert.equal((await request("session")).body.canSignUp, true);
  for (const [lane, path, body] of [
    ["read", "session", null],
    ["write", "auth/logout", {}],
  ]) {
    const key = createHash("sha256")
      .update("api:" + lane + ":local")
      .digest("hex");
    await db(
      "insert into dl_private.auth_limits values($1,999,now()+interval '40 seconds') on conflict(bucket) do update set attempts=999",
      [key],
    );
    const limited = await request(path, body);
    assert.equal(limited.code, 429);
    assert.ok(Number(limited.headers["Retry-After"]) > 0);
    await db(
      "update dl_private.auth_limits set expires=now() where bucket=$1",
      [key],
    );
    assert.equal((await request(path, body)).code, 200);
  }
  for (const length of [4, 21])
    assert.equal(
      (
        await request("auth/signup", {
          ...credentials,
          password: "a".repeat(length),
        })
      ).code,
      400,
    );
  const minimum = { email: "minimum@example.com", password: "abcde" };
  assert.equal((await request("auth/signup", minimum)).code, 400);
  assert.equal((await signup(minimum)).code, 200);
  assert.equal((await request("auth/login", minimum)).code, 200);
  const legacyAccount = { email: "legacy@example.com", password: randomUUID() };
  const salt = randomBytes(32).toString("base64url");
  const hash = scryptSync(legacyAccount.password, salt, 64, {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 160 * 1024 * 1024,
  });
  await db(
    "insert into dl_private.accounts(id,email,password_hash) values($1,$2,$3)",
    [
      randomUUID(),
      legacyAccount.email,
      "scrypt$131072$8$1$" + salt + "$" + hash.toString("base64url"),
    ],
  );
  assert.equal((await request("auth/login", legacyAccount)).code, 200);
  const first = await signup(credentials);
  assert.equal(first.code, 200);
  assert.equal(first.body.email, "owner@example.com");
  const set = first.headers["Set-Cookie"];
  assert.match(
    set,
    /^__Host-dl_session=.*; Path=\/; Secure; HttpOnly; SameSite=Strict/,
  );
  const cookie = set.split(";")[0];
  const {
    rows: [account],
  } = await db(
    "select password_hash from dl_private.accounts where email='owner@example.com'",
  );
  assert.ok(account.password_hash.startsWith("scrypt$131072$8$1$"));
  assert.ok(!account.password_hash.includes(credentials.password));
  assert.equal((await request("workspaces", null, cookie)).code, 200);
  assert.equal((await request("auth/signup", credentials)).code, 400);
  const other = await signup({
    ...credentials,
    email: "other@example.com",
  });
  assert.equal(other.code, 200);
  const different = other.headers["Set-Cookie"].split(";")[0];
  const hashes = await db(
    "select distinct password_hash from dl_private.accounts where email in ('other@example.com','owner@example.com')",
  );
  assert.equal(hashes.rowCount, 2);
  const legacy = randomUUID();
  await db(
    "insert into dl_private.workspaces(id,name,mode) values($1,'original','SANDBOX')",
    [legacy],
  );
  assert.deepEqual((await request("workspaces", null, cookie)).body, []);
  const mine = await request(
    "workspaces",
    { mode: "SANDBOX", name: "Private" },
    cookie,
  );
  assert.equal(mine.code, 200);
  const id = mine.body.id;
  assert.deepEqual((await request("workspaces", null, different)).body, []);
  assert.equal(
    (await request("workspaces/" + id + "/schema", null, different)).code,
    404,
  );
  assert.equal(
    (
      await request(
        "workspaces/" + id + "/settings",
        { name: "other" },
        different,
      )
    ).code,
    404,
  );
  assert.equal(
    (
      await request(
        "workspaces/" + id + "/worksheet",
        { sql: "SELECT * FROM students" },
        different,
      )
    ).code,
    404,
  );
  assert.equal(
    (await request("workspaces/" + id + "/simulations", null, different)).code,
    404,
  );
  assert.equal(
    (
      await request(
        "simulations/" + randomUUID() + "/cancel?workspace=" + id,
        {},
        different,
      )
    ).code,
    404,
  );
  assert.equal(
    (
      await request(
        "workspaces",
        { mode: "CONNECTED", name: "test", source: "PROD" },
        different,
      )
    ).code,
    403,
  );
  assert.equal(
    (await request("auth/claim", { code: "wrong" }, different)).code,
    403,
  );
  assert.equal(
    (await request("auth/claim", { code: secret }, cookie)).body.imported,
    1,
  );
  assert.equal(
    (await request("auth/claim", { code: secret }, different)).code,
    403,
  );
  assert.equal((await request("workspaces", null, cookie)).body.length, 2);
  assert.deepEqual((await request("workspaces", null, different)).body, []);
  const base = "workspaces/" + id;
  const sharedPath = base + "/share";
  const runSql = (sql) => request(base + "/worksheet", { sql }, cookie);
  const importCode = (code) =>
    request("workspaces/import", { code, name: "Shared school" }, different);
  const setup = await runSql(
    "CREATE TABLE students (id integer PRIMARY KEY, email varchar(100) UNIQUE, city text DEFAULT 'Pune'); CREATE TABLE grades (id integer PRIMARY KEY, student integer REFERENCES students(id) ON DELETE CASCADE); INSERT INTO students (id,email) VALUES (1,'private@example.com');",
  );
  assert.equal(setup.code, 200, JSON.stringify(setup.body));
  assert.equal(
    (await request(sharedPath, { action: "generate" }, different)).code,
    404,
  );
  assert.equal((await request(sharedPath, { action: "generate" })).code, 401);
  const issued = await request(sharedPath, { action: "generate" }, cookie);
  assert.equal(issued.code, 200, JSON.stringify(issued.body));
  assert.equal(
    (await runSql("CREATE TABLE later (id integer PRIMARY KEY)")).code,
    200,
  );
  const shared = await importCode(issued.body.code);
  assert.equal(shared.code, 200, JSON.stringify(shared.body));
  assert.equal(shared.body.name, "Shared school");
  const copy = "workspaces/" + shared.body.id;
  assert.equal((await request(copy + "/schema", null, cookie)).code, 404);
  const catalog = (await request(copy + "/schema", null, different)).body;
  assert.equal(Object.keys(catalog.tables).length, 2);
  assert.equal(catalog.relationships[0].action, "CASCADE");
  const student = Object.values(catalog.tables).find(
    (t) => t.name === "students",
  );
  assert.deepEqual(student.pk, ["id"]);
  assert.match(student.columns.find((c) => c.name === "city").initial, /Pune/);
  assert.deepEqual(
    (await request(copy + "/tables/" + student.id + "/rows", null, different))
      .body,
    [],
  );
  assert.deepEqual(
    (await request(copy + "/simulations", null, different)).body,
    [],
  );
  assert.equal(
    (await request("workspaces", null, different)).body[0].id,
    shared.body.id,
  );
  assert.equal(
    (await request(sharedPath, { action: "revoke" }, different)).code,
    404,
  );
  const newCode = (await request(sharedPath, { action: "generate" }, cookie))
    .body.code;
  assert.equal((await importCode(issued.body.code)).code, 404);
  await request(sharedPath, { action: "revoke" }, cookie);
  assert.equal((await importCode(newCode)).code, 404);
  const lastCode = (await request(sharedPath, { action: "generate" }, cookie))
    .body.code;
  await db(
    "update dl_private.schema_shares set expires=now()-interval '1 second' where workspace=$1",
    [id],
  );
  assert.equal((await importCode(lastCode)).code, 404);
  assert.equal((await request(copy + "/schema", null, different)).code, 200);
  const remove = "workspaces/" + id + "/delete";
  assert.equal(
    (await request(remove, { confirmation: "Private" }, different)).code,
    404,
  );
  assert.equal(
    (await request(remove, { confirmation: "wrong" }, cookie)).code,
    409,
  );
  const current = (await request("workspaces", null, cookie)).body.find(
    (x) => x.id === id,
  );
  await db(
    "insert into dl_private.history(id,workspace,kind,body) values($1,$2,'preview','{}')",
    [randomUUID(), id],
  );
  assert.equal(
    (await request(remove, { confirmation: current.name }, cookie)).code,
    200,
  );
  for (const table of ["history", "events", "schema_shares"])
    assert.equal(
      (
        await db("select 1 from dl_private." + table + " where workspace=$1", [
          id,
        ])
      ).rowCount,
      0,
    );
  const exists = async (id) =>
    (
      await db("select 1 from pg_namespace where nspname=$1", [
        "dl_" + id.replaceAll("-", ""),
      ])
    ).rowCount;
  assert.equal(await exists(id), 0);
  assert.equal((await request(copy + "/schema", null, different)).code, 200);
  const removal = {
    confirmation: "other@example.com",
    password: credentials.password,
  };
  assert.equal((await request("auth/delete", removal, cookie)).code, 400);
  assert.equal(
    (await request("auth/delete", { ...removal, password: "wrong" }, different))
      .code,
    403,
  );
  assert.equal(await exists(shared.body.id), 1);
  const extra = await request("auth/login", {
    email: removal.confirmation,
    password: removal.password,
  });
  const deleted = await request("auth/delete", removal, different);
  assert.equal(deleted.code, 200);
  assert.match(deleted.headers["Set-Cookie"], /Max-Age=0/);
  assert.equal(await exists(shared.body.id), 0);
  assert.equal(
    (
      await request(
        "workspaces",
        null,
        extra.headers["Set-Cookie"].split(";")[0],
      )
    ).code,
    401,
  );
  assert.equal(
    (
      await db("select 1 from dl_private.accounts where email=$1", [
        removal.confirmation,
      ])
    ).rowCount,
    0,
  );
  assert.equal((await request("auth/logout", {}, cookie)).code, 200);
  assert.equal((await request("workspaces", null, cookie)).code, 401);
  assert.equal(
    (await request("auth/login", { ...credentials, password: randomUUID() }))
      .code,
    401,
  );
  const login = await request("auth/login", credentials);
  assert.equal(login.code, 200);
  const second = login.headers["Set-Cookie"].split(";")[0];
  assert.notEqual(second, cookie);
  assert.equal(
    (await request("session", null, second)).body.authenticated,
    true,
  );
  await db("update dl_private.sessions set expires=now()-interval '1 minute'");
  assert.equal((await request("workspaces", null, second)).code, 401);
  const ownerAgain = await request("auth/login", credentials);
  const ownerCookie = ownerAgain.headers["Set-Cookie"].split(";")[0];
  assert.equal(
    (
      await request(
        "auth/delete",
        { confirmation: "owner@example.com", password: credentials.password },
        ownerCookie,
      )
    ).code,
    200,
  );
  const fresh = await request("auth/login", minimum);
  const newSession = fresh.headers["Set-Cookie"].split(";")[0];
  assert.equal(
    (await request("auth/claim", { code: secret }, newSession)).code,
    403,
  );
  assert.equal((await request("session")).body.canSignUp, true);
});
test("reset codes are scoped, expiring, single-use and revoke sessions", async () => {
  const email = "reset@example.com",
    password = "test-only-1";
  const account = await signup({ email, password });
  const cookie = account.headers["Set-Cookie"].split(";")[0];
  const resend = () => request("auth/code", { email, purpose: "reset" });
  assert.equal((await resend()).code, 429);
  const clearDelay = () =>
    db("delete from dl_private.auth_limits where bucket=$1", [
      createHash("sha256")
        .update("mail-delay:" + email)
        .digest("hex"),
    ]);
  const submit = (code) =>
    request("auth/reset", { email, password: "test-only-2", code });
  await clearDelay();
  const expired = await send(email, "reset");
  await db(
    "update dl_private.email_codes set expires=now() where purpose='reset'",
  );
  assert.equal((await submit(expired)).code, 400);
  await clearDelay();
  const locked = await send(email, "reset");
  for (let i = 0; i < 5; i++)
    assert.equal(
      (await submit(locked === "111111" ? "222222" : "111111")).code,
      400,
    );
  assert.equal((await submit(locked)).code, 400);
  await clearDelay();
  const code = await send(email, "reset");
  assert.equal(
    (await request("auth/signup", { email, password, code })).code,
    400,
  );
  const pair = await Promise.all([submit(code), submit(code)]);
  assert.deepEqual(pair.map((x) => x.code).sort(), [200, 400]);
  assert.equal((await submit(code)).code, 400);
  assert.equal((await request("workspaces", null, cookie)).code, 401);
  assert.equal((await request("auth/login", { email, password })).code, 401);
  assert.equal(
    (await request("auth/login", { email, password: "test-only-2" })).code,
    200,
  );
  assert.deepEqual(
    (
      await request("auth/code", {
        email: "unknown@example.com",
        purpose: "reset",
      })
    ).body,
    { accepted: true },
  );
});
