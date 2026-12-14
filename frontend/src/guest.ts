import { analyze } from "../cloud/analyze.mjs";
import type { Catalog, Preview, Row, Table, Result } from "./model";

const key = "deletelens.guest.v1";
const catalog: Catalog = {
  fingerprint: "campus-v1",
  tables: {},
  relationships: [],
};
const seed: Record<string, Row[]> = {};
function table(name: string, fields: string, values: string[][]) {
  const columns = fields
    .split(" ")
    .map((n) => ({
      name: n,
      type: n === "id" || n.endsWith("_id") ? "int4" : "text",
      required: !(name === "advising_notes" && n === "student_id"),
      initial: null,
    }));
  catalog.tables[name] = {
    name,
    id: name,
    schema: "public",
    readable: true,
    pk: ["id"],
    columns,
  };
  seed[name] = values.map((row) =>
    Object.fromEntries(columns.map((c, i) => [c.name, row[i]])),
  );
}
table("students", "id name", [
  ["1", "Maya Rao"],
  ["2", "Leo Chen"],
  ["3", "Aisha Khan"],
  ["4", "Noah Silva"],
]);
table("courses", "id title", [
  ["1", "Databases"],
  ["2", "Interaction design"],
]);
table("enrollments", "id student_id course_id", [
  ["11", "1", "1"],
  ["12", "1", "2"],
  ["13", "2", "1"],
  ["14", "3", "2"],
]);
table("grades", "id enrollment_id grade", [
  ["21", "11", "A"],
  ["22", "12", "B"],
  ["23", "13", "A"],
]);
table("advising_notes", "id student_id note", [
  ["31", "1", "Review electives"],
  ["32", "2", "Schedule meeting"],
]);
table("library_loans", "id student_id book", [
  ["41", "2", "Modern SQL"],
  ["42", "2", "Design Patterns"],
]);
table("rooms", "id name", [
  ["51", "North Hall"],
  ["52", "Studio B"],
]);
function link(
  parent: string,
  child: string,
  field: string,
  action = "CASCADE",
) {
  const id = child + "_" + field + "_fkey";
  const relationship = {
    id,
    name: id,
    parent,
    child,
    from: [field],
    to: ["id"],
    action,
    onUpdate: "NO ACTION",
    indexed: true,
    setCols: [],
  };
  catalog.relationships.push(relationship);
}
link("students", "enrollments", "student_id");
link("courses", "enrollments", "course_id");
link("enrollments", "grades", "enrollment_id");
link("students", "advising_notes", "student_id", "SET NULL");
link("students", "library_loans", "student_id", "RESTRICT");

