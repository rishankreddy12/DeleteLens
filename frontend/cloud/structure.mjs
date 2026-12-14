import { check, table, column, q, name, relation, actions } from "./schema.mjs";
import { parseStructure } from "./worksheet.mjs";

const allowed = [
  "integer",
  "bigint",
  "numeric",
  "text",
  "boolean",
  "date",
  "timestamp",
  "uuid",
  "varchar(100)",
];
function identifier(n) {
  check(
    typeof n === "string" &&
      !["constructor", "prototype", "__proto__"].includes(n),
    "Choose another identifier.",
  );
  return name(n);
}
function type(n) {
  check(allowed.includes(n), "Unsupported column type.");
  return n;
}
async function literal(c, v) {
  check(
    typeof v === "string" && v.length <= 500 && !v.includes("\0"),
    "Use a literal default up to 500 characters.",
  );
  return (await c.query("select quote_literal($1::text) as value", [v])).rows[0]
    .value;
}

export async function change(c, schema, cat, b) {
  check(schema, "Read-only workspace.", 403);
  check(
    b.fingerprint === cat.fingerprint,
    "Schema changed. Close the editor and sync the schema before retrying.",
    409,
  );
  const t = table(cat, b.tableId);
  check(t.schema === schema && typeof b.apply === "boolean");
  const sqlMode = b.operation === "sql";
  if (sqlMode) {
    const { sql, apply, count, confirm } = b;
    b = { ...parseStructure(sql, cat, t), apply, count, confirm };
  }
  const rel = relation(t);
  const prefix = "alter table " + rel + " ";
  const foreign = cat.relationships.filter(
    (f) => f.child === t.id || f.parent === t.id,
  );
  const col = () => q(column(t, b.column).name);
  const alter = () => "alter column " + col() + " ";
  let statements = [],
    confirm = "",
    message = "";
  const effect = (sql) => statements.push(prefix + sql);
  switch (b.operation) {
    case "renameTable":
      effect("rename to " + identifier(b.name));
      message = "Rename " + t.name + " to " + b.name;
      break;
    case "addColumn":
      check(t.columns.length < 100, "The table already has 100 columns.");
      effect(
        "add column " +
          identifier(b.name) +
          " " +
          type(b.type) +
          (b.initial !== ""
            ? " default " + (await literal(c, b.initial))
            : "") +
          (b.required ? " not null" : "") +
          (b.unique ? " unique" : ""),
      );
      message = "Add " + b.name + " (" + b.type + ") to " + t.name;
      break;
    case "renameColumn":
      effect("rename column " + col() + " to " + identifier(b.name));
      message = "Rename " + b.column + " to " + b.name;
      break;
    case "required":
      check(
        !t.pk.includes(b.column),
        "Primary key columns must remain required.",
      );
      check(typeof b.required === "boolean");
      effect(alter() + (b.required ? "set" : "drop") + " not null");
      message =
        b.column + (b.required ? " will require a value" : " will accept NULL");
      break;
    case "default":
      effect(
        alter() +
          (b.initial === ""
            ? "drop default"
            : "set default " + (await literal(c, b.initial))),
      );
      message =
        b.initial === ""
          ? "Remove the default for " + b.column
          : "Set default for " + b.column + " to " + b.initial;
      break;
    case "type": {
      const next = type(b.type);
      const current = column(t, b.column);
      check(
        !foreign.some(
          (f) =>
            (f.child === t.id && f.from.includes(b.column)) ||
            (f.parent === t.id && f.to.includes(b.column)),
        ),
        "Remove the referencing relationship before changing this type.",
      );
      check(
        next !== "varchar(100)" ||
          !(
            await c.query(
              "select 1 from " +
                rel +
                " where length(" +
                col() +
                "::text)>100 limit 1",
            )
          ).rowCount,
        "Some values are longer than 100 characters.",
      );
      effect(alter() + "type " + next + " using " + col() + "::" + next);
      confirm = t.name + "." + b.column;
      message =
        "Convert " +
        b.column +
        " from " +
        current.type +
        " to " +
        next +
        ". Conversion can change values or lose precision.";
      break;
    }
    case "primary": {
      check(
        Array.isArray(b.keys) &&
          b.keys.length > 0 &&
          new Set(b.keys).size === b.keys.length,
        "Select distinct primary key columns.",
      );
      const keys = b.keys.map((k) => q(column(t, k).name));
      const { rows } = await c.query(
        "select conname from pg_constraint where conrelid=$1::oid and contype='p'",
        [t.id],
      );
      if (rows.length)
        effect("drop constraint " + q(rows[0].conname) + " restrict");
      effect("add primary key (" + keys.join(",") + ")");
      message =
        "Replace the primary key with " +
        b.keys.join(", ") +
        ". Previous key columns stay required.";
      confirm = t.name;
      break;
    }
    case "dropColumn":
      check(!t.pk.includes(b.column), "Choose a different primary key first.");
      check(
        !foreign.some(
          (f) =>
            (f.child === t.id && f.from.includes(b.column)) ||
            (f.parent === t.id && f.to.includes(b.column)),
        ),
        "Remove the referencing relationship first.",
      );
      effect("drop column " + col() + " restrict");
      confirm = t.name + "." + b.column;
      message =
        "Permanently remove " + confirm + " and its values and local indexes.";
      break;
    case "dropTable":
      confirm = t.name;
      statements.push("drop table " + rel + " restrict");
      message = "Permanently remove " + t.name + " and all its records.";
      break;
    case "rules":
    case "dropLink": {
      const fk = foreign.find((f) => f.child === t.id && f.id === b.fk);
      check(
        fk && !fk.complex && !fk.setCols?.length,
        "Select an existing outgoing foreign key.",
      );
      const parent = table(cat, fk.parent);
      check(parent.schema === schema);
      effect("drop constraint " + q(fk.name) + " restrict");
      if (b.operation === "rules") {
        check(actions.includes(b.action) && actions.includes(b.onUpdate));
        effect(
          "add constraint " +
            q(fk.name) +
            " foreign key (" +
            fk.from.map(q).join(",") +
            ") references " +
            relation(parent) +
            " (" +
            fk.to.map(q).join(",") +
            ") on delete " +
            b.action +
            " on update " +
            b.onUpdate +
            (fk.deferred ? " deferrable initially deferred" : ""),
        );
        message =
          fk.name + " · ON DELETE " + b.action + " · ON UPDATE " + b.onUpdate;
      } else {
        message = "Remove " + fk.name + ". Existing values stay in place.";
        confirm = fk.name;
      }
      break;
    }
    default:
      check(false, "Unsupported schema change.");
  }
  if (b.apply && confirm)
    check(b.confirm === confirm, "Type the exact name to apply this change.");
  await c.query("lock table " + rel + " in access exclusive mode");
  const count = (await c.query("select count(*)::text as n from only " + rel))
    .rows[0].n;
  if (b.apply && (confirm || sqlMode))
    check(b.count === count, "Row count changed. Review again.", 409);
  await c.query("savepoint structure_review");
  for (const sql of statements) await c.query(sql);
  if (!b.apply) await c.query("rollback to savepoint structure_review");
  return { message, confirm, count, applied: b.apply, operation: b.operation };
}
