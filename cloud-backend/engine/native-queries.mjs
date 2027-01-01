import { randomUUID } from "node:crypto";
import { check } from "../../frontend/cloud/validation.mjs";
import { ident, field, find, fields, tables } from "./native-schema.mjs";

const names = (t) => t.columns.map((c) => c.name);
const list = (t) => fields(names(t));
const where = (t, cmd) =>
  cmd.where ? " WHERE " + ident(field(t, cmd.where.key)) + "=?" : "";
function order(t) {
  return " ORDER BY " + fields(t.pk);
}
export async function browse(d, t, p) {
  const offset = Number(p.get("offset") || 0),
    limit = Number(p.get("limit") || 50),
    filter = p.get("filter") || "";
  check(
    Number.isSafeInteger(offset) &&
      offset >= 0 &&
      Number.isInteger(limit) &&
      limit >= 1 &&
      limit <= 100 &&
      filter.length <= 500,
  );
  const clause = filter
    ? " WHERE " +
      names(t)
        .map((n) => ident(n) + " LIKE ?")
        .join(" OR ")
    : "";
  return d.run(
    "SELECT " +
      list(t) +
      " FROM " +
      d.name(t) +
      clause +
      order(t) +
      " LIMIT " +
      limit +
      " OFFSET " +
      offset,
    filter ? names(t).map(() => "%" + filter + "%") : [],
  );
}
export function matcher(d) {
  return {
    async matchRows(t, keys, tuples) {
      const matches = [];
      for (let i = 0; i < tuples.length; i += 40) {
        const batch = tuples.slice(i, i + 40);
        const clause = keys.map((k) => ident(field(t, k)) + "=?").join(" AND ");
        const sql = batch
          .map(
            (_, j) =>
              "SELECT " +
              (i + j) +
              " AS dl_token," +
              list(t) +
              " FROM " +
              d.name(t) +
              " WHERE " +
              clause,
          )
          .join(" UNION ALL ");
        for (const { dl_token, ...row } of await d.run(sql, batch.flat()))
          matches.push([Number(dl_token), row]);
      }
      return matches;
    },
  };
}
export async function execute(d, cat, commands) {
  let total = 0,
    changed = false,
    last;
  const results = [];
  for (const cmd of commands) {
    if (cmd.kind === "create") {
      results.push({ message: "Created " + cmd.name });
      last = cmd.name;
      changed = true;
      continue;
    }
    const t = find(tables(cat), cmd.name);
    last = t.name;
    const cols = cmd.cols ? cmd.cols.map((n) => field(t, n)) : names(t);
    check(
      cols.length && new Set(cols).size === cols.length,
      "Choose distinct columns.",
    );
    if (cmd.kind === "select") {
      const sort = cmd.order
        ? " ORDER BY " +
          ident(field(t, cmd.order)) +
          (cmd.desc ? " DESC" : " ASC")
        : order(t);
      const rows = await d.run(
        "SELECT " +
          fields(cols) +
          " FROM " +
          d.name(t) +
          where(t, cmd) +
          sort +
          " LIMIT " +
          cmd.limit,
        cmd.where ? [cmd.where.value] : [],
      );
      results.push({
        message: rows.length + " rows from " + last,
        cols,
        rows: rows.map((row) => cols.map((n) => row[n])),
      });
    } else {
      check(
        cmd.kind === "insert" &&
          Array.isArray(cmd.rows) &&
          cmd.rows.length &&
          (total += cmd.rows.length) <= 500,
        "Insert 1–500 records.",
      );
      const groups = [];
      for (const row of cmd.rows) {
        check(
          Array.isArray(row) && row.length === cols.length,
          "Check the number of values.",
        );
        const keys = [],
          values = [randomUUID()];
        row.forEach((v, i) => {
          if (v === undefined || (cmd.grid && v === "")) return;
          check(v === null || typeof v === "string", "Invalid cell.");
          keys.push(ident(cols[i]));
          values.push(v);
        });
        const sql =
          "INSERT INTO " +
          d.name(t) +
          " (dl_token" +
          (keys.length ? "," + keys.join(",") : "") +
          ") VALUES ";
        if (groups.at(-1)?.[0] !== sql) groups.push([sql, []]);
        groups.at(-1)[1].push(values);
      }
      for (const [sql, rows] of groups) {
        for (let i = 0; i < rows.length; i += 100) {
          const chunk = rows.slice(i, i + 100);
          await d.run(
            sql +
              chunk
                .map((row) => "(" + row.map(() => "?").join(",") + ")")
                .join(","),
            chunk.flat(),
          );
        }
      }
      changed = true;
      results.push({
        message: "Inserted " + cmd.rows.length + " into " + last,
      });
    }
  }
  return { table: last, changed, results };
}
function diff(before, after) {
  const changes = [];
  for (const [token, row] of before) {
    const next = after.get(token) ?? null;
    if (JSON.stringify(row) !== JSON.stringify(next))
      changes.push({ before: row, after: next });
  }
  return changes;
}
export async function impact(d, cat, cmd) {
  const t = find(tables(cat), cmd.name);
  const operation = cmd.kind,
    root = t.id;
  const args = cmd.where ? [cmd.where.value] : [];
  const clause = where(t, cmd);
  const [{ n }] = await d.run(
    "SELECT count(*) AS n FROM " + d.name(t) + clause,
    args,
  );
  const report = {
    operation,
    target: t.name,
    root,
    matched: Number(n),
    blocked: null,
    links: [],
    tables: [],
  };
  async function snapshot() {
    const data = new Map();
    let count = 0,
      bytes = 0;
    for (const item of tables(cat)) {
      const rows = await d.run(
        "SELECT dl_token," +
          list(item) +
          " FROM " +
          d.name(item) +
          " LIMIT 5001",
      );
      count += rows.length;
      bytes += Buffer.byteLength(JSON.stringify(rows));
      check(
        count <= 5000 && bytes <= 16000000,
        "Preview supports 5,000 records and 16 MB.",
      );
      data.set(
        item.id,
        new Map(rows.map(({ dl_token, ...row }) => [dl_token, row])),
      );
    }
    return data;
  }
  const before = await snapshot();
  let sql;
  if (operation === "TRUNCATE") {
    check(d.mysql);
    sql = "TRUNCATE TABLE " + d.name(t);
  } else if (operation === "DELETE") sql = "DELETE FROM " + d.name(t) + clause;
  else {
    const assignments = cmd.set.map(([k, v]) => [ident(field(t, k)), v]);
    check(
      new Set(assignments.map(([k]) => k)).size === assignments.length,
      "Duplicate assignment.",
    );
    sql =
      "UPDATE " +
      d.name(t) +
      " SET " +
      assignments.map(([k]) => k + "=?").join(",") +
      clause;
    args.unshift(...assignments.map(([, v]) => v));
  }
  // Only disposable copies reach this function, including for MySQL DDL.
  try {
    await d.run(sql, args);
  } catch (e) {
    const blocked = constraint(e);
    if (!blocked) throw e;
    report.blocked = blocked;
  }
  const after = await snapshot(),
    changes = new Map();
  for (const item of tables(cat))
    changes.set(item.id, diff(before.get(item.id), after.get(item.id)));
  const included = new Set([root]);
  for (const f of cat.relationships) {
    const tuple = (row, cols) => JSON.stringify(cols.map((k) => row[k]));
    const keys = new Map();
    for (const row of changes.get(f.parent)) {
      const key = tuple(row.before, f.to);
      if (!row.after || key !== tuple(row.after, f.to))
        keys.set(key, row.after ? f.onUpdate : f.action);
    }
    const actions = new Set();
    for (const row of changes.get(f.child)) {
      const key = tuple(row.before, f.from);
      if (keys.has(key) && (!row.after || key !== tuple(row.after, f.from)))
        actions.add(keys.get(key));
    }
    if (
      report.blocked &&
      operation === "TRUNCATE" &&
      f.parent === root &&
      f.child !== root
    )
      actions.add("BLOCKED");
    for (const action of actions) {
      report.links.push({
        source: f.parent,
        target: f.child,
        action,
        constraint: f.name,
      });
      included.add(f.parent);
      included.add(f.child);
    }
  }
  for (const item of tables(cat)) {
    const rows = changes.get(item.id);
    if (included.has(item.id) || rows.length) {
      const updated = rows.filter((x) => x.after).length;
      report.tables.push({
        id: item.id,
        name: item.name,
        count: rows.length,
        updated,
        removed: rows.length - updated,
        samples: rows.slice(0, 50),
      });
    }
  }
  return { results: [], changed: false, table: t.name, impact: report };
}
export function constraint(e) {
  if ([1451, 1452, 1701].includes(e.errno) || e.errcode === 787)
    return "A foreign key prevents this change.";
  if ([1062].includes(e.errno) || [1555, 2067].includes(e.errcode))
    return "Duplicate primary or unique key.";
  if ([1048, 1364].includes(e.errno) || e.errcode === 1299)
    return "A required column needs a value.";
  if ([1264, 1292, 1366, 1406].includes(e.errno) || e.errcode === 20)
    return "Value outside the supported type or length.";
}
