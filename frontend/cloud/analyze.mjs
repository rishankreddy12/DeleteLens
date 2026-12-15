import { actions, check, q, table, column, relation } from "./validation.mjs";
const encoder = new TextEncoder();
export function validate(cat, r) {
  check(
    r?.operation === "DELETE" &&
      Array.isArray(r.keys) &&
      r.keys.length &&
      r.keys.length <= 500,
    "Select between one and 500 records.",
  );
  check(
    cat.dialect !== "MySQL" ||
      !Object.values(r.overrides || {}).includes("SET DEFAULT"),
    "MySQL does not support SET DEFAULT.",
  );
  const root = table(cat, r.tableId);
  check(
    root.pk.length &&
      r.keys.every(
        (k) =>
          k &&
          Object.keys(k).length === root.pk.length &&
          root.pk.every((n) => typeof k[n] === "string"),
      ),
    "Select records by their complete primary keys.",
  );
  check(
    Object.entries(r.overrides || {}).every(
      ([id, a]) =>
        cat.relationships.some((f) => f.id === id) && actions.includes(a),
    ),
    "Unknown relationship or action.",
  );
  return root;
}
export async function analyze(c, cat, r, overrides, guard) {
  const root = validate(cat, r),
    effects = new Map(),
    edges = [],
    checks = [],
    warnings = new Set(),
    blockers = new Set(),
    deletes = new Set(),
    roots = new Set(),
    changed = new Map(),
    reasons = new Set();
  const partial = Symbol(),
    needed = new Map(),
    incoming = new Map();
  let incomplete = false,
    uncertain = false,
    queries = 0,
    bytes = 0;
  for (const t of Object.values(cat.tables)) {
    needed.set(t.id, new Set(t.pk));
    incoming.set(t.id, []);
  }
  for (const fk of cat.relationships) {
    incoming.get(fk.parent)?.push(fk);
    for (const n of fk.to) needed.get(fk.parent)?.add(n);
    for (const n of fk.from) needed.get(fk.child)?.add(n);
  }
  function gap(s) {
    incomplete = true;
    warnings.add(s);
  }
  function warn(s) {
    uncertain = true;
    warnings.add(s);
  }
  function inspect(t) {
    if (!t?.readable || !t.pk.length) {
      gap(
        "Missing key, permissions, unsupported type or row visibility on " +
          (t?.name || "a related table"),
      );
      return false;
    }
    if (t.custom) warn("Triggers or rewrite rules on " + t.name);
    return true;
  }
  function identify(t, values) {
    const key = Object.fromEntries(t.pk.map((n) => [n, values[n]]));
    const id = t.id + ":" + JSON.stringify(Object.values(key));
    return { t, values, id, key };
  }
  async function match(t, fields, tuples) {
    await guard();
    if (c.matchRows)
      return (await c.matchRows(t, fields, tuples)).map(([index, values]) => [
        index,
        identify(t, values),
      ]);
    const args = [],
      names = Array.from(needed.get(t.id));
    const groups = tuples.map(
      (tuple, i) =>
        "(" +
        i +
        "," +
        tuple
          .map((v, j) => {
            args.push(v);
            return (
              "$" + args.length + "::pg_catalog." + q(column(t, fields[j]).type)
            );
          })
          .join(",") +
        ")",
    );
    const text =
      "select b.i," +
      names.map((n) => "r." + q(n) + "::text").join(",") +
      " from only " +
      relation(t) +
      " r join (values " +
      groups.join(",") +
      ") b(i," +
      fields.map((_, j) => "v" + j).join(",") +
      ") on " +
      fields.map((n, j) => "r." + q(n) + "=b.v" + j).join(" and ") +
      " limit 5001";
    queries++;
    const res = await c.query({ text, values: args, rowMode: "array" });
    return res.rows.map(([i, ...values]) => [
      i,
      identify(t, Object.fromEntries(names.map((n, j) => [n, values[j]]))),
    ]);
  }
  function add(row) {
    if (!effects.has(row.id)) {
      bytes += encoder.encode(row.id).length * 4 + 160;
      if (effects.size >= 5000 || bytes > 1450000) throw partial;
      effects.set(row.id, {
        id: row.id,
        key: row.key,
        table: row.t.name,
        changes: {},
        action: "CHECK",
      });
    }
  }
  function schedule(level, row) {
    if (deletes.has(row.id)) return;
    deletes.add(row.id);
    if (!level.has(row.t.id)) level.set(row.t.id, []);
    level.get(row.t.id).push(row);
  }
  function block(fk, row, why) {
    reasons.add(fk.id);
    blockers.add(
      fk.name +
        " · " +
        row.t.name +
        " " +
        JSON.stringify(row.key) +
        " · " +
        why,
    );
  }
  try {
    let level = new Map();
    if (inspect(root))
      for (const [, row] of await match(
        root,
        root.pk,
        r.keys.map((k) => root.pk.map((n) => k[n])),
      )) {
        add(row);
        roots.add(row.id);
        schedule(level, row);
      }
    for (let depth = 0; level.size; depth++) {
      if (depth >= 100) throw partial;
      const next = new Map();
      for (const [parent, rows] of level)
        for (const fk of incoming.get(parent)) {
          const t = cat.tables[fk.child],
            rule = overrides[fk.id] || fk.action;
          if (!inspect(t)) continue;
          if (fk.complex) warn("Unsupported constraint behavior · " + fk.name);
          if (!fk.indexed) warnings.add("No supporting index · " + fk.name);
          if (
            fk.from.some(
              (n, i) =>
                column(t, n).type !== column(cat.tables[parent], fk.to[i]).type,
            )
          )
            warn("Mixed key types · " + fk.name);
          for (let start = 0; start < rows.length; start += 500) {
            const batch = rows.slice(start, start + 500);
            for (const [index, row] of await match(
              t,
              fk.from,
              batch.map((p) => fk.to.map((n) => p.values[n])),
            )) {
              const edge = {
                source: batch[index].id,
                target: row.id,
                action: rule,
                constraint: fk.name,
              };
              bytes += encoder.encode(JSON.stringify(edge)).length;
              if (bytes > 1450000 || edges.length >= 15000) throw partial;
              add(row);
              edges.push(edge);
              if (rule === "CASCADE") schedule(next, row);
              else {
                checks.push({ row, fk, rule });
                if (rule.startsWith("SET")) {
                  if (!changed.has(row.id)) changed.set(row.id, new Set());
                  for (const n of fk.from) changed.get(row.id).add(n);
                }
              }
            }
          }
        }
      level = next;
    }
    const defaults = new Map();
    for (const { row, fk, rule } of checks) {
      const { id, t, values } = row;
      if (deletes.has(id)) {
        if (rule !== "NO ACTION") warn("Interacting actions · " + fk.name);
        continue;
      }
      if (rule === "RESTRICT" || rule === "NO ACTION") {
        if (
          fk.deferred ||
          fk.complex ||
          fk.from.some((n) => changed.get(id)?.has(n))
        )
          warn("Constraint timing · " + fk.name);
        else block(fk, row, rule);
        continue;
      }
      if (t.checks) warn("Additional update constraints · " + t.name);
      const e = effects.get(id);
      for (const n of fk.setCols.length && rule === fk.action
        ? fk.setCols
        : fk.from) {
        const col = column(t, n);
        if (
          t.pk.includes(n) ||
          cat.relationships.some(
            (x) =>
              (x.parent === t.id && x.to.includes(n)) ||
              (x.id !== fk.id && x.child === t.id && x.from.includes(n)),
          )
        )
          warn("Update affects another key · " + fk.name);
        let v = null;
        if (rule === "SET DEFAULT" && col.initial !== null) {
          const expr = col.initial;
          if (/^-?[0-9]+(\.[0-9]+)?$/.test(expr)) v = expr;
          else if (expr === "true" || expr === "false") v = expr;
          else if (/^'[^']*'(::(text|character varying|uuid))?$/.test(expr))
            v = expr.slice(1, expr.lastIndexOf("'"));
          else {
            warn("Unevaluated default · " + fk.name);
            continue;
          }
        }
        if (v === null && col.required) block(fk, row, "NOT NULL " + n);
        if (Object.hasOwn(e.changes, n) && e.changes[n] !== v)
          warn("Conflicting changes · " + fk.name);
        e.changes[n] = v;
        if (v !== values[n]) e.action = "UPDATE";
      }
      if (rule === "SET DEFAULT") {
        const vals = fk.from.map((n) =>
          Object.hasOwn(e.changes, n) ? e.changes[n] : values[n],
        );
        if (!vals.includes(null)) {
          const key = fk.id + JSON.stringify(vals);
          if (!defaults.has(key)) {
            const found = await match(cat.tables[fk.parent], fk.to, [vals]);
            defaults.set(
              key,
              found.length === 1 && !deletes.has(found[0][1].id),
            );
          }
          if (!defaults.get(key)) block(fk, row, "Invalid default");
        }
      }
    }
  } catch (err) {
    if (
      err === partial ||
      ["57014", "42501", "55P03", "54000"].includes(err.code)
    )
      gap("Inspection stopped at a resource or visibility limit.");
    else throw err;
  }
  for (const id of deletes)
    effects.get(id).action = roots.has(id) ? "ROOT" : "DELETE";
  const rows = Array.from(effects.values());
  return {
    status: incomplete
      ? "PARTIAL"
      : uncertain
        ? "UNCERTAIN"
        : blockers.size
          ? "BLOCKED"
          : "COMPLETE_WITHIN_SUPPORTED_MODEL",
    databaseModified: false,
    summary: {
      directDeletes: roots.size,
      cascadeDeletes: deletes.size - roots.size,
      totalDeletes: deletes.size,
      updatedRows: rows.filter((e) => e.action === "UPDATE").length,
      affectedTables: new Set(
        rows.filter((e) => e.action !== "CHECK").map((e) => e.id.split(":")[0]),
      ).size,
      blockingConstraints: reasons.size,
      queries,
    },
    effects: rows,
    edges,
    warnings: [...warnings],
    blockers: [...blockers],
    analysisTruncated: incomplete,
    graphTruncated: rows.length > 300,
  };
}
