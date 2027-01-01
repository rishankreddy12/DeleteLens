import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";

assert.equal(process.env.DL_INTEGRATION_TEST, "true");
assert.equal(process.env.NODE_ENV, "test");
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.host, "127.0.0.1:55481");
assert.equal(url.pathname, "/playground");
assert.equal(url.search, "");
assert.equal(new URL(process.env.DL_MYSQL_URL).host, "127.0.0.1:55306");
const pool = new pg.Pool({
  host: "127.0.0.1",
  port: 55481,
  user: "postgres",
  database: "playground",
  password: url.password,
  allowExitOnIdle: true,
});
export const db = (...args) => pool.query(...args);
export async function initialize() {
  const sql = new URL(
    "../../cloud-backend/src/main/resources/bootstrap.sql",
    import.meta.url,
  );
  await db(await readFile(sql, "utf8"));
}
export async function transaction(reader, write, fn) {
  assert.equal(reader, null);
  assert.equal(write, true);
  const c = await pool.connect();
  try {
    await c.query("begin");
    const value = await fn(c);
    await c.query("commit");
    return value;
  } catch (error) {
    await c.query("rollback");
    throw error;
  } finally {
    c.release();
  }
}
export const schemaOf = ({ id }) => "dl_" + id.replaceAll("-", "");
export async function workspace(id, account) {
  return (
    await db(
      "select * from dl_private.workspaces where id=$1 and account_id=$2",
      [id, account.id],
    )
  ).rows[0];
}
// Dialect-labelled PostgreSQL workspaces predate native storage.
export async function legacyWorkspace(c, account, id, dialect) {
  assert.match(id, /^[a-f0-9-]{36}$/);
  await c.query("create schema " + schemaOf({ id }));
  return (
    await c.query(
      "insert into dl_private.workspaces(id,name,mode,account_id,dialect) values($1,$2,'SANDBOX',$3,$2) returning *",
      [id, dialect, account.id],
    )
  ).rows[0];
}
