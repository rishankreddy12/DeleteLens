import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { db, initialize } from "../../frontend/cloud-tests/fixtures.mjs";
import { http } from "./http.mjs";
import { smtpFixture } from "./smtp-fixture.mjs";
const smtp = process.env.DL_MAIL_TRANSPORT === "smtp";
await initialize();

test("Spring proxy boundary and database readiness", async () => {
  const health = await fetch("http://127.0.0.1:18189/api/health");
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.deepEqual(await health.json(), { status: "up" });
  const headers = {
    "X-DL-IP": "vercel",
    "X-Forwarded-For": "192.0.2.1, 192.0.2.2",
  };
  assert.equal((await http("GET", "session", null, null, headers)).status, 200);
  assert.equal(
    (await http("GET", "session", null, null, { "X-DL-IP": "vercel" })).status,
    403,
  );
  assert.equal(
    (await http("POST", "auth/login", {}, null, { "X-DeleteLens": "" })).status,
    403,
  );
  assert.equal((await http("POST", "internal/otp", {})).status, 401);
});

test(`${smtp ? "SMTP over TLS" : "Gmail HTTPS"}, signup, resend limit, password reset, single use and failed delivery`, async (t) => {
  let fail = false,
    refreshes = 0;
  const mail = [];
  const server = smtp
    ? smtpFixture((message) => {
        mail.push(message);
        return !fail;
      })
    : createServer(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += chunk;
        if (req.url === "/token") {
          const params = new URLSearchParams(body);
          assert.equal(params.get("grant_type"), "refresh_token");
          assert.equal(params.get("refresh_token"), "fixture");
          refreshes++;
          return res.end(
            JSON.stringify({ access_token: "test-only", expires_in: 3600 }),
          );
        }
        assert.equal(req.url, "/gmail/v1/users/me/messages/send");
        assert.equal(req.headers.authorization, "Bearer test-only");
        mail.push(Buffer.from(JSON.parse(body).raw, "base64url").toString());
        res.statusCode = fail ? 403 : 200;
        res.end("{}");
      });
  await new Promise((resolve) => server.listen(18190, "127.0.0.1", resolve));
  t.after(() => server.close());
  const email = randomUUID() + "@example.test",
    password = "before123";
  async function issue(email, purpose) {
    const count = mail.length;
    assert.equal(
      (await http("POST", "auth/code", { email, purpose })).status,
      200,
    );
    for (let i = 0; i < 100 && mail.length === count; i++) await pause(50);
    assert.equal(mail.length, count + 1);
    assert.ok(mail.at(-1).includes("To: " + email));
    return mail.at(-1).match(/Use (\d{6})/)[1];
  }
  let code = await issue(email, "signup");
  assert.equal(
    (await http("POST", "auth/code", { email, purpose: "signup" })).status,
    429,
  );
  assert.equal(
    (await http("POST", "auth/signup", { email, password, code })).status,
    200,
  );
  await db("delete from dl_private.auth_limits where bucket=$1", [
    createHash("sha256")
      .update("mail-delay:" + email)
      .digest("hex"),
  ]);
  code = await issue(email, "reset");
  const reset = () =>
    http("POST", "auth/reset", { email, password: "after123", code });
  assert.equal((await reset()).status, 200);
  assert.equal((await reset()).status, 400);
  assert.equal(
    (await http("POST", "auth/login", { email, password: "after123" })).status,
    200,
  );
  assert.equal(refreshes, smtp ? 0 : 1);
  fail = true;
  const other = randomUUID() + "@example.test";
  const rejected = await issue(other, "signup");
  const testRecipient = createHash("sha256").update(other).digest("hex");
  for (let i = 0; i < 100; i++) {
    if (
      !(
        await db("select 1 from dl_private.email_codes where recipient=$1", [
          testRecipient,
        ])
      ).rowCount
    )
      break;
    await pause(40);
  }
  assert.equal(
    (
      await http("POST", "auth/signup", {
        email: other,
        password,
        code: rejected,
      })
    ).status,
    400,
  );
});
