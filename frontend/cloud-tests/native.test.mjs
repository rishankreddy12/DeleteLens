import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dispatch } from "../../cloud-backend/tests/http.mjs";
import { db, initialize, workspace } from "./fixtures.mjs";
import { DatabaseSync } from "node:sqlite";
import mysql from "mysql2/promise";
import { randomUUID } from "node:crypto";
const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.NODE_ENV, "test");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, "55481");
assert.equal(url.pathname, "/playground");
const account = { id: randomUUID() };
await initialize();
await db(
  "insert into dl_private.accounts(id,email,password_hash) values($1,$2,'test')",
  [account.id, account.id + "@example.test"],
);
const call = async (path, data, query = "") => {
  const work = [];
  const response = await dispatch(
    data ? "POST" : "GET",
    path,
    new URLSearchParams(query),
    data,
    (p) => work.push(p),
    account,
  );
  await Promise.all(work);
  return response;
};

import { join } from "node:path";
assert.ok(process.env.DL_TEST_SQLITE_DIR);
assert.equal(new URL(process.env.DL_MYSQL_URL).host, "127.0.0.1:55306");
for (const dialect of ["SQLite", "MySQL"]) {
  test("native " + dialect + " storage, changes and previews", async () => {
    const m = dialect === "MySQL",
      w = await call("workspaces", { name: dialect, mode: "SANDBOX", dialect });
    assert.equal(w.native, true);
    const p = "workspaces/" + w.id + "/",
      sql = (text) => call(p + "worksheet", { sql: text });
    assert.match(
      (await sql(m ? "SELECT VERSION();" : "SELECT sqlite_version();"))
        .results[0].rows[0][0],
      m ? /^8\./ : /^3\./,
    );
    const pk = m
      ? "INT AUTO_INCREMENT PRIMARY KEY"
      : "INTEGER PRIMARY KEY AUTOINCREMENT";
    await sql(
      "CREATE TABLE students(id " +
        pk +
        ",name " +
        (m ? "VARCHAR(120)" : "TEXT") +
        "); CREATE TABLE grades(id " +
        pk +
        ",student INT REFERENCES students(id) ON DELETE CASCADE ON UPDATE CASCADE);INSERT INTO students(name) VALUES ('A'),('B');INSERT INTO grades(student) VALUES(1)",
    );
    const {
      native_state: { rev },
    } = await workspace(w.id, account);
    assert.equal(
      (
        await db("select 1 from pg_namespace where nspname=$1", [
          "dl_" + w.id.replaceAll("-", ""),
        ])
      ).rowCount,
      0,
    );
    if (m) {
      const conn = await mysql.createConnection(process.env.DL_MYSQL_URL);
      try {
        const [rows] = await conn.query(
          "SELECT name FROM dl_" + rev + "_1 ORDER BY id",
        );
        assert.equal(rows[0].name, "A");
      } finally {
        await conn.end();
      }
    } else {
      const file = join(process.env.DL_TEST_SQLITE_DIR, rev);
      assert.equal(
        (await readFile(file)).subarray(0, 15).toString(),
        "SQLite format 3",
      );
      const conn = new DatabaseSync(file, { readOnly: true });
      try {
        assert.equal(
          conn.prepare("SELECT count(*) AS n FROM students").get().n,
          2,
        );
      } finally {
        conn.close();
      }
    }
    const cat = await call(p + "schema"),
      fk = cat.relationships[0];
    const request = {
      operation: "DELETE",
      keys: [{ id: "1" }],
      tableId: "1",
      fingerprint: cat.fingerprint,
      overrides: { [fk.id]: "RESTRICT" },
    };
    const job = await call(p + "comparisons", request);
    const report = await call(
      "simulations/" + job.id,
      null,
      "workspace=" + w.id,
    );
    assert.equal(report.state, "DONE");
    assert.equal(report.baseline.summary.totalDeletes, 2);
    assert.equal(report.alternative.status, "BLOCKED");
    assert.equal(
      (await sql("DELETE FROM students WHERE id=1")).impact.tables.length,
      2,
    );
    assert.equal(
      (await sql("UPDATE students SET id=3 WHERE id=1")).impact.tables[1]
        .updated,
      1,
    );
    if (m) assert.ok((await sql("TRUNCATE students")).impact.blocked);
    await assert.rejects(
      sql(
        "insert into grades(student) values(2);insert into grades(student) values(99)",
      ),
    );
    assert.equal((await call(p + "tables/2/rows")).length, 1);
    assert.equal(
      (await sql("select * from students")).results[0].rows.length,
      2,
    );
    const change = {
      tableId: "1",
      operation: "sql",
      sql: "alter table students rename column name to title",
      fingerprint: cat.fingerprint,
      apply: false,
    };
    const review = await call(p + "schema/change", change);
    await call(p + "schema/change", {
      ...change,
      count: review.count,
      apply: true,
    });
    assert.equal(
      (await sql("select title from students where id=1")).results[0]
        .rows[0][0],
      "A",
    );
    const { code } = await call(p + "share", { action: "generate" });
    const copy = await call("workspaces/import", { code });
    assert.equal(copy.native, true);
    assert.equal(
      (await call("workspaces/" + copy.id + "/tables/1/rows")).length,
      0,
    );
    for (const item of [w, copy])
      await call("workspaces/" + item.id + "/delete", {
        confirmation: item.name,
      });
    assert.equal((await db("select * from dl_private.native_gc")).rowCount, 0);
  });
}
