import { DatabaseSync } from "node:sqlite";
import { X509Certificate } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { get, put, del } from "@vercel/blob";
import mysql from "mysql2/promise";
import { check } from "./validation.mjs";

export function mysqlCA(raw) {
  if (!raw?.trim()) return undefined;
  try {
    let value = raw
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/\\r\\n|\\n/g, "\n");
    if (!value.includes("-----BEGIN CERTIFICATE-----")) {
      const bytes = Buffer.from(value.replace(/\s/g, ""), "base64");
      value = bytes.toString().includes("-----BEGIN CERTIFICATE-----")
        ? bytes.toString()
        : new X509Certificate(bytes).toString();
    }
    const block =
      /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g;
    const certificates = Array.from(value.matchAll(block), ([, body]) => {
      const cert = new X509Certificate(
        Buffer.from(body.replace(/\s/g, ""), "base64"),
      );
      if (!cert.ca) throw Error();
      return cert.toString();
    });
    if (!certificates.length || value.replace(block, "").trim()) throw Error();
    return certificates.join("\n");
  } catch {
    check(false, "Invalid MySQL CA certificate configuration.", 503);
  }
}

const testDir = () =>
  process.env.NODE_ENV === "test" &&
  !process.env.VERCEL_ENV &&
  process.env.DL_TEST_SQLITE_DIR;
function mysqlConfig() {
  try {
    const url = new URL(process.env.DL_MYSQL_URL);
    if (
      url.protocol !== "mysql:" ||
      !url.hostname ||
      !url.username ||
      !url.password ||
      url.hash ||
      url.port === "0" ||
      !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname)
    )
      return null;
    return {
      host: url.hostname,
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1),
    };
  } catch {
    // Invalid URL exceptions can contain the full connection string.
    return null;
  }
}
export function engines() {
  return {
    MySQL: !!mysqlConfig(),
    SQLite: !!(
      testDir() ||
      process.env.BLOB_READ_WRITE_TOKEN ||
      process.env.BLOB_STORE_ID
    ),
  };
}
function version(v) {
  check(/^[a-f0-9]{32}$/.test(v), "Invalid storage version.");
  return v;
}
const objectName = (v) => "sqlite/" + version(v) + ".sqlite";
const mysqlName = (rev, id) => {
  check(/^\d{1,10}$/.test(id));
  return "`dl_" + version(rev) + "_" + id + "`";
};
async function connect() {
  const config = mysqlConfig();
  check(
    config,
    "MySQL is not configured. Ask the operator to connect DL_MYSQL_URL.",
    503,
  );
  const local =
    process.env.NODE_ENV === "test" &&
    !process.env.VERCEL_ENV &&
    config.host === "127.0.0.1";
  const c = await mysql.createConnection({
    ...config,
    ssl: local
      ? undefined
      : {
          rejectUnauthorized: true,
          verifyIdentity: true,
          ca: mysqlCA(process.env.DL_MYSQL_CA_PEM),
        },
    multipleStatements: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    dateStrings: true,
    connectTimeout: 6000,
    charset: "utf8mb4",
  });
  try {
    await c.query(
      "SET SESSION sql_mode='STRICT_ALL_TABLES,NO_BACKSLASH_ESCAPES,NO_ENGINE_SUBSTITUTION', SESSION lock_wait_timeout=5, SESSION innodb_lock_wait_timeout=5",
    );
    const [[r]] = await c.query("SELECT VERSION() AS v");
    check(
      /^8\.|^9\./.test(r.v) && !r.v.includes("MariaDB"),
      "MySQL 8 or 9 is required.",
      503,
    );
    return c;
  } catch (e) {
    c.destroy();
    throw e;
  }
}
export async function eraseVersion(dialect, rev, ids) {
  if (!rev) return;
  if (dialect === "SQLite") {
    if (testDir())
      return unlink(join(testDir(), version(rev))).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
    return del(objectName(rev));
  }
  if (!ids.length) return;
  const c = await connect();
  try {
    await c.query("SET FOREIGN_KEY_CHECKS=0");
    await c.query(
      "DROP TABLE IF EXISTS " + ids.map((id) => mysqlName(rev, id)).join(","),
    );
  } finally {
    await c.end();
  }
}
function normalized(rows) {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([k, v]) => [k, v == null ? null : String(v)]),
    ),
  );
}
async function download(rev) {
  if (testDir()) return readFile(join(testDir(), version(rev)));
  const result = await get(objectName(rev), {
    access: "private",
    useCache: false,
  });
  check(
    result?.statusCode === 200,
    "SQLite file unavailable. Retry later.",
    503,
  );
  return Buffer.from(await new Response(result.stream).arrayBuffer());
}
export async function withEngine(dialect, old, rev, fn) {
  check(engines()[dialect], dialect + " storage is unavailable.", 503);
  if (dialect === "MySQL") {
    const c = await connect();
    try {
      return await fn({
        mysql: true,
        name: (t) => mysqlName(rev, t.id),
        prior: (t) => mysqlName(old, t.id),
        run: async (sql, params = []) => {
          const [rows] = await c.execute({ sql, timeout: 12000 }, params);
          return Array.isArray(rows) ? normalized(rows) : [];
        },
        save: async () => {},
      });
    } finally {
      await c.end();
    }
  }
  const dir = await mkdtemp(join(tmpdir(), "dl-"));
  let database;
  try {
    const path = join(dir, "workspace.sqlite"),
      previous = join(dir, "prior.sqlite");
    if (old)
      await writeFile(old === rev ? path : previous, await download(old), {
        mode: 0o600,
      });
    database = new DatabaseSync(path, {
      enableForeignKeyConstraints: true,
      enableDoubleQuotedStringLiterals: false,
    });
    database.exec(
      "PRAGMA trusted_schema=OFF;PRAGMA max_page_count=2048;PRAGMA journal_mode=DELETE;PRAGMA user_version=1;",
    );
    if (old && old !== rev)
      database.prepare("ATTACH DATABASE ? AS prior").run(previous);
    const name = (t) => "`" + t.name + "`";
    return await fn({
      mysql: false,
      name,
      prior: (t) => "prior." + name(t),
      run: async (sql, params = []) => {
        const stmt = database.prepare(sql);
        stmt.setReadBigInts(true);
        return normalized(stmt.all(...params));
      },
      save: async () => {
        database.close();
        database = null;
        const data = await readFile(path);
        check(data.length <= 8388608, "SQLite workspace limit is 8 MB.");
        if (testDir())
          await writeFile(join(testDir(), version(rev)), data, { flag: "wx" });
        else
          await put(objectName(rev), data, {
            access: "private",
            addRandomSuffix: false,
            contentType: "application/vnd.sqlite3",
          });
      },
    });
  } finally {
    database?.close();
    await rm(dir, { recursive: true, force: true });
  }
}
