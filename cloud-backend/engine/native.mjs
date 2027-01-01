import { randomUUID } from "node:crypto";
import { parse } from "./worksheet.mjs";
import { check, table } from "../../frontend/cloud/validation.mjs";
import { withEngine, eraseVersion, engines } from "./bridge.mjs";
import { define, find, tables, build, link, change } from "./native-schema.mjs";
import {
  constraint,
  browse,
  execute,
  impact,
  matcher,
} from "./native-queries.mjs";

const version = () => randomUUID().replaceAll("-", "");
export async function retire(c, state) {
  if (!state?.rev) return;
  await c.query(
    "insert into dl_private.native_gc(rev,dialect,ids) values($1,$2,$3) on conflict do nothing",
    [state.rev, state.cat.dialect, Object.keys(state.cat.tables)],
  );
  c.collectNative = true;
}
export async function collect(query) {
  // A retired generation has no active readers. Failures stay queued for retry.
  const { rows } = await query(
    "select * from dl_private.native_gc order by created limit 50",
  );
  for (const row of rows) {
    try {
      await eraseVersion(row.dialect, row.rev, row.ids);
      await query("delete from dl_private.native_gc where rev=$1", [row.rev]);
    } catch {
      console.error("Native cleanup deferred", row.rev);
    }
  }
}
export async function stateFor(c, w) {
  const {
    rows: [r],
  } = await c.query(
    "select native_state from dl_private.workspaces where id=$1 and account_id=$2 for update",
    [w.id, w.account_id],
  );
  check(r?.native_state, "Workspace unavailable.", 404);
  return r.native_state;
}
export async function nativeAnalysis(c, w, fn) {
  const { cat, rev } = await stateFor(c, w);
  return withEngine(cat.dialect, rev, rev, (d) => fn(matcher(d), cat));
}
async function stage(c, w, prior, cat, save, run, renamed) {
  const rev = version();
  const dialect = cat.dialect;
  const discard = () => eraseVersion(dialect, rev, Object.keys(cat.tables));
  let retained = false,
    uploaded = false;
  try {
    const result = await withEngine(dialect, prior?.rev, rev, async (d) => {
      await build(d, cat, prior?.cat, renamed);
      const out = await run(d);
      if (save) {
        await d.save();
        uploaded = true;
      }
      return out;
    });
    if (save) {
      await c.query(
        "update dl_private.workspaces set native_state=$2 where id=$1",
        [w.id, { rev, cat }],
      );
      await retire(c, prior);
      (c.nativeRollback ??= []).push(discard);
      retained = true;
    }
    return result;
  } finally {
    if (!retained && (dialect === "MySQL" || uploaded)) await discard();
  }
}
export async function startNative(c, w, copy) {
  check(
    engines()[w.dialect],
    w.dialect + " storage is not configured. No fallback was used.",
    503,
  );
  const cat = copy ?? {
    tables: {},
    relationships: [],
    lastId: 0,
    native: true,
    dialect: w.dialect,
  };
  check(cat.native && cat.dialect === w.dialect);
  cat.fingerprint = randomUUID();
  await stage(c, w, null, cat, true, async () => {});
  w.native = true;
}
export async function nativeRequest(c, w, action, b, params, write) {
  const prior = await stateFor(c, w);
  const cat = structuredClone(prior.cat);
  const current = (fn) => withEngine(w.dialect, prior.rev, prior.rev, fn);
  if (!write) {
    if (action === "schema" || action === "schema/refresh") return cat;
    const t = table(cat, action.split("/")[1]);
    return current((d) => browse(d, t, params));
  }
  if (action === "worksheet" && typeof b.sql === "string") {
    const probe =
      w.dialect === "SQLite" ? "SELECT sqlite_version()" : "SELECT VERSION()";
    if (
      b.sql.trim().replace(/;$/, "").trim().toLowerCase() ===
      probe.toLowerCase()
    )
      return current(async (d) => {
        const [row] = await d.run(probe + " AS engine_version");
        return {
          changed: false,
          table: "",
          results: [
            {
              message: "Native " + w.dialect,
              cols: ["engine_version"],
              rows: [[row.engine_version]],
            },
          ],
        };
      });
  }
  const commands = [];
  let review,
    renamed,
    simulate = false,
    save = true,
    ddl = true;
  try {
    if (action === "schema/change") {
      ({ review, renamed } = await current((d) => change(cat, b, d)));
      save = review.applied;
    } else if (action === "relationships") link(cat, b);
    else if (action === "tables")
      define(cat, { name: b.name, columns: b.columns });
    else {
      const batch =
        action !== "worksheet"
          ? [
              {
                kind: "insert",
                name: table(cat, action.split("/")[1]).name,
                cols: Object.keys(b),
                rows: [Object.values(b)],
              },
            ]
          : b.sql !== undefined
            ? parse(b.sql, w.dialect)
            : [
                {
                  kind: "insert",
                  grid: true,
                  name: b.name,
                  cols: b.columns,
                  rows: b.rows,
                },
              ];
      simulate = batch.some((cmd) =>
        ["UPDATE", "DELETE", "TRUNCATE"].includes(cmd.kind),
      );
      check(
        !simulate || batch.length === 1,
        "Preview one statement at a time.",
      );
      ddl = batch.some((cmd) => cmd.kind === "create");
      save = ddl || batch.some((cmd) => cmd.kind === "insert");
      for (const cmd of batch) {
        if (cmd.kind === "create") define(cat, cmd);
        else find(tables(cat), cmd.name);
        commands.push(cmd);
      }
      if (!save && !simulate) return current((d) => execute(d, cat, commands));
    }
    if (ddl) cat.fingerprint = randomUUID();
    const response = await stage(
      c,
      w,
      prior,
      cat,
      save,
      async (d) => {
        if (simulate) return impact(d, cat, commands[0]);
        if (commands.length) return execute(d, cat, commands);
        return review ?? {};
      },
      renamed,
    );
    if (save)
      await c.query(
        "insert into dl_private.events(workspace,action) values($1,$2)",
        [w.id, action],
      );
    return response;
  } catch (e) {
    if (e.status) throw e;
    const reason = constraint(e);
    if (reason) check(false, reason);
    if (e.code === "ERR_SQLITE_ERROR" || e.errno)
      check(
        false,
        "The native engine rejected the operation. Check column types, defaults, keys and dependent rows.",
      );
    throw e;
  }
}
