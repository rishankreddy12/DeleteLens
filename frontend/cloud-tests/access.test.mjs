import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/index.js";

const host = "deletelens.vercel.app";
const origin = "https://" + host;
const project = "prj_2XOsYaLCZ6WltO3t3joEuJINrrHm";
async function request(method, url, headers = {}) {
  const response = {
    headers: {},
    setHeader(k,v) { this.headers[k] = v; return this },
    status(code) { this.code = code; return this },
    end(text) { this.body = JSON.parse(text) },
    json(value) { this.body = value },
  };
  await handler({method,url,headers:{host,...headers}},response);
  assert.equal(response.headers["Cache-Control"],"private, no-store");
  return response;
}
test("cloud request boundary and unavailable storage", async () => {
  // node --test runs each suite in its own process. Never open a real database.
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  process.env.VERCEL_PROJECT_ID = project;
  process.env.VERCEL_ENV = "preview";
  assert.equal((await request("GET","/api/session")).code,403);
  process.env.VERCEL_ENV = "production";
  process.env.VERCEL_PROJECT_ID = "other";
  assert.equal((await request("GET","/api/session")).code,403);
  process.env.VERCEL_PROJECT_ID = project;
  assert.equal((await request("GET","/api/index?route=session")).code,503);
  assert.equal((await request("GET","/api/session",{origin:"https://other.invalid"})).code,403);
  const headers = {origin,"content-type":"application/json","x-deletelens":"workspace"};
  for (const key of Object.keys(headers)) {
    assert.equal((await request("POST","/api/workspaces",{...headers,[key]:undefined})).code,403);
  }
  assert.equal((await request("POST","/api/workspaces",{...headers,"content-length":"524289"})).code,413);
  assert.equal((await request("GET","/api/workspaces")).code,503);
});
