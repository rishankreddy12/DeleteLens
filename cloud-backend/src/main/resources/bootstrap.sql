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
 revoke all on all tables in schema dl_private from public;
