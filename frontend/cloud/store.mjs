import { startNative, nativeAnalysis, retire, collect } from "./native.mjs";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { check, q, catalog } from "./schema.mjs";
import { analyze, validate } from "./analyze.mjs";

const pools = new Map();
const failure =
  "Managed PostgreSQL is unavailable. Connect the production database in Vercel Storage and redeploy.";
export function readers() {
  return Object.keys(process.env)
    .filter((k) => /^DL_READER_[A-Z0-9_]{1,40}$/.test(k))
    .map((k) => k.slice(10))
    .sort();
}
function pool(reader) {
  if (reader)
    check(
      readers().includes(reader),
      "Configure this read-only source in Vercel first.",
      403,
    );
  const raw = reader
    ? process.env["DL_READER_" + reader]
    : process.env.DATABASE_URL || process.env.POSTGRES_URL;
  check(raw, failure, 503);
  if (!pools.has(reader)) {
    const url = new URL(raw);
    check(
      ["postgres:", "postgresql:"].includes(url.protocol) &&
        url.username &&
        url.hostname,
      "Invalid server database settings.",
      503,
    );
    const testing =
      process.env.NODE_ENV === "test" &&
      !process.env.VERCEL &&
      url.hostname === "127.0.0.1" &&
      url.port === "55481";
    const p = new pg.Pool({
      host: url.hostname,
      port: Number(url.port || 5432),
      database: decodeURIComponent(url.pathname.slice(1)),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      ssl: testing ? false : { rejectUnauthorized: true },
      max: reader ? 2 : 5,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 7000,
      query_timeout: 13000,
      allowExitOnIdle: true,
    });
    p.on("error", () => console.error("Idle database connection closed"));
    pools.set(reader, p);
  }
  return pools.get(reader);
}
export async function transaction(reader, write, fn) {
  check(!reader || !write, "Read-only workspace.", 403);
  const c = await pool(reader).connect();
  let broken = false,
    committing = false,
    committed = false;
  try {
    const begin = write
      ? "begin"
      : "begin isolation level repeatable read read only";
    await c.query(
      begin +
        ";" +
        "set local search_path=pg_catalog;set local statement_timeout='10s';set local lock_timeout='3s';set local idle_in_transaction_session_timeout='20s'",
    );
    if (reader) {
      const {
        rows: [r],
      } =
        await c.query(`select current_setting('transaction_read_only')='on' and not exists(
 select from pg_roles p where pg_has_role(p.oid,'SET') and
 (p.rolsuper or p.rolbypassrls or p.rolcreatedb or p.rolcreaterole or p.rolreplication
 or has_database_privilege(p.oid,current_database(),'CREATE')
 or exists(select from pg_namespace n where n.nspname !~ '^pg_' and has_schema_privilege(p.oid,n.oid,'CREATE'))
 or exists(select from pg_class t join pg_namespace n on n.oid=t.relnamespace
 where n.nspname !~ '^pg_' and t.relkind in ('r','p','v','f') and
 (has_table_privilege(p.oid,t.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') or has_any_column_privilege(p.oid,t.oid,'INSERT,UPDATE'))))) as safe`);
      check(r.safe, "This source must use a dedicated read-only role.", 403);
    }
    const out = await fn(c);
    committing = true;
    await c.query("commit");
    committed = true;
    return out;
  } catch (e) {
    try {
      await c.query("rollback");
    } catch {
      broken = true;
    }
    throw e;
  } finally {
    const clean = c.collectNative,
      undo = c.nativeRollback;
    delete c.collectNative;
    delete c.nativeRollback;
    c.release(broken);
    if (!committing && undo) await Promise.allSettled(undo.map((fn) => fn()));
    if (committed && clean)
      await collect(db).catch(() => console.error("Native cleanup pending"));
  }
}
let initialized;
export function initialize() {
  if (!initialized)
    initialized = transaction(null, true, async (c) => {
      await c.query(`
 select pg_advisory_xact_lock(480721134);
 create schema if not exists dl_private;
 revoke all on schema dl_private from public;
 create table if not exists dl_private.accounts(
   id uuid primary key,email text not null unique,password_hash text not null,
   owner boolean not null default false,created timestamptz not null default now());
 create unique index if not exists dl_one_legacy_owner on dl_private.accounts(owner) where owner;
 create table if not exists dl_private.legacy_claim(used boolean primary key check(used));
 create table if not exists dl_private.sessions(
   token_hash text primary key,account uuid not null references dl_private.accounts on delete cascade,
   expires timestamptz not null);
 create table if not exists dl_private.auth_limits(
   bucket text primary key,attempts integer not null,expires timestamptz not null);
 create index if not exists dl_limit_expiry on dl_private.auth_limits(expires);
 create table if not exists dl_private.email_codes(
   recipient text not null, purpose text not null check(purpose in ('signup','reset')),
   account uuid references dl_private.accounts on delete cascade,
   nonce uuid not null, proof text not null, attempts int not null default 0,
   expires timestamptz not null, primary key(recipient,purpose));
 create index if not exists dl_email_expiry on dl_private.email_codes(expires);
 create table if not exists dl_private.workspaces(id uuid primary key,name text not null,mode text not null check(mode in ('SANDBOX','CONNECTED')),source text,created timestamptz not null default now());
 alter table dl_private.workspaces add column if not exists dialect text not null default 'PostgreSQL' check(dialect in ('PostgreSQL','MySQL','SQLite'));
 alter table dl_private.workspaces add column if not exists account_id uuid references dl_private.accounts(id);
 alter table dl_private.workspaces add column if not exists native_state jsonb;
 create table if not exists dl_private.native_gc(rev text primary key,dialect text not null,ids text[] not null,created timestamptz default now());
 create index if not exists dl_workspace_account on dl_private.workspaces(account_id,created desc);
 create table if not exists dl_private.schema_shares(
   workspace uuid primary key references dl_private.workspaces on delete cascade,
   code_hash text unique not null, snapshot jsonb not null, expires timestamptz not null);
 create table if not exists dl_private.history(id uuid primary key, workspace uuid not null references dl_private.workspaces,kind text not null, body jsonb not null,created timestamptz not null default now());
 create index if not exists dl_order on dl_private.history(workspace,created desc);
 create table if not exists dl_private.events(event_at timestamptz default now(), workspace uuid, action text, item uuid);
 revoke all on all tables in schema dl_private from public;`);
    }).catch((e) => {
      initialized = null;
      throw e;
    });
  return initialized;
}
export const db = (sql, args) => pool(null).query(sql, args);
export const schemaOf = (w) =>
  w.mode === "SANDBOX" && !w.native_state && !w.native
    ? "dl_" + w.id.replaceAll("-", "")
    : null;

