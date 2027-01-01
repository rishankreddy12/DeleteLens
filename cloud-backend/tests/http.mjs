import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { db } from "../../frontend/cloud-tests/fixtures.mjs";
assert.equal(process.env.DL_INTEGRATION_TEST, "true");
assert.equal(new URL(process.env.DATABASE_URL).host, "127.0.0.1:55481");
const tokens = new Map();
export async function http(method, path, body, token, headers = {}) {
  return fetch("http://127.0.0.1:18189/api/" + path, {
    method,
    headers: {
      "X-DL-Gateway": process.env.DL_GATEWAY_KEY,
      "X-DL-IP": "127.0.0.1",
      Origin: process.env.DL_ORIGIN,
      "Content-Type": "application/json",
      "X-DeleteLens": "workspace",
      ...(token ? { Cookie: "__Host-dl_session=" + token } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}
export async function dispatch(
  method,
  path,
  params,
  body,
  background,
  account,
) {
  if (!tokens.has(account.id)) {
    const token = randomBytes(32).toString("base64url");
    await db(
      "insert into dl_private.sessions values($1,$2,now()+interval '1 hour')",
      [createHash("sha256").update(token).digest("hex"), account.id],
    );
    tokens.set(account.id, token);
  }
  for (let i = 0; i < 200; i++) {
    const res = await http(
      method,
      path + "?" + params,
      body,
      tokens.get(account.id),
    );
    const data = await res.json();
    if (res.status === 429 && res.headers.has("retry-after")) {
      await pause(1000 * Number(res.headers.get("retry-after")));
      continue;
    }
    if (!res.ok) throw new Error(path + " " + res.status + " " + data.message);
    if (data.state !== "RUNNING") return data;
    await pause(100);
  }
  throw Error("Preview timed out");
}
