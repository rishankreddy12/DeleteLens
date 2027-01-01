import { test } from "node:test";
import assert from "node:assert/strict";
import {
  randomUUID,
  randomBytes,
  scryptSync,
  createHash,
  createHmac,
} from "node:crypto";
import { db, initialize } from "../../frontend/cloud-tests/fixtures.mjs";
import { http } from "./http.mjs";
await initialize();
test("Node password and session continuity, scope, logout and reset", async () => {
  const salt = randomBytes(32).toString("base64url"),
    password = "existing-secret";
  const hash = scryptSync(password, salt, 64, {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 160 * 1024 * 1024,
  }).toString("base64url");
  const id = randomUUID(),
    email = id + "@example.test";
  await db(
    "insert into dl_private.accounts(id,email,password_hash) values ($1,$2,$3)",
    [id, email, "scrypt$131072$8$1$" + salt + "$" + hash],
  );
  assert.equal(
    (await http("GET", "session", null, null, { "X-DL-Gateway": "wrong" }))
      .status,
    403,
  );
  assert.equal(
    (
      await http("POST", "auth/login", { email, password }, null, {
        Origin: "https://invalid.example",
      })
    ).status,
    403,
  );
  assert.equal((await http("GET", "workspaces")).status, 401);
  const res = await http("POST", "auth/login", { email, password });
  assert.equal(res.status, 200);
  const token = res.headers.get("set-cookie").split(";")[0].split("=")[1];
  assert.equal(
    (await (await http("GET", "session", null, token)).json()).email,
    email,
  );
  const nonce = randomUUID(),
    recipient = createHash("sha256").update(email).digest("hex");
  const proof = createHmac("sha256", process.env.DL_OTP_SECRET)
    .update(
      ["DeleteLens-otp-v1", recipient, "reset", nonce, "001122"].join(":"),
    )
    .digest("hex");
  await db(
    "insert into dl_private.email_codes(recipient,purpose,account,nonce,proof,expires) values($1,'reset',$2,$3,$4,now()+interval '1 minute')",
    [recipient, id, nonce, proof],
  );
  const reset = (code) =>
    http("POST", "auth/reset", { email, password: "changed-value", code });
  assert.equal((await reset("002233")).status, 400);
  assert.equal((await reset("001122")).status, 200);
  assert.equal((await reset("001122")).status, 400);
  assert.equal((await http("GET", "workspaces", null, token)).status, 401);
  const next = await http("POST", "auth/login", {
    email,
    password: "changed-value",
  });
  assert.equal(next.status, 200);
  const newToken = next.headers.get("set-cookie").split(";")[0].split("=")[1];
  assert.equal((await http("POST", "auth/logout", {}, newToken)).status, 200);
  assert.equal((await http("GET", "workspaces", null, newToken)).status, 401);
});