type Entry = {
  id: string;
  created: string;
  value: Result | { name: string; request: Preview };
};
type Store = {
  created: string;
  rows: Record<string, Row[]>;
  history: Entry[];
  usage: number;
};
let temporary: Store | undefined;
function save(db: Store) {
  try {
    localStorage.setItem(key, JSON.stringify(db));
    temporary = undefined;
  } catch {
    temporary = db;
    window.dispatchEvent(new Event("guest-temporary"));
  }
}
export function resetGuest() {
  localStorage.removeItem(key);
  location.replace("/");
}
function read(): Store {
  if (temporary) return structuredClone(temporary);
  let raw;
  try {
    raw = localStorage.getItem(key);
  } catch {
    /* Storage may be disabled. */
  }
  if (raw) {
    try {
      const db = JSON.parse(raw);
      if (
        Array.isArray(db.history) &&
        Object.keys(seed).every((name) => Array.isArray(db.rows[name]))
      )
        return db;
    } catch {
      /* Keep unreadable data until an explicit reset. */
    }
    throw Error(
      "Guest data is unreadable. Reset the sample database to start over.",
    );
  }
  const db = {
    created: new Date().toISOString(),
    rows: structuredClone(seed),
    history: [],
    usage: 0,
  };
  save(db);
  return db;
}
type Batch = { name: string; columns: string[]; rows: (string | null)[][] };
function insert(db: Store, batch: Batch) {
  const t =
    Object.hasOwn(catalog.tables, batch.name) && catalog.tables[batch.name];
  if (
    !t ||
    !batch.rows?.length ||
    !batch.columns.every((n) => t.columns.some((c) => c.name === n))
  )
    throw Error("Choose a sample table and enter records.");
  const rows = db.rows[t.id];
  if (rows.length + batch.rows.length > 250)
    throw Error("Guest tables hold up to 250 records.");
  for (const values of batch.rows) {
    const row: Row = {};
    for (const c of t.columns) {
      let v = values[batch.columns.indexOf(c.name)] ?? null;
      if (!v?.trim() && c.required)
        throw Error("Enter a value for " + c.name + ".");
      if (c.type === "int4" && v !== null) {
        if (
          !/^[+-]?\d+$/.test(v.trim()) ||
          Number(v) < -2147483648 ||
          Number(v) > 2147483647
        )
          throw Error("Enter an integer for " + c.name + ".");
        v = String(Number(v));
      }
      row[c.name] = v;
    }
    if (rows.some((r) => r.id === row.id))
      throw Error("This ID already exists. Choose a different ID.");
    for (const fk of catalog.relationships.filter((f) => f.child === t.id)) {
      const value = row[fk.from[0]];
      if (
        value !== null &&
        !db.rows[fk.parent].some((parent) => parent.id === value)
      )
        throw Error("No matching ID in " + fk.parent + ".");
    }
    rows.push(row);
  }
  return {
    changed: true,
    table: t.id,
    results: [
      {
        message:
          "Added " +
          batch.rows.length +
          (batch.rows.length === 1 ? " record to " : " records to ") +
          t.name +
          ".",
      },
    ],
  };
}
export async function guestApi(path: string, data?: unknown) {
  const { pathname, searchParams } = new URL(path, location.origin);
  const db = read();
  const base = "/guest/workspaces/campus";
  if (pathname === "/guest/workspaces")
    return [
      {
        id: "campus",
        name: "Campus Impact Lab",
        created: db.created,
        mode: "SANDBOX",
        db: "Guest sample",
      },
    ];
  if (pathname.startsWith("/guest/simulations/")) {
    const [, , , id, action] = pathname.split("/");
    if (action === "cancel") return {};
    const entry = db.history.find((item) => item.id === id);
    if (!entry)
      throw Error("This preview is no longer available. Run a new preview.");
    return entry.value;
  }
  if (!pathname.startsWith(base + "/")) throw Error("Unknown guest workspace.");
  const route = pathname.slice(base.length);
  if (route === "/schema") return catalog;
  const name = route.match(/^\/tables\/(\w+)\/rows$/)?.[1];
  if (name && Object.hasOwn(seed, name)) {
    const offset = Number(searchParams.get("offset")),
      filter = searchParams.get("filter")?.toLowerCase();
    return db.rows[name]
      .filter(
        (row) =>
          !filter ||
          Object.values(row).some((v) => v?.toLowerCase().includes(filter)),
      )
      .slice(offset, offset + 50);
  }
  if (route === "/simulations" && !data)
    return db.history.map(({ id, created, value }) => ({
      id,
      created,
      name:
        "name" in value
          ? value.name
          : "Deletion preview · " + value.request.tableId,
      status: "baseline" in value ? value.baseline.status : "Saved",
    }));
  function commit() {
    db.usage++;
    save(db);
    if (db.usage === 3) window.dispatchEvent(new Event("guest-prompt"));
  }
  if (route === "/worksheet") {
    const result = insert(db, data as Batch);
    commit();
    return result;
  }
  if (!["/simulations", "/comparisons", "/scenarios"].includes(route))
    throw Error("Sign in to use this feature.");
  const id = crypto.randomUUID(),
    created = new Date().toISOString();
  let value: Entry["value"];
  if (route === "/scenarios")
    value = data as { name: string; request: Preview };
  else {
    const request = data as Preview;
    const run = (rules: Preview["overrides"]) =>
      analyze(
        {
          matchRows(t: Table, fields, tuples) {
            return tuples.flatMap((tuple, i) =>
              db.rows[t.id]
                .filter((r) =>
                  fields.every((f, j) => tuple[j] != null && r[f] === tuple[j]),
                )
                .map((row): [number, Row] => [i, row]),
            );
          },
        },
        catalog,
        request,
        rules,
        async () => {},
      );
    value = {
      request,
      state: "DONE",
      snapshot: created,
      fingerprint: catalog.fingerprint,
      baseline: await run({}),
      alternative: Object.keys(request.overrides).length
        ? await run(request.overrides)
        : undefined,
    };
  }
  db.history.unshift({ id, created, value });
  db.history.length = Math.min(12, db.history.length);
  commit();
  return { id };
}
