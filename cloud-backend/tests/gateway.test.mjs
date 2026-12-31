import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import handler from "../../frontend/api/index.js";
import {
  createWakeGate,
  forwardToSpring,
  USE_STANDBY,
} from "../../frontend/cloud/spring.mjs";

const origin = "https://example.onrender.com";

test("one health poll for concurrent requests, HTML and network errors recover, readiness expires", async () => {
  let elapsed = 0,
    attempts = 0;
  const gate = createWakeGate({
    now: () => elapsed,
    sleep: async (ms) => {
      elapsed += ms;
    },
    probe: async (url, options) => {
      if (
        url.href !== origin + "/" ||
        JSON.stringify(options.headers) !== '{"Accept":"application/json"}' ||
        options.body
      )
        return Response.json({ status: "unsafe" });
      attempts++;
      if (attempts === 1) throw Error("network reset");
      if (attempts === 2) return new Response("starting", { status: 502 });
      if (attempts === 3) return new Response("<html>loading</html>");
      if (elapsed < 65_000) return new Response("sleeping", { status: 503 });
      return Response.json({ status: "up" });
    },
  });
  const pending = gate.ready(origin);
  assert.equal(pending, gate.ready(origin));
  assert.equal(await pending, true);
  assert.ok(elapsed >= 65_000 && elapsed < 73_000);
  const total = attempts;
  assert.equal(await gate.ready(origin), true);
  assert.equal(attempts, total);
  elapsed += 61_000;
  assert.equal(await gate.ready(origin), true);
  assert.equal(attempts, total + 1);
});

test("persistent outages are bounded and readiness recovers on a later visit", async () => {
  let elapsed = 0,
    up = false;
  const gate = createWakeGate({
    now: () => elapsed,
    sleep: async (ms) => {
      elapsed += ms;
    },
    probe: async () =>
      up ? Response.json({ status: "up" }) : new Response("", { status: 502 }),
  });
  assert.equal(await gate.ready(origin), USE_STANDBY);
  assert.equal(elapsed, 100_000);
  up = true;
  assert.equal(await gate.ready(origin), true);
});

test("Render health failure never forwards a write, and an ambiguous write is never repeated", async (t) => {
  process.env.DL_SPRING_ORIGIN = origin;
  process.env.DL_GATEWAY_KEY = randomBytes(32).toString("hex");
  let attempts = [];
  const stub = t.mock.method(globalThis, "fetch", async (url) => {
    attempts.push(url.pathname);
    return Response.json({ status: "awaiting_configuration" });
  });
  const req = {
    method: "POST",
    headers: { "x-vercel-forwarded-for": "192.0.2.2" },
    body: { name: "fixture" },
  };
  const res = {
    setHeader() {},
    status(n) {
      this.code = n;
      return this;
    },
    json() {},
  };
  const run = () => forwardToSpring(req, res, "workspaces", new URL(origin));
  await run();
  assert.equal(res.code, 504);
  assert.deepEqual(attempts, ["/"]);
  stub.mock.mockImplementation(async (url, options) => {
    attempts.push(url.pathname);
    if (url.pathname === "/") return Response.json({ status: "up" });
    assert.equal(options.method, "POST");
    throw Error("lost response");
  });
  await assert.rejects(run(), /lost response/);
  assert.deepEqual(attempts, ["/", "/", "/api/workspaces"]);
});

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
