import { simulate } from "./impact.mjs";
import { catalog, check, column, edit, q, relation, table } from "./schema.mjs";

// Parse the whole script before running it. No user-entered SQL is sent to pg.
export function parse(sql) {
  check(
    typeof sql === "string" && sql.length <= 64000,
    "Enter up to 64,000 characters.",
  );
  const tokens = [],
    re =
      /\s+|--[^\r\n]*|'(?:[^']|'')*'|"[a-zA-Z_]\w*"|[a-zA-Z_]\w*|[+-]?\d+(?:\.\d+)?|[(),;*=]/y;
  for (let i = 0; i < sql.length;) {
    re.lastIndex = i;
    const token = re.exec(sql)?.[0];
    check(token, "Unexpected character at position " + (i + 1) + ".");
    if (!/^\s|^--/.test(token)) tokens.push(token);
    i = re.lastIndex;
  }
  let pos = 0;
  const take = (s) => tokens[pos]?.toUpperCase() === s && !!++pos;
  const need = (s) =>
    check(take(s), "Expected " + s + " at token " + (pos + 1) + ".");
  function id() {
    const raw = tokens[pos++] || "";
    check(
      /^"?[a-zA-Z_]/.test(raw),
      "Expected a table or column name at token " + pos + ".",
    );
    const n = raw.startsWith('"') ? raw.slice(1, -1) : raw.toLowerCase();
    check(
      n.length <= 63 && !["__proto__", "constructor", "prototype"].includes(n),
      "Unsupported identifier.",
    );
    return n;
  }
  const lookup = () => (tokens[pos]?.startsWith('"') ? '"' + id() : id());
  function literal() {
    if (take("NULL")) return null;
    const v = tokens[pos++] || "";
    if (v.startsWith("'")) return v.slice(1, -1).replaceAll("''", "'");
    check(
      /^(?:true|false|[+-]?\d+(?:\.\d+)?)$/i.test(v),
      "Use numbers, TRUE, FALSE, NULL or single-quoted strings.",
    );
    return v;
  }
  function list(fn) {
    need("(");
    const values = [fn()];
    while (take(",")) values.push(fn());
    need(")");
    return values;
  }
  function unique(names) {
    check(new Set(names).size === names.length, "Duplicate column name.");
    return names;
  }
  function reference(from) {
    need("REFERENCES");
    const parent = lookup(),
      to = list(lookup);
    const rules = { action: "NO ACTION", onUpdate: "NO ACTION" };
    while (take("ON")) {
      const key = take("UPDATE") ? "onUpdate" : "action";
      if (key === "action") need("DELETE");
      let action = "NO ACTION";
      if (take("CASCADE")) action = "CASCADE";
      else if (take("RESTRICT")) action = "RESTRICT";
      else if (take("SET")) {
        if (take("NULL")) action = "SET NULL";
        else {
          need("DEFAULT");
          action = "SET DEFAULT";
        }
      } else {
        need("NO");
        need("ACTION");
      }
      rules[key] = action;
    }
    return { parent, from, to, ...rules };
  }
  function statement() {
    if (take("CREATE")) {
      need("TABLE");
      const name = id(),
        columns = [],
        refs = [];
      let pk = [];
      list(() => {
        if (take("PRIMARY")) {
          need("KEY");
          check(!pk.length, "Only one primary key is allowed.");
          pk = unique(list(id));
          return;
        }
        if (take("FOREIGN")) {
          need("KEY");
          refs.push(reference(list(id)));
          return;
        }
        const f = { name: id(), type: id() };
        if (f.type === "int") f.type = "integer";
        if (f.type === "bool") f.type = "boolean";
        if (f.type === "varchar") {
          need("(");
          need("100");
          need(")");
          f.type = "varchar(100)";
        }
        while (true) {
          if (take("PRIMARY")) {
            need("KEY");
            check(!pk.length, "Only one primary key is allowed.");
            pk = [f.name];
          } else if (take("NOT")) {
            need("NULL");
            f.required = true;
          } else if (take("UNIQUE")) f.unique = true;
          else if (take("DEFAULT")) {
            f.initial = literal();
            check(
              f.initial !== "" && f.initial !== null,
              "Use a nonempty default literal.",
            );
          } else if (tokens[pos]?.toUpperCase() === "REFERENCES")
            refs.push(reference([f.name]));
          else break;
        }
        columns.push(f);
      });
      const names = unique(columns.map((f) => f.name));
      check(
        pk.length && pk.every((n) => names.includes(n)),
        "Specify a valid PRIMARY KEY.",
      );
      check(
        pk.join(",") === names.filter((n) => pk.includes(n)).join(","),
        "List primary key columns in declaration order.",
      );
      for (const f of columns) f.pk = pk.includes(f.name);
      return { kind: "create", name, columns, refs };
    }
    if (take("TRUNCATE")) {
      take("TABLE");
      const name = lookup();
      const cascade = take("CASCADE");
      if (!cascade) take("RESTRICT");
      return { kind: "TRUNCATE", name, cascade };
    }
    if (["UPDATE", "DELETE"].includes(tokens[pos]?.toUpperCase())) {
      const kind = tokens[pos++].toUpperCase();
      if (kind === "DELETE") need("FROM");
      const name = lookup(),
        set = [];
      if (kind === "UPDATE") {
        need("SET");
        do {
          const key = lookup();
          need("=");
          set.push([key, literal()]);
        } while (take(","));
      }
      let where;
      if (take("WHERE")) {
        const key = lookup();
        need("=");
        const value = literal();
        check(value !== null, "Use a non-null filter.");
        where = { key, value };
      }
      return { kind, name, set, where };
    }
    if (take("INSERT")) {
      need("INTO");
      const name = lookup(),
        cols = tokens[pos] === "(" ? unique(list(lookup)) : null;
      need("VALUES");
      const rows = [];
      do {
        rows.push(list(() => (take("DEFAULT") ? undefined : literal())));
      } while (take(","));
      return { kind: "insert", name, cols, rows };
    }
    need("SELECT");
    let cols = null;
    if (!take("*")) {
      cols = [lookup()];
      while (take(",")) cols.push(lookup());
      unique(cols);
    }
    need("FROM");
    const name = lookup();
    let where,
      order,
      desc = false,
      limit = 50;
    if (take("WHERE")) {
      const key = lookup();
      need("=");
      const value = literal();
      check(value !== null, "Use a non-null filter.");
      where = { key, value };
    }
    if (take("ORDER")) {
      need("BY");
      order = lookup();
      desc = take("DESC");
      if (!desc) take("ASC");
    }
    if (take("LIMIT")) {
      limit = Number(tokens[pos++]);
      check(
        Number.isInteger(limit) && limit > 0 && limit <= 100,
        "LIMIT must be 1–100.",
      );
    }
    return { kind: "select", name, cols, where, order, desc, limit };
  }
  const commands = [];
  while (pos < tokens.length) {
    check(commands.length < 20, "Run up to 20 statements at once.");
    commands.push(statement());
    if (pos < tokens.length) need(";");
  }
  check(commands.length, "Enter CREATE TABLE, INSERT INTO or SELECT.");
  return commands;
}