// Only schema names derived from locked, owned database rows reach the DDL.
export async function removeOwned(c, accountId, workspaceId, confirmation) {
  const { rows } = await c.query(
    "select id,mode,name,native_state from dl_private.workspaces where account_id=$1 and ($2::uuid is null or id=$2) order by id for update",
    [accountId, workspaceId],
  );
  if (workspaceId !== null) {
    check(rows.length === 1, "Workspace not found.", 404);
    check(
      rows[0].name === confirmation,
      "Enter the current workspace name exactly.",
      409,
    );
  }
  for (const w of rows) {
    await retire(c, w.native_state);
    const schema = schemaOf(w);
    if (schema)
      await c.query("drop schema if exists " + q(schema) + " cascade");
    await c.query("delete from dl_private.history where workspace=$1", [w.id]);
    await c.query("delete from dl_private.events where workspace=$1", [w.id]);
    await c.query(
      "delete from dl_private.workspaces where id=$1 and account_id=$2",
      [w.id, accountId],
    );
  }
}
export async function create(b, account) {
  const id = randomUUID();
  const source = b.mode === "CONNECTED" ? b.source : null;
  check(
    typeof b.name === "string" &&
      b.name.trim() &&
      b.name.length <= 100 &&
      ["SANDBOX", "CONNECTED"].includes(b.mode),
  );
  if (b.mode === "CONNECTED") {
    check(
      account.owner,
      "No external source configured for this account.",
      403,
    );
    check(
      source && readers().includes(source),
      "Choose a configured read-only source.",
    );
    await transaction(source, false, (c) => catalog(c, null));
  }
  return transaction(null, true, (c) =>
    createWorkspace(c, account, b.name.trim(), source, id, b.dialect),
  );
}
export async function createWorkspace(
  c,
  account,
  title,
  source = null,
  id = randomUUID(),
  dialect = "PostgreSQL",
  nativeCopy,
) {
  check(
    ["PostgreSQL", "MySQL", "SQLite"].includes(dialect) &&
      (!source || dialect === "PostgreSQL"),
    "Choose a supported workspace dialect. External connections require PostgreSQL.",
  );
  await c.query("select id from dl_private.accounts where id=$1 for update", [
    account.id,
  ]);
  const {
    rows: [quota],
  } = await c.query(
    "select count(*) as used from dl_private.workspaces where account_id=$1",
    [account.id],
  );
  check(
    quota.used < 50,
    "This account has reached the 50-workspace limit.",
    429,
  );
  const native = dialect !== "PostgreSQL" && nativeCopy !== false;
  if (!source && !native)
    await c.query("create schema " + q(schemaOf({ mode: "SANDBOX", id })));
  const {
    rows: [w],
  } = await c.query(
    "insert into dl_private.workspaces(id,name,mode,source,account_id,dialect) values($1,$2,$3,$4,$5,$6) returning id,name,mode,dialect,source as host,created",
    [id, title, source ? "CONNECTED" : "SANDBOX", source, account.id, dialect],
  );
  await c.query(
    "insert into dl_private.events(workspace,action) values($1,'CREATE')",
    [id],
  );
  if (native) await startNative(c, w, nativeCopy);
  return w;
}
export async function workspace(id, account) {
  const {
    rows: [w],
  } = await db(
    "select * from dl_private.workspaces where id=$1 and account_id=$2",
    [id, account.id],
  );
  check(w, "Workspace not found.", 404);
  return w;
}
export async function changeState(w, id, result) {
  await db(
    `with finished as (update dl_private.history set body=$3::jsonb where workspace=$1 and id=$2 and body->>'state'='RUNNING' returning id)
 insert into dl_private.events(workspace,action,item) select $1,$4,id from finished`,
    [w.id, id, JSON.stringify(result), result.state],
  );
}
export async function enqueue(w, r) {
  check(
    w.dialect !== "MySQL" ||
      !Object.values(r.overrides || {}).includes("SET DEFAULT"),
    "MySQL does not support SET DEFAULT.",
  );
  check(
    r.operation === "DELETE" &&
      Array.isArray(r.keys) &&
      r.keys.length &&
      r.keys.length <= 500,
  );
  return transaction(null, true, async (c) => {
    await c.query("select pg_advisory_xact_lock(480721135)");
    await c.query(
      `update dl_private.history set body='{"state":"INTERRUPTED"}' where body->>'state'='RUNNING' and created<now()-interval '100 seconds'`,
    );
    const {
      rows: [n],
    } = await c.query(
      "select count(*) as total,count(*) filter(where workspace=$1) as active from dl_private.history where body->>'state'='RUNNING'",
      [w.id],
    );
    check(
      n.total < 3 && n.active < 2,
      "Another preview is running. Try later.",
      429,
    );
    const id = randomUUID();
    await c.query(
      `insert into dl_private.history(id,workspace,kind,body) values($1,$2,'REPORT','{"state":"RUNNING"}')`,
      [id, w.id],
    );
    return id;
  });
}
export async function preview(w, id, r) {
  const deadline = Date.now() + 55000;
  let next = 0;
  async function guard() {
    if (Date.now() > deadline) throw Object.assign(Error(), { code: "57014" });
    if (Date.now() >= next) {
      const state = await db(
        "select 1 from dl_private.history where id=$1 and workspace=$2 and body->>'state'='RUNNING'",
        [id, w.id],
      );
      check(state.rowCount === 1, "Cancelled.", 409);
      next = Date.now() + 700;
    }
  }
  try {
    const analyzeSnapshot = async (c, cat) => {
      const snapshot = new Date().toISOString();
      if (cat.fingerprint !== r.fingerprint) return { state: "STALE" };
      validate(cat, r);
      const baseline = await analyze(c, cat, r, {}, guard);
      const alternative =
        !baseline.analysisTruncated && Object.keys(r.overrides || {}).length
          ? await analyze(c, cat, r, r.overrides, guard)
          : undefined;
      return {
        state: "DONE",
        model: "cloud-1",
        snapshot,
        fingerprint: cat.fingerprint,
        request: r,
        baseline,
        alternative,
      };
    };
    const result = w.native_state
      ? await transaction(null, true, (c) =>
          nativeAnalysis(c, w, analyzeSnapshot),
        )
      : await transaction(w.source, false, async (c) =>
          analyzeSnapshot(c, await catalog(c, schemaOf(w), w.dialect)),
        );
    await changeState(
      w,
      id,
      Buffer.byteLength(JSON.stringify(result)) < 3750000
        ? result
        : { state: "LIMIT" },
    );
  } catch (e) {
    console.error(
      "Preview failed",
      id,
      String(e.code || e.status || "internal").slice(0, 12),
    );
    await changeState(w, id, { state: "FAILED" });
  }
}
