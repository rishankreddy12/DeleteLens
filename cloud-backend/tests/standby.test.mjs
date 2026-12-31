import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import handler from "../../frontend/api/index.js";
import { initialize, db } from "../../frontend/cloud/store.mjs";
import { http } from "./http.mjs";

test(
  "a slow Render wake selects standby once, preserves ownership and hands the next read to Spring",
  {
    skip:
      process.env.DL_INTEGRATION_TEST !== "true" ||
      !!process.env.VERCEL ||
      !process.env.DATABASE_URL?.includes("@127.0.0.1:55481/"),
  },
  async (t) => {
    await initialize();
    const token = randomBytes(32).toString("base64url");
    const id = randomUUID();
    await db(
      "insert into dl_private.accounts(id,email,password_hash) values($1,$2,'unused')",
      [id, id + "@example.test"],
    );
    await db(
      "insert into dl_private.sessions values($1,$2,now()+interval '1 hour')",
      [createHash("sha256").update(token).digest("hex"), id],
    );
    Object.assign(process.env, {
      VERCEL_ENV: "production",
      VERCEL_PROJECT_ID: "prj_2XOsYaLCZ6WltO3t3joEuJINrrHm",
      DL_API_BACKEND: "spring",
      DL_SPRING_ORIGIN: "https://example.onrender.com",
    });
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const calls = [];
    const original = globalThis.fetch;
    t.mock.method(globalThis, "fetch", async (url, options) => {
      if (url.hostname !== "example.onrender.com")
        return original(url, options);
      calls.push(url.pathname);
      if (url.pathname === "/") return pending;
      assert.equal(options.method, "GET");
      return http("GET", "workspaces", null, token);
    });
    async function send(body, session = token, path = "workspaces") {
      const req = {
        url: "/api/" + path,
        method: body ? "POST" : "GET",
        body,
        headers: {
          host: "deletelens.vercel.app",
          origin: "https://deletelens.vercel.app",
          "x-deletelens": "workspace",
          "content-type": "application/json",
          "x-vercel-forwarded-for": "192.0.2.3",
          cookie: session ? "__Host-dl_session=" + session : "",
        },
      };
      const res = {
        headers: {},
        setHeader(k, v) {
          this.headers[k] = v;
          return this;
        },
        status(n) {
          this.code = n;
          return this;
        },
        json(data) {
          this.data = data;
        },
        end(raw) {
          this.data = JSON.parse(raw);
        },
      };
      await handler(req, res);
      return res;
    }
    const guest = await send(null, null, "session");
    assert.equal(guest.data.authenticated, false);
    const [created, anonymous] = await Promise.all([
      send({ name: "Wake test", mode: "SANDBOX", dialect: "PostgreSQL" }),
      send(null, null),
    ]);
    assert.equal(anonymous.code, 401);
    assert.equal(created.code, 200);
    assert.equal(created.headers["Server-Timing"], "standby");
    assert.deepEqual(calls, ["/"]);
    release(Response.json({ status: "up" }));
    const list = await send();
    assert.equal(list.code, 200);
    assert.equal(list.headers["Server-Timing"], "spring");
    assert.deepEqual(
      list.data.map((w) => w.id),
      [created.data.id],
    );
    assert.deepEqual(calls, ["/", "/api/workspaces"]);
  },
);
