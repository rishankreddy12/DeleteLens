import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import handler from "../../frontend/api/index.js";

test("same-origin gateway strips spoofed infrastructure headers and never retries writes", async (t) => {
  const secret = randomBytes(32).toString("hex");
  Object.assign(process.env, {
    VERCEL_ENV: "production",
    VERCEL_PROJECT_ID: "prj_2XOsYaLCZ6WltO3t3joEuJINrrHm",
    DL_GATEWAY_KEY: secret,
    DL_API_BACKEND: "spring",
    DL_SPRING_ORIGIN: "https://example.a.run.app",
  });
  const request = {
    method: "POST",
    url: "/api/index?route=workspaces&initial=1",
    body: { name: "Example" },
    headers: {
      "x-dl-gateway": "fake",
      "x-dl-ip": "fake",
      "x-vercel-forwarded-for": "192.0.2.1",
      host: "deletelens.vercel.app",
      origin: "https://deletelens.vercel.app",
      "content-type": "application/json",
      "x-deletelens": "workspace",
      cookie: "other=private; __Host-dl_session=" + "x".repeat(43),
    },
  };
  const response = {
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
      return this;
    },
    status(n) {
      this.code = n;
      return this;
    },
    json(o) {
      this.body = o;
    },
    end(s) {
      this.body = JSON.parse(s);
    },
  };
  const fake = t.mock.method(globalThis, "fetch", async (target, config) => {
    assert.equal(
      target.href,
      "https://example.a.run.app/api/workspaces?initial=1",
    );
    assert.equal(config.headers["X-DL-IP"], "192.0.2.1");
    assert.equal(config.headers["X-DL-Gateway"], secret);
    assert.equal(config.headers.Cookie, "__Host-dl_session=" + "x".repeat(43));
    return Response.json(
      { message: "throttled" },
      {
        status: 429,
        headers: {
          "Retry-After": "15",
          "Set-Cookie": "__Host-dl_session=; Secure",
        },
      },
    );
  });
  await handler(request, response);
  assert.equal(response.code, 429);
  assert.equal(response.headers["retry-after"], "15");
  assert.match(response.headers["set-cookie"], /Secure/);
  assert.equal(fake.mock.callCount(), 1);
  fake.mock.mockImplementation(async () => {
    throw Error("upstream unavailable");
  });
  await handler(request, response);
  assert.equal(response.code, 503);
  assert.equal(fake.mock.callCount(), 2);
});
