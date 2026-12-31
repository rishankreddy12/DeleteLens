import { collect } from "./native.mjs";
import pg from "pg";
import { check } from "./schema.mjs";
export * from "./workspaces.mjs";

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
  // Spring production already has its schema. Never run bootstrap DDL or
  // take migration locks while serving a request during a Render cold start.
  if (
    process.env.DL_API_BACKEND === "spring" &&
    process.env.VERCEL_ENV === "production"
  )
    return Promise.resolve();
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
