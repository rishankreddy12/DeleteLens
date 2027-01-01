import { createHash, randomBytes } from "node:crypto";
import { actions, catalog, check, q, table } from "./schema.mjs";
import { transaction, db, schemaOf, createWorkspace } from "./bridge.mjs";

const digest = (code) => createHash("sha256").update(code).digest("hex");
const typePattern =
  /^(?:smallint|integer|bigint|text|uuid|boolean|date|real|double precision|numeric(?:\(\d+,-?\d+\))?|character(?: varying)?(?:\(\d+\))?|timestamp(?:\(\d+\))? (?:with|without) time zone)$/;
function typeName(value) {
  check(
    typePattern.test(value),
    "This structure uses unsupported column types.",
  );
  return value;
}

// Decode literal defaults only. Never transfer executable SQL from the source.
function defaultValue(expr) {
  if (expr == null) return null;
  const match =
    /^('(?:[^']|'')*'|true|false|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?:::[a-z0-9 (),]+)?$/s.exec(
      expr,
    );
  check(
    match,
    "This structure contains a computed default that cannot be shared safely.",
  );
  return match[1].startsWith("'")
    ? match[1].slice(1, -1).replaceAll("''", "'")
    : match[1];
}
async function snapshot(c, w) {
  const cat = await catalog(c, schemaOf(w));
  const ids = Object.keys(cat.tables);
  check(ids.length > 0, "Create a table before sharing this workspace.");
  const meta = await c.query(
    `select attrelid,attname,format_type(atttypid,atttypmod) as kind,attidentity
     from pg_attribute where attrelid=any($1::oid[]) and attnum>0 and not attisdropped`,
    [ids],
  );
  const columns = new Map(
    meta.rows.map((a) => [a.attrelid + ":" + a.attname, a]),
  );
  const unique = await c.query(
    `select i.indrelid,
    array(select a.attname::text from unnest(i.indkey) with ordinality k(num,pos)
      join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.num
      where pos<=i.indnkeyatts order by pos) as fields
    from pg_index i where i.indrelid=any($1::oid[]) and i.indisunique and not i.indisprimary
    and i.indisvalid and i.indpred is null and i.indexprs is null`,
    [ids],
  );
  const names = new Set();
  const tables = ids.map((id) => {
    const t = table(cat, id);
    check(
      !names.has(t.name),
      "Multiple schemas have the same table name. Share a single schema.",
    );
    names.add(t.name);
    return {
      name: t.name,
      pk: t.pk,
      unique: unique.rows
        .filter((u) => String(u.indrelid) === id)
        .map((u) => u.fields),
      columns: t.columns.map((col) => {
        const a = columns.get(id + ":" + col.name);
        const identity =
          a.attidentity || (/^nextval\(/.test(col.initial || "") ? "d" : "");
        return {
          name: col.name,
          kind: typeName(a.kind),
          required: col.required,
          identity,
          initial: identity || w.source ? null : defaultValue(col.initial),
        };
      }),
    };
  });
  const relationships = cat.relationships.map((f) => {
    check(
      !f.complex,
      "An unsupported foreign key prevents sharing this structure.",
    );
    return {
      child: table(cat, f.child).name,
      parent: table(cat, f.parent).name,
      name: f.name,
      from: f.from,
      to: f.to,
      onUpdate: f.onUpdate,
      action: f.action,
      setCols: f.setCols,
      deferred: f.deferred,
    };
  });
  return { name: w.name, dialect: w.dialect, tables, relationships };
}
export async function share(w, method, body) {
  if (method === "GET") {
    const {
      rows: [share],
    } = await db(
      "select expires from dl_private.schema_shares where workspace=$1 and expires>now()",
      [w.id],
    );
    return { expires: share?.expires ?? null };
  }
  if (body.action === "revoke") {
    await db("delete from dl_private.schema_shares where workspace=$1", [w.id]);
    return { expires: null };
  }
  check(body.action === "generate");
  const copy = w.native_state
    ? {
        native: true,
        dialect: w.dialect,
        name: w.name,
        cat: w.native_state.cat,
      }
    : await transaction(w.source, false, (c) => snapshot(c, w));
  await db("delete from dl_private.schema_shares where expires<=now()");
  const code = randomBytes(18).toString("base64url");
  const {
    rows: [saved],
  } = await db(
    `insert into dl_private.schema_shares(workspace,code_hash,snapshot,expires)
    values($1,$2,$3,now()+interval '24 hours') on conflict(workspace) do update
    set code_hash=excluded.code_hash,snapshot=excluded.snapshot,expires=excluded.expires returning expires`,
    [w.id, digest(code), copy],
  );
  return { code, expires: saved.expires };
}

const fields = (names) => "(" + names.map(q).join(",") + ")";
export async function importStructure(account, body) {
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const title = typeof body.name === "string" ? body.name.trim() : "";
  const missing = "Invalid, expired or revoked share code.";
  check(/^[a-zA-Z0-9_-]{24}$/.test(code), missing);
  check(title.length <= 100, "Use a workspace name up to 100 characters.");
  return transaction(null, true, async (c) => {
    const {
      rows: [share],
    } = await c.query(
      "select snapshot from dl_private.schema_shares where code_hash=$1 and expires>now() for share",
      [digest(code)],
    );
    check(share, missing, 404);
    const { name, tables, relationships } = share.snapshot;
    const w = await createWorkspace(
      c,
      account,
      title || name.slice(0, 93) + " (copy)",
      null,
      undefined,
      share.snapshot.dialect,
      share.snapshot.native ? share.snapshot.cat : false,
    );
    if (share.snapshot.native) return w;
    const ref = (n) => q(schemaOf(w)) + "." + q(n);
    const defaults = tables.flatMap((t) => t.columns.map((col) => col.initial));
    const literals = await c.query(
      "select quote_literal(v) as sql from unnest($1::text[]) with ordinality x(v,pos) order by pos",
      [defaults],
    );
    let index = 0;
    const ddl = [];
    for (const t of tables) {
      const defs = t.columns.map((col) => {
        const literal = literals.rows[index++].sql;
        return (
          q(col.name) +
          " " +
          typeName(col.kind) +
          (col.identity
            ? (col.identity === "a"
                ? " generated always"
                : " generated by default") + " as identity"
            : literal !== null
              ? " default " + literal
              : "") +
          (col.required ? " not null" : "")
        );
      });
      if (t.pk.length) defs.push("primary key " + fields(t.pk));
      for (const key of t.unique) defs.push("unique " + fields(key));
      ddl.push("create table " + ref(t.name) + " (" + defs.join(",") + ")");
    }
    // Create all tables first so self-references and cycles work.
    for (const f of relationships) {
      check(actions.includes(f.action) && actions.includes(f.onUpdate));
      ddl.push(
        "alter table " +
          ref(f.child) +
          " add constraint " +
          q(f.name) +
          " foreign key " +
          fields(f.from) +
          " references " +
          ref(f.parent) +
          fields(f.to) +
          " on delete " +
          f.action +
          (f.setCols?.length ? " " + fields(f.setCols) : "") +
          " on update " +
          f.onUpdate +
          (f.deferred ? " deferrable initially deferred" : ""),
      );
    }
    await c.query(ddl.join(";"));
    return w;
  });
}
