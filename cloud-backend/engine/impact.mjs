import { check, q, relation, table } from "./schema.mjs";
import { randomUUID } from "node:crypto";

// Simulate only on transaction-local copies. Stable row numbers survive PK updates.
export async function simulate(c, cat, target, cmd) {
  const ids = new Set([target.id]);
  const all = cat.relationships;
  for (const id of ids)
    for (const f of all) {
      if (f.parent === id || f.child === id) {
        ids.add(f.parent);
        ids.add(f.child);
      }
    }
  check(ids.size <= 50, "Preview supports up to 50 linked tables.");
  const tables = [...ids].map((id) => table(cat, id));
  const refs = all.filter((f) => ids.has(f.parent));
  check(
    tables.every((t) => !t.custom && t.pk.length) &&
      refs.every((f) => !f.complex && !f.setCols?.length),
    "Preview requires ordinary tables, keys and standard foreign keys.",
  );
  const marker = "dl_" + randomUUID().replaceAll("-", "");
  const tmp = (id) => "pg_temp." + q(marker + "_" + id);
  const data = new Map(),
    changes = [],
    links = [],
    affected = new Set();
  const fields = (names) => names.map(q).join(",");
  const operation = cmd.kind;
  const base = {
    operation,
    target: target.name,
    changes,
    links,
    matched: 0,
    blocked: null,
  };
  const addLink = (f, action) =>
    links.push({
      source: f.parent,
      target: f.child,
      action,
      constraint: f.name,
    });
  const finish = () => {
    const summary = tables
      .filter(
        (t) =>
          affected.has(t.id) ||
          t === target ||
          links.some((l) => l.source === t.id || l.target === t.id),
      )
      .map((t) => {
        const rows = changes.filter((r) => r.id === t.id);
        return {
          id: t.id,
          name: t.name,
          count: rows.length,
          updated: rows.filter((r) => r.after).length,
          removed: rows.filter((r) => !r.after).length,
          samples: rows.slice(0, 50),
        };
      });
    const result = {
      ...base,
      changes: undefined,
      root: target.id,
      tables: summary,
    };
    check(
      Buffer.byteLength(JSON.stringify(result)) < 3000000,
      "Result too large. Narrow the preview.",
    );
    return result;
  };
  await c.query("savepoint dl_simulation");
  try {
    let remaining = 5000,
      bytes = 0;
    const read = async (t) => {
      const cols = t.columns.map(
        (col) => q(col.name) + "::text as " + q(col.name),
      );
      const { rows } = await c.query(
        "select " + q(marker) + "," + cols.join(",") + " from " + tmp(t.id),
      );
      bytes += Buffer.byteLength(JSON.stringify(rows));
      check(bytes <= 16000000, "Preview data exceeds 16 MB.");
      return new Map(
        rows.map((row) => {
          const key = row[marker];
          delete row[marker];
          return [key, row];
        }),
      );
    };
    for (const t of tables) {
      await c.query(
        "create temporary table " +
          tmp(t.id) +
          " (like " +
          relation(t) +
          " including defaults including indexes," +
          q(marker) +
          " integer) on commit drop",
      );
      const { rowCount } = await c.query(
        "insert into " +
          tmp(t.id) +
          " select *,row_number() over () from only " +
          relation(t) +
          " limit " +
          (remaining + 1),
      );
      remaining -= rowCount;
      check(
        remaining >= 0,
        "Preview supports 5,000 rows across linked tables.",
      );
      data.set(t.id, await read(t));
    }
    for (const f of refs) {
      await c.query(
        "alter table " +
          tmp(f.child) +
          " add constraint " +
          q("fk_" + f.id) +
          " foreign key (" +
          fields(f.from) +
          ") references " +
          tmp(f.parent) +
          " (" +
          fields(f.to) +
          ") on delete " +
          f.action +
          " on update " +
          f.onUpdate +
          (f.deferred ? " deferrable initially deferred" : ""),
      );
    }
    const params = [];
    const bind = (v) => "$" + params.push(v);
    let text;
    if (operation === "TRUNCATE") {
      base.matched = data.get(target.id).size;
      const reached = new Set([target.id]);
      for (const id of reached)
        for (const f of refs.filter((f) => f.parent === id)) {
          if (!cmd.cascade && f.child !== target.id) {
            base.blocked =
              cat.tables[f.child].name +
              " references " +
              target.name +
              (cat.dialect === "MySQL"
                ? ". MySQL blocks TRUNCATE on a referenced table."
                : ". TRUNCATE requires CASCADE.");
            addLink(f, "BLOCKED");
            continue;
          }
          if (cmd.cascade) {
            reached.add(f.child);
            addLink(f, "CASCADE");
          }
        }
      if (base.blocked) return finish();
      for (const id of reached) affected.add(id);
      text =
        "truncate table " +
        tmp(target.id) +
        (cmd.cascade ? " cascade" : " restrict");
    } else {
      text =
        operation === "DELETE"
          ? "delete from " + tmp(target.id)
          : "update " +
            tmp(target.id) +
            " set " +
            cmd.set.map(([key, value]) => q(key) + "=" + bind(value)).join(",");
      const where = cmd.where
        ? " where " + q(cmd.where.key) + "=" + bind(cmd.where.value)
        : "";
      text += where;
      base.matched = cmd.where
        ? Number(
            (
              await c.query(
                "select count(*) from " +
                  tmp(target.id) +
                  " where " +
                  q(cmd.where.key) +
                  "=$1",
                [cmd.where.value],
              )
            ).rows[0].count,
          )
        : data.get(target.id).size;
    }
    await c.query(text, params);
    await c.query("set constraints all immediate");
    for (const t of tables) {
      const after = await read(t);
      for (const [key, before] of data.get(t.id)) {
        const next = after.get(key) ?? null;
        if (JSON.stringify(next) === JSON.stringify(before)) continue;
        affected.add(t.id);
        changes.push({ id: t.id, before, after: next });
      }
    }
    if (operation !== "TRUNCATE") {
      const tuple = (r, cols) => JSON.stringify(cols.map((k) => r[k]));
      for (const f of refs) {
        const seen = new Map();
        for (const r of changes.filter((r) => r.id === f.parent)) {
          const key = tuple(r.before, f.to);
          if (!r.after || key !== tuple(r.after, f.to))
            seen.set(key, r.after ? f.onUpdate : f.action);
        }
        const actions = new Set();
        for (const r of changes.filter((r) => r.id === f.child)) {
          const key = tuple(r.before, f.from);
          if (seen.has(key) && (!r.after || key !== tuple(r.after, f.from)))
            actions.add(seen.get(key));
        }
        for (const action of actions) addLink(f, action);
      }
    }
    return finish();
  } catch (e) {
    const reason = {
      23001: "Change restricted by a foreign key",
      23503: "Foreign key violation",
      23502: "A required column would become NULL",
      23505: "Duplicate key",
      23514: "Check constraint violation",
    }[e.code];
    if (!reason) throw e;
    const f = refs.find((f) => "fk_" + f.id === e.constraint);
    base.blocked =
      reason + (f ? " · " + f.name : e.column ? " · " + e.column : "");
    if (f) addLink(f, "BLOCKED");
    return finish();
  } finally {
    await c.query("rollback to savepoint dl_simulation");
  }
}
