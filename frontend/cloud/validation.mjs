import dialects from "./dialects.json" with { type: "json" };
export function storageType(type, dialect = "PostgreSQL") {
  if (
    dialect === "MySQL" &&
    typeof type === "string" &&
    /^varchar\([1-9]\d{0,3}\)$/.test(type)
  )
    return type;
  check(
    dialects[dialect]?.includes(type),
    "Unsupported " + dialect + " column type.",
  );
  if (type === "int") return "integer";
  if (type === "datetime") return "timestamp";
  if (type === "decimal") return "numeric";
  return type;
}
export function checkRules(dialect, b) {
  if (dialect === "MySQL")
    check(
      !b.deferred && ![b.action, b.onUpdate].includes("SET DEFAULT"),
      "MySQL supports immediate constraints without SET DEFAULT.",
    );
}
export const actions = [
  "CASCADE",
  "RESTRICT",
  "NO ACTION",
  "SET NULL",
  "SET DEFAULT",
];
export const rules = {
  c: "CASCADE",
  r: "RESTRICT",
  a: "NO ACTION",
  n: "SET NULL",
  d: "SET DEFAULT",
};
export const types = new Set(
  "int2 int4 int8 varchar text uuid bool numeric date timestamp timestamptz float4 float8 bpchar".split(
    " ",
  ),
);
export function check(ok, message = "Invalid request.", status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
export function q(s) {
  check(typeof s === "string" && s.length > 0 && !s.includes("\0"));
  return '"' + s.replaceAll('"', '""') + '"';
}
export function name(s) {
  check(
    /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(s),
    "Use simple SQL names with up to 63 characters.",
  );
  return q(s);
}
export function relation(t) {
  return q(t.schema) + "." + q(t.name);
}
export function column(t, n) {
  let c = t.columns.find((c) => c.name === n);
  check(c && (t.native || types.has(c.type)), "Unknown or unsupported column.");
  return c;
}
export function table(cat, id) {
  let t = Object.hasOwn(cat.tables, id) && cat.tables[id];
  check(
    t?.readable,
    "Table unavailable. Check the workspace, permissions, row security and types.",
    403,
  );
  return t;
}