export async function worksheet(c, schema, cat, b) {
  check(schema, "Only available in a sandbox.", 403);
  const resolve = (names, n) => {
    check(typeof n === "string", "Invalid identifier.");
    if (n.startsWith('"')) return n.slice(1);
    const matches = names.filter(
      (name) => name.toLowerCase() === n.toLowerCase(),
    );
    check(
      matches.length <= 1,
      "Ambiguous name. Use double quotes to match the exact spelling.",
    );
    return matches[0] ?? n;
  };
  const find = (n, exact = false) => {
    const tables = Object.values(cat.tables);
    const name = exact
      ? n
      : resolve(
          tables.map((t) => t.name),
          n,
        );
    const t = tables.find((t) => t.name === name);
    check(t, "Table " + n + " does not exist in this sandbox.");
    return table(cat, t.id);
  };
  const commands =
    b.sql !== undefined
      ? parse(b.sql)
      : [{ kind: "insert", name: b.name, cols: b.columns, rows: b.rows }];
  const preview = commands.some((cmd) =>
    ["DELETE", "UPDATE", "TRUNCATE"].includes(cmd.kind),
  );
  check(
    !preview || commands.length === 1,
    "Preview one UPDATE, DELETE or TRUNCATE statement at a time.",
  );
  const results = [];
  let count = 0;
  for (const cmd of commands) {
    if (cmd.kind === "create") {
      await edit(c, schema, cat, "tables", cmd);
      cat = await catalog(c, schema);
      for (const fk of cmd.refs)
        await edit(c, schema, cat, "relationships", {
          ...fk,
          child: find(cmd.name, true).id,
          to: fk.to.map((n) =>
            resolve(
              find(fk.parent).columns.map((c) => c.name),
              n,
            ),
          ),
          parent: find(fk.parent).id,
        });
      results.push({ message: "Created " + cmd.name });
      continue;
    }
    const t = find(cmd.name, b.sql === undefined);
    cmd.name = t.name;
    const col = (n) =>
      column(
        t,
        resolve(
          t.columns.map((c) => c.name),
          n,
        ),
      ).name;
    if (cmd.where) cmd.where.key = col(cmd.where.key);
    if (cmd.order) cmd.order = col(cmd.order);
    if (cmd.cols && b.sql !== undefined) cmd.cols = cmd.cols.map(col);
    if (preview) {
      if (cmd.set) {
        cmd.set = cmd.set.map(([k, v]) => [col(k), v]);
        check(
          new Set(cmd.set.map(([k]) => k)).size === cmd.set.length,
          "Duplicate assignment.",
        );
      }
      return {
        results: [],
        changed: false,
        table: t.name,
        impact: await simulate(c, cat, t, cmd),
      };
    }
    const cols = cmd.cols ?? t.columns.map((f) => f.name);
    check(
      Array.isArray(cols) && cols.length && new Set(cols).size === cols.length,
      "Choose distinct columns.",
    );
    const field = (n) => q(column(t, n).name);
    const names = cols.map(field).join(",");
    const params = [];
    if (cmd.kind === "insert") {
      check(
        Array.isArray(cmd.rows) &&
          cmd.rows.length &&
          (count += cmd.rows.length) <= 500,
        "Insert 1–500 rows per batch.",
      );
      const tuples = cmd.rows.map((row, i) => {
        check(
          Array.isArray(row) && row.length === cols.length,
          "Check the number of values in row " + (i + 1) + ".",
        );
        return (
          "(" +
          row
            .map((v) => {
              if (v === undefined || (b.sql === undefined && v === ""))
                return "DEFAULT";
              check(v === null || typeof v === "string", "Invalid cell value.");
              return "$" + params.push(v);
            })
            .join(",") +
          ")"
        );
      });
      await c.query(
        "insert into " +
          relation(t) +
          " (" +
          names +
          ") values " +
          tuples.join(","),
        params,
      );
      results.push({
        message: "Inserted " + cmd.rows.length + " into " + t.name,
      });
    } else {
      const text =
        "select " +
        cols.map((n) => field(n) + "::text as " + field(n)).join(",") +
        " from only " +
        relation(t) +
        " as r" +
        (cmd.where
          ? " where r." +
            field(cmd.where.key) +
            "=$" +
            params.push(cmd.where.value)
          : "") +
        (cmd.order
          ? " order by r." + field(cmd.order) + (cmd.desc ? " desc" : " asc")
          : "") +
        " limit " +
        cmd.limit;
      const { rows } = await c.query({
        text,
        values: params,
        rowMode: "array",
      });
      results.push({
        message: rows.length + " rows from " + t.name,
        cols,
        rows,
      });
      check(
        Buffer.byteLength(JSON.stringify(results)) < 3500000,
        "Result too large. Select fewer columns or lower LIMIT.",
      );
    }
  }
  return {
    results,
    table: commands.at(-1).name,
    changed: commands.some((cmd) => cmd.kind !== "select"),
  };
}
