import { createHash } from "node:crypto";
export const actions = [
  "CASCADE",
  "RESTRICT",
  "NO ACTION",
  "SET NULL",
  "SET DEFAULT",
];
const rules = {
  c: "CASCADE",
  r: "RESTRICT",
  a: "NO ACTION",
  n: "SET NULL",
  d: "SET DEFAULT",
};
const types = new Set(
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
  check(c && types.has(c.type), "Unknown or unsupported column.");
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
export async function catalog(c, schema) {
  const query = `select c.oid,n.nspname,c.relname,
        array(select attname::text from pg_constraint k,unnest(k.conkey) with ordinality u(num,pos)
            join pg_attribute a on a.attnum=u.num where k.conrelid=c.oid and k.contype='p' and a.attrelid=c.oid order by pos),
        has_table_privilege(c.oid,'SELECT') and has_schema_privilege(n.oid,'USAGE')
          and not c.relrowsecurity and c.relkind='r' and not c.relispartition and not c.relhassubclass and not exists(select from pg_inherits where inhrelid=c.oid),
        exists(select from pg_trigger where tgrelid=c.oid and not tgisinternal and tgenabled<>'D') or c.relhasrules,
        exists(select from pg_constraint where conrelid=c.oid and contype in ('c','x','u')) or exists(select from pg_index where indrelid=c.oid and (indexprs is not null or indpred is not null or (indisunique and not indisprimary))),
        a.attname,case when t.typnamespace=11 then t.typname else 'unsupported' end,a.attnotnull,
        pg_get_expr(d.adbin,d.adrelid),a.attgenerated<>''
        from pg_class c join pg_namespace n on c.relnamespace=n.oid
        join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
        join pg_type t on t.oid=a.atttypid
        left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
        where c.relkind in ('r','p','f') and ($1::text is null and n.nspname !~ '^pg_' and n.nspname <> 'information_schema' or n.nspname=$1) order by n.nspname,c.relname,a.attnum limit 20001`;
  const result = await c.query({
    text: query,
    values: [schema],
    rowMode: "array",
  });
  check(
    result.rows.length <= 20000,
    "Schema exceeds the cloud catalog limit.",
    422,
  );
  const tables = Object.create(null),
    relationships = [];
  for (const [
    oid,
    s,
    name,
    pk,
    readable,
    custom,
    checks,
    n,
    type,
    required,
    initial,
    generated,
  ] of result.rows) {
    const id = String(oid),
      t = (tables[id] ??= {
        id,
        schema: s,
        name,
        pk,
        columns: [],
        readable,
        custom,
        checks,
      });
    t.columns.push({ name: n, type, required, initial, generated });
    if (
      generated ||
      !types.has(type) ||
      ["__proto__", "constructor", "prototype"].includes(n)
    )
      t.readable = false;
  }
  const fk = await c.query({
    text: `select k.oid,k.conname,k.confrelid,k.conrelid,
        array(select attname::text from unnest(k.conkey) with ordinality u(num,pos) join pg_attribute a on a.attnum=num and a.attrelid=k.conrelid order by pos),
        array(select attname::text from unnest(k.confkey) with ordinality u(num,pos) join pg_attribute a on a.attnum=num and a.attrelid=k.confrelid order by pos),
        confdeltype,confupdtype,
        array(select attname::text from unnest(k.confdelsetcols) num join pg_attribute a on a.attnum=num and a.attrelid=k.conrelid),
        condeferrable,confmatchtype<>'s' or not convalidated or coalesce((to_jsonb(k)->>'conenforced')::boolean,false) is false and to_jsonb(k) ? 'conenforced' or coalesce((to_jsonb(k)->>'conperiod')::boolean,false) or
        exists(select from pg_trigger where tgconstraint=k.oid and tgenabled not in ('O','A')),
        exists(select from pg_index where indrelid=k.conrelid and indisvalid and indpred is null
            and indkey[0:cardinality(k.conkey)-1] @> k.conkey)
        from pg_constraint k where contype='f' and (conrelid=any($1::oid[]) or confrelid=any($1::oid[])) order by k.oid`,
    values: [Object.keys(tables)],
    rowMode: "array",
  });
  for (const [
    id,
    name,
    parent,
    child,
    from,
    to,
    rule,
    updateRule,
    setCols,
    deferred,
    complex,
    indexed,
  ] of fk.rows)
    relationships.push({
      id: String(id),
      name,
      parent: String(parent),
      child: String(child),
      from,
      to,
      action: rules[rule],
      onUpdate: rules[updateRule],
      setCols,
      deferred,
      complex,
      indexed,
    });
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ tables, relationships }))
    .digest("hex");
  return { tables, relationships, fingerprint };
}
export async function browse(c, t, params) {
  const limit = Number(params.get("limit") ?? 50),
    offset = Number(params.get("offset") ?? 0),
    filter = params.get("filter") || "";
  check(
    Number.isSafeInteger(limit) &&
      limit > 0 &&
      limit <= 100 &&
      Number.isSafeInteger(offset) &&
      offset >= 0 &&
      filter.length < 500,
  );
  const cols = t.columns.map((o) => q(o.name));
  const sql =
    "select " +
    cols.map((n) => n + "::text as " + n).join(",") +
    " from only " +
    relation(t) +
    (filter
      ? " where " + cols.map((n) => n + "::text ilike $1").join(" or ")
      : "") +
    (t.pk.length ? " order by " + t.pk.map((n) => "r." + q(n)).join(",") : "") +
    " limit " +
    limit +
    " offset " +
    offset;
  return (
    await c.query(
      sql.replace(
        " from only " + relation(t),
        " from only " + relation(t) + " as r",
      ),
      filter ? ["%" + filter + "%"] : [],
    )
  ).rows;
}
export async function edit(c, schema, cat, path, b) {
  check(schema, "Connected targets are read-only.", 403);
  if (path === "tables") {
    check(
      Array.isArray(b.columns) && b.columns.length && b.columns.length <= 100,
    );
    let pk = [],
      defs = b.columns.map((f) => {
        check(
          [
            "integer",
            "bigint",
            "text",
            "numeric",
            "boolean",
            "uuid",
            "date",
            "timestamp",
            "varchar(100)",
          ].includes(f.type),
        );
        if (f.pk) pk.push(name(f.name));
        if (f.initial)
          check(
            typeof f.initial === "string" &&
              /^[A-Za-z0-9_. -]{1,100}$/.test(f.initial),
            "Use a simple literal default.",
          );
        return (
          name(f.name) +
          " " +
          f.type +
          (f.required ? " not null" : "") +
          (f.unique ? " unique" : "") +
          (f.initial ? " default '" + f.initial + "'" : "")
        );
      });
    check(pk.length, "Select a primary key.");
    await c.query(
      "create table " +
        q(schema) +
        "." +
        name(b.name) +
        " (" +
        defs.join(",") +
        ",primary key (" +
        pk.join(",") +
        "))",
    );
    return;
  }
  if (path === "relationships") {
    const child = table(cat, b.child),
      parent = table(cat, b.parent);
    check(
      Array.isArray(b.from) &&
        b.from.length &&
        b.from.length === b.to?.length &&
        actions.includes(b.action) &&
        actions.includes(b.onUpdate),
    );
    const fields = (t, ns) => ns.map((n) => q(column(t, n).name)).join(",");
    await c.query(
      "alter table " +
        relation(child) +
        " add foreign key (" +
        fields(child, b.from) +
        ") references " +
        relation(parent) +
        " (" +
        fields(parent, b.to) +
        ") on delete " +
        b.action +
        " on update " +
        b.onUpdate +
        (b.deferred ? " deferrable initially deferred" : ""),
    );
    return;
  }
  check(/^tables\/\d+\/rows$/.test(path));
  const t = table(cat, path.split("/")[1]),
    cols = Object.keys(b);
  check(
    cols.length &&
      cols.every(
        (n) => column(t, n) && (b[n] === null || typeof b[n] === "string"),
      ),
  );
  await c.query(
    "insert into " +
      relation(t) +
      " (" +
      cols.map(q).join(",") +
      ") values (" +
      cols.map((_, i) => "$" + (i + 1)).join(",") +
      ")",
    Object.values(b),
  );
}
