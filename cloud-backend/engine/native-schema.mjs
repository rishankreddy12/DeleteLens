import { randomUUID } from "node:crypto";
import {
  actions,
  check,
  checkRules,
  storageType,
  table,
  name,
} from "../../frontend/cloud/validation.mjs";
import { parseStructure } from "./worksheet.mjs";

export const tables = (cat) => Object.values(cat.tables);
export function ident(n) {
  check(
    typeof n === "string" &&
      !["__proto__", "constructor", "prototype", "dl_token"].includes(
        n.toLowerCase(),
      ),
    "Reserved identifier.",
  );
  name(n);
  return "`" + n + "`";
}
export const fields = (list) => list.map(ident).join(",");
export function find(items, n) {
  check(typeof n === "string");
  const item = items.find((i) => i.name.toLowerCase() === n.toLowerCase());
  check(item, "Unknown table or column " + n + ".");
  return item;
}
export const field = (t, n) => find(t.columns, n).name;
function initial(value) {
  if (value == null || value === "") return null;
  check(
    typeof value === "string" && value.length <= 500 && !value.includes("\0"),
    "Invalid default.",
  );
  return value;
}
function column(f, dialect) {
  ident(f.name);
  storageType(f.type, dialect);
  return {
    name: f.name,
    type: f.type,
    required: !!(f.pk || f.required),
    unique: !!f.unique,
    initial: initial(f.initial),
    auto: !!f.auto,
  };
}
function validate(cat) {
  const all = tables(cat);
  check(
    all.length <= 50 && cat.relationships.length <= 100,
    "Native workspaces support 50 tables and 100 relationships.",
  );
  const distinct = (names) =>
    check(
      new Set(names.map((n) => n.toLowerCase())).size === names.length,
      "Duplicate name.",
    );
  distinct(all.map((t) => t.name));
  for (const t of all) {
    ident(t.name);
    check(
      t.columns.length > 0 && t.columns.length <= 100 && t.pk.length,
      "Choose a primary key and up to 100 columns.",
    );
    distinct(t.columns.map((c) => c.name));
    distinct(t.pk);
    for (const n of t.pk) find(t.columns, n).required = true;
    for (const c of t.columns) {
      ident(c.name);
      storageType(c.type, cat.dialect);
      const single = t.pk.length === 1 && t.pk[0] === c.name;
      if (c.auto)
        check(
          single && ["int", "integer", "bigint"].includes(c.type) && !c.initial,
          "Automatic IDs require a single integer primary key without a default.",
        );
      c.identity =
        c.auto || (cat.dialect === "SQLite" && single && c.type === "integer");
    }
  }
  for (const fk of cat.relationships) {
    const child = table(cat, fk.child),
      parent = table(cat, fk.parent);
    checkRules(cat.dialect, fk);
    check(
      actions.includes(fk.action) && actions.includes(fk.onUpdate),
      "Invalid foreign key action.",
    );
    check(
      Array.isArray(fk.from) &&
        Array.isArray(fk.to) &&
        fk.from.length &&
        fk.from.length === fk.to.length,
      "Select matching columns.",
    );
    distinct(fk.from);
    distinct(fk.to);
    fk.from.forEach((n) => field(child, n));
    check(
      JSON.stringify(fk.to) === JSON.stringify(parent.pk) ||
        (fk.to.length === 1 && find(parent.columns, fk.to[0]).unique),
      "Reference a primary or unique key.",
    );
  }
}
function addLink(cat, b) {
  const child = table(cat, b.child),
    parent = table(cat, b.parent);
  check(Array.isArray(b.from) && Array.isArray(b.to));
  const from = b.from.map((n) => field(child, n)),
    to = b.to.map((n) => field(parent, n));
  const id = "fk_" + randomUUID().replaceAll("-", "");
  cat.relationships.push({
    id,
    child: child.id,
    parent: parent.id,
    from,
    to,
    action: b.action,
    onUpdate: b.onUpdate,
    deferred: !!b.deferred,
    name: child.name + "_" + from.join("_") + "_fkey",
    indexed: true,
    setCols: [],
  });
}
export function define(cat, cmd) {
  check(
    Array.isArray(cmd.columns) &&
      cmd.columns.length &&
      cmd.columns.length <= 100,
  );
  const id = String(++cat.lastId);
  cat.tables[id] = {
    id,
    name: cmd.name,
    schema: "main",
    native: true,
    readable: true,
    columns: cmd.columns.map((f) => column(f, cat.dialect)),
    pk: cmd.columns.filter((f) => f.pk).map((f) => f.name),
  };
  for (const fk of cmd.refs || [])
    addLink(cat, { ...fk, child: id, parent: find(tables(cat), fk.parent).id });
  validate(cat);
}
export function link(cat, b) {
  addLink(cat, b);
  validate(cat);
}
export async function change(cat, b, driver) {
  check(
    b.fingerprint === cat.fingerprint && typeof b.apply === "boolean",
    "Schema changed. Sync before retrying.",
    409,
  );
  const t = table(cat, b.tableId),
    o = b.operation === "sql" ? parseStructure(b.sql, cat, t) : b;
  const [{ n: count }] = await driver.run(
    "SELECT count(*) AS n FROM " + driver.name(t),
  );
  const operation = o.operation,
    old = t.name;
  const col = () => find(t.columns, o.column);
  let confirm = "",
    renamed;
  switch (operation) {
    case "addColumn":
      t.columns.push(
        column(
          {
            name: o.name,
            type: o.type,
            initial: o.initial,
            required: o.required,
            unique: o.unique,
          },
          cat.dialect,
        ),
      );
      break;
    case "renameTable":
      t.name = o.name;
      break;
    case "renameColumn": {
      const c = col();
      renamed = { id: t.id, old: c.name, next: o.name };
      const rename = (ns) => ns.map((n) => (n === c.name ? o.name : n));
      for (const fk of cat.relationships) {
        if (fk.child === t.id) fk.from = rename(fk.from);
        if (fk.parent === t.id) fk.to = rename(fk.to);
      }
      t.pk = rename(t.pk);
      c.name = o.name;
      break;
    }
    case "dropColumn":
    case "type": {
      const c = col();
      confirm = old + "." + c.name;
      check(
        !cat.relationships.some(
          (f) =>
            (f.child === t.id && f.from.includes(c.name)) ||
            (f.parent === t.id && f.to.includes(c.name)),
        ),
        "Remove linked relationships first.",
      );
      if (operation === "type") c.type = o.type;
      else {
        check(!t.pk.includes(c.name), "Replace the primary key first.");
        t.columns = t.columns.filter((x) => x !== c);
      }
      break;
    }
    case "required":
      check(!t.pk.includes(col().name), "Primary keys must remain required.");
      col().required = !!o.required;
      break;
    case "default":
      col().initial = initial(o.initial);
      break;
    case "primary":
      check(Array.isArray(o.keys));
      t.pk = o.keys.map((n) => field(t, n));
      confirm = old;
      break;
    case "dropTable":
      check(
        !cat.relationships.some((f) => f.parent === t.id && f.child !== t.id),
        "Remove incoming relationships first.",
      );
      cat.relationships = cat.relationships.filter((f) => f.child !== t.id);
      delete cat.tables[t.id];
      confirm = old;
      break;
    case "dropLink":
    case "rules": {
      const fk = cat.relationships.find(
        (f) => f.id === o.fk && f.child === t.id,
      );
      check(fk, "Unknown foreign key.");
      if (operation === "rules") {
        fk.action = o.action;
        fk.onUpdate = o.onUpdate;
      } else {
        confirm = fk.name;
        cat.relationships = cat.relationships.filter((f) => f !== fk);
      }
      break;
    }
    default:
      check(false, "Unsupported change.");
  }
  validate(cat);
  if (b.apply) {
    check(count === b.count, "Row count changed. Review again.", 409);
    if (confirm) check(b.confirm === confirm, "Type the exact name to apply.");
  }
  return {
    renamed,
    review: {
      message:
        operation.replace(/[A-Z]/g, (s) => " " + s.toLowerCase()) +
        " · " +
        old +
        " · " +
        (o.column || "") +
        " " +
        (o.name || o.type || o.action || ""),
      operation,
      confirm,
      count,
      applied: b.apply,
    },
  };
}
export async function build(d, cat, prior, renamed) {
  validate(cat);
  const fkSql = (f) =>
    "FOREIGN KEY (" +
    fields(f.from) +
    ") REFERENCES " +
    d.name(table(cat, f.parent)) +
    " (" +
    fields(f.to) +
    ") ON DELETE " +
    f.action +
    " ON UPDATE " +
    f.onUpdate +
    (f.deferred ? " DEFERRABLE INITIALLY DEFERRED" : "");
  if (!d.mysql) await d.run("PRAGMA foreign_keys=OFF");
  for (const t of tables(cat)) {
    const defs = t.columns.map((c) => {
      const literal =
        c.initial === null
          ? ""
          : " DEFAULT '" + c.initial.replaceAll("'", "''") + "'";
      return (
        ident(c.name) +
        " " +
        c.type +
        (c.auto
          ? d.mysql
            ? " AUTO_INCREMENT"
            : " PRIMARY KEY AUTOINCREMENT"
          : "") +
        (c.required ? " NOT NULL" : "") +
        (c.unique ? " UNIQUE" : "") +
        literal
      );
    });
    defs.push("dl_token CHAR(36) NOT NULL UNIQUE");
    if (d.mysql || !t.columns.some((c) => c.auto))
      defs.push("PRIMARY KEY (" + fields(t.pk) + ")");
    if (!d.mysql)
      defs.push(
        ...cat.relationships.filter((f) => f.child === t.id).map(fkSql),
      );
    await d.run(
      "CREATE TABLE " +
        d.name(t) +
        " (" +
        defs.join(",") +
        ")" +
        (d.mysql ? " ENGINE=InnoDB" : ""),
    );
    const before = prior?.tables[t.id];
    if (before) {
      const oldName = (n) =>
        renamed?.id === t.id && renamed.next === n ? renamed.old : n;
      const names = t.columns
        .map((c) => c.name)
        .filter((n) => before.columns.some((c) => c.name === oldName(n)));
      await d.run(
        "INSERT INTO " +
          d.name(t) +
          " (dl_token," +
          fields(names) +
          ") SELECT dl_token," +
          fields(names.map(oldName)) +
          " FROM " +
          d.prior(before),
      );
    }
  }
  if (d.mysql) {
    for (const f of cat.relationships)
      await d.run(
        "ALTER TABLE " + d.name(table(cat, f.child)) + " ADD " + fkSql(f),
      );
  } else {
    await d.run("PRAGMA foreign_keys=ON");
    check(
      !(await d.run("PRAGMA foreign_key_check")).length,
      "Existing records violate the foreign key.",
    );
  }
}
