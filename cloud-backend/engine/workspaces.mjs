// Workspace operations run inside Spring through the JDBC bridge.
import { startNative, nativeAnalysis, retire } from "./native.mjs";
import { randomUUID } from "node:crypto";
import { check, q, catalog } from "./schema.mjs";
import { analyze, validate } from "../../frontend/cloud/analyze.mjs";
import { db, readers, transaction } from "./bridge.mjs";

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
