import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { X, Plus } from "lucide-react";
import {
  api,
  cloud,
  dialectActions,
  columnTypes,
  type Dialect,
  typeLabel,
  fail,
  type Row,
  type Catalog,
  type Table,
  type FK,
  type Workspace,
} from "./model";
export function Modal({
  title,
  pending = false,
  close,
  children,
}: {
  title: string;
  pending?: boolean;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="veil"
      onKeyDown={(e) => {
        if (!pending && e.key === "Escape") close();
      }}
    >
      <section role="dialog" aria-modal="true" aria-label={title}>
        <div className="line">
          <h2>{title}</h2>
          <button aria-label="Close" disabled={pending} onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
export function Setup({
  open,
  close,
  locked,
}: {
  open: (w: Workspace) => void;
  close: () => void;
  locked?: Workspace;
}) {
  const { data: session } = useQuery({
    queryKey: ["cloud-session"],
    queryFn: () =>
      api<{ readers: string[]; engines?: Partial<Record<Dialect, boolean>> }>(
        "/session",
      ),
    enabled: cloud,
  });
  const [dialect, choose] = useState<Dialect>("PostgreSQL");
  const unavailable =
    dialect !== "PostgreSQL" && session?.engines?.[dialect] !== true;
  const [sandbox, mode] = useState(cloud),
    [ok, check] = useState(false),
    [busy, setBusy] = useState<"test" | "submit" | null>(null);
  async function send(form: HTMLFormElement, test: boolean) {
    if (busy) return;
    const data = Object.fromEntries(new FormData(form));
    setBusy(test ? "test" : "submit");
    try {
      if (locked) {
        await api("/workspaces/" + locked.id + "/unlock", data);
        open({ ...locked, locked: false });
        return;
      }
      const payload = { ...data, mode: sandbox ? "SANDBOX" : "CONNECTED" };
      if (test) {
        await api("/connections/test", payload);
        check(true);
      } else open(await api("/workspaces", payload));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }
  return (
    <Modal
      title={locked ? "Unlock " + locked.name : "New workspace"}
      close={close}
    >
      {!locked && (!cloud || !!session?.readers.length) && (
        <div className="tabs">
          <button
            className={sandbox ? "active" : ""}
            disabled={!!busy}
            onClick={() => mode(true)}
          >
            Sandbox
          </button>
          <button
            className={!sandbox ? "active" : ""}
            disabled={!!busy}
            onClick={() => mode(false)}
          >
            Connect PostgreSQL
          </button>
        </div>
      )}
      <form
        onChange={() => check(false)}
        onSubmit={(e) => {
          e.preventDefault();
          send(e.currentTarget, false);
        }}
      >
        {!locked && (
          <label>
            Workspace name
            <input
              name="name"
              placeholder="Workspace name"
              required
              autoFocus
            />
          </label>
        )}
        {sandbox ? (
          <>
            {cloud && (
              <label>
                Database type
                <select
                  name="dialect"
                  value={dialect}
                  onChange={(e) => choose(e.target.value as Dialect)}
                >
                  <option>PostgreSQL</option>
                  <option value="MySQL">
                    MySQL{session?.engines?.MySQL ? "" : " (not configured)"}
                  </option>
                  <option value="SQLite">
                    SQLite{session?.engines?.SQLite ? "" : " (not configured)"}
                  </option>
                </select>
              </label>
            )}
            <p>
              {dialect === "PostgreSQL"
                ? "Start with an empty, isolated PostgreSQL schema. Create tables, define keys and add your own records."
                : dialect === "MySQL"
                  ? "Use backticks, INT, DATETIME and AUTO_INCREMENT."
                  : "Use INTEGER PRIMARY KEY, AUTOINCREMENT and REAL. Preview DELETE FROM to clear a table."}
            </p>
            {dialect !== "PostgreSQL" && (
              <small>
                {unavailable
                  ? "Native " +
                    dialect +
                    " storage is not configured. " +
                    (dialect === "MySQL"
                      ? "The site operator must connect a MySQL server."
                      : "Please contact the site operator.")
                  : dialect === "SQLite"
                    ? "Native SQLite · Private database file, up to 8 MB."
                    : "Native MySQL · Tables and queries run on the configured MySQL server."}
              </small>
            )}
          </>
        ) : cloud ? (
          session?.readers.length ? (
            <label>
              Managed read-only source
              <select name="source" required>
                {session.readers.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </label>
          ) : (
            <p>
              Configure a read-only PostgreSQL connection as a sensitive
              production variable named DL_READER_NAME in Vercel and redeploy.
              Its URL and password stay on the server.
            </p>
          )
        ) : (
          <>
            {!locked && (
              <>
                <label>
                  Host
                  <input name="host" defaultValue="localhost" required />
                </label>
                <label>
                  Port
                  <input
                    type="number"
                    name="port"
                    defaultValue="5432"
                    required
                  />
                </label>
                <label>
                  Database
                  <input name="db" required />
                </label>
                <label>
                  Reader username
                  <input name="username" required />
                </label>
              </>
            )}
            <label>
              Password
              <input name="password" type="password" required />
            </label>
            <small>
              PostgreSQL 18 · Credentials stay in this session until you lock
              the workspace or sign out.
            </small>
          </>
        )}
        <div className="line">
          {!sandbox && !locked && (!cloud || !!session?.readers.length) && (
            <button
              type="button"
              aria-busy={busy === "test"}
              disabled={!!busy}
              onClick={(e) => send(e.currentTarget.form!, true)}
            >
              {ok ? "Verified" : "Test connection"}
            </button>
          )}
          <button
            className="primary"
            aria-busy={busy === "submit"}
            disabled={
              !!busy ||
              (cloud && sandbox && unavailable) ||
              (cloud && !sandbox && !session?.readers.length)
            }
          >
            {locked ? "Unlock" : "Create workspace"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Lookup({
  base,
  f,
  choose,
}: {
  base: string;
  f: FK;
  choose: (row: Row) => void;
}) {
  const [filter, set] = useState(""),
    [page, go] = useState(0);
  const url =
    base +
    "/tables/" +
    f.parent +
    "/rows?limit=10&offset=" +
    page * 10 +
    "&filter=" +
    encodeURIComponent(filter);
  const [direction, turn] = useState("");
  const { data = [], isFetching } = useQuery({
    queryKey: [url],
    queryFn: () => api<Row[]>(url),
  });
  return (
    <details>
      <summary>Find {f.from.join(", ")}</summary>
      <input
        placeholder="Search parent records"
        value={filter}
        onChange={(e) => {
          turn("");
          set(e.target.value);
          go(0);
        }}
      />
      {data.map((r, i) => (
        <button
          type="button"
          key={i}
          onClick={() =>
            choose(Object.fromEntries(f.from.map((n, j) => [n, r[f.to[j]]])))
          }
        >
          {Object.values(r).join(" · ")}
        </button>
      ))}
      <div className="line">
        <button
          type="button"
          disabled={!page || isFetching}
          aria-busy={isFetching && direction === "prev"}
          onClick={() => {
            turn("prev");
            go(page - 1);
          }}
        >
          Previous
        </button>
        <button
          type="button"
          disabled={isFetching || data.length < 10}
          aria-busy={isFetching && direction === "next"}
          onClick={() => {
            turn("next");
            go(page + 1);
          }}
        >
          Next
        </button>
      </div>
    </details>
  );
}
const field = {
  name: "",
  type: "integer",
  auto: false,
  pk: false,
  unique: false,
  required: false,
  initial: "",
};
export function Editor({
  task,
  close,
  base,
  cat,
  t,
  done,
}: {
  task: string;
  close: () => void;
  base: string;
  cat: Catalog;
  t: Table;
  done: () => void;
}) {
  const [cols, set] = useState([
      { ...field, type: columnTypes(cat.dialect)[0], name: "id", pk: true },
    ]),
    [values, edit] = useState<Row>({}),
    [parent, select] = useState(t?.id);
  const [pairs, map] = useState([{ from: "", to: "" }]);
  const options = (t: Table) => [
    <option key="" value="">
      Column
    </option>,
    ...t.columns.map((c) => <option key={c.name}>{c.name}</option>),
  ];
  const [saving, save] = useState(false);
  return (
    <Modal title={task} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (saving) return;
          const data = Object.fromEntries(new FormData(e.currentTarget));
          save(true);
          try {
            if (task === "Create table")
              await api(base + "/tables", { name: data.name, columns: cols });
            if (task === "Add records")
              await api(base + "/tables/" + t.id + "/rows", values);
            if (task === "Add relationship")
              await api(base + "/relationships", {
                child: t.id,
                parent,
                from: pairs.map((p) => p.from),
                to: pairs.map((p) => p.to),
                action: data.action,
                onUpdate: data.onUpdate,
                deferred: !!data.deferred,
              });
            done();
          } catch (e) {
            fail(e);
          } finally {
            save(false);
          }
        }}
      >
        {task === "Create table" ? (
          <>
            <label>
              Table name
              <input name="name" required />
            </label>
            {cat.dialect === "SQLite" && (
              <small>
                Leave a single INTEGER primary key without a default to generate
                IDs automatically.
              </small>
            )}
            <div className="gridbox designer">
              <table>
                <thead>
                  <tr>
                    {[
                      "Column name",
                      "Type",
                      "Primary key",
                      "Required",
                      "Unique",
                      "Default",
                      "",
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {cols.map((c, i) => {
                    function update(v: Partial<typeof field>) {
                      set(cols.map((x, j) => (i === j ? { ...x, ...v } : x)));
                    }
                    return (
                      <tr key={i}>
                        <td>
                          <input
                            aria-label={"Column name " + (i + 1)}
                            placeholder="Column name"
                            required
                            value={c.name}
                            onChange={(e) => update({ name: e.target.value })}
                          />
                        </td>
                        <td>
                          <select
                            aria-label={"Type " + (i + 1)}
                            value={c.type}
                            onChange={(e) =>
                              update({ type: e.target.value, auto: false })
                            }
                          >
                            {columnTypes(cat.dialect).map((v) => (
                              <option key={v}>{v}</option>
                            ))}
                          </select>
                        </td>
                        {(["pk", "required", "unique"] as const).map((k) => (
                          <td key={k}>
                            <input
                              type="checkbox"
                              aria-label={
                                (k === "pk" ? "Primary key" : k) + " " + (i + 1)
                              }
                              checked={c[k]}
                              onChange={() =>
                                update({
                                  [k]: !c[k],
                                  ...(k === "pk" ? { auto: false } : {}),
                                })
                              }
                            />
                          </td>
                        ))}
                        <td>
                          {cat.dialect === "MySQL" &&
                            c.pk &&
                            ["int", "bigint"].includes(c.type) && (
                              <label>
                                <input
                                  type="checkbox"
                                  checked={c.auto}
                                  onChange={(e) =>
                                    update({
                                      auto: e.target.checked,
                                      initial: "",
                                    })
                                  }
                                />
                                Auto increment
                              </label>
                            )}
                          <input
                            disabled={c.auto}
                            aria-label={"Default " + (i + 1)}
                            placeholder="Optional"
                            value={c.initial}
                            onChange={(e) =>
                              update({ initial: e.target.value })
                            }
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            disabled={cols.length === 1}
                            aria-label={"Remove column " + (i + 1)}
                            onClick={() => set(cols.filter((_, j) => j !== i))}
                          >
                            <X />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="line">
              <button
                type="button"
                disabled={cols.length >= 100}
                onClick={() =>
                  set([
                    ...cols,
                    { ...field, type: columnTypes(cat.dialect)[0] },
                  ])
                }
              >
                <Plus />
                Column
              </button>
              <small>Select at least one primary key.</small>
            </div>
          </>
        ) : task === "Add records" ? (
          <>
            <p>
              {t.name} · Blank fields use database defaults. Clear an entered
              value for NULL.
            </p>
            {cat.relationships
              .filter((f) => f.child === t.id)
              .map((f) => (
                <Lookup
                  key={f.id}
                  f={f}
                  base={base}
                  choose={(r) => edit({ ...values, ...r })}
                />
              ))}
            {t.columns.map((c) => (
              <label key={c.name}>
                {c.name} · {typeLabel(c.type, cat.dialect)}
                <input
                  required={c.required && !c.initial}
                  value={values[c.name] ?? ""}
                  onChange={(e) =>
                    edit({ ...values, [c.name]: e.target.value || null })
                  }
                />
              </label>
            ))}
          </>
        ) : (
          <>
            <label>
              Reference from {t.name} to
              <select
                value={parent}
                onChange={(e) => {
                  select(e.target.value);
                  map([{ from: "", to: "" }]);
                }}
              >
                {Object.values(cat.tables).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            {pairs.map((p, i) => (
              <div className="line" key={i}>
                {(["from", "to"] as const).map((k) => (
                  <select
                    key={k}
                    required
                    value={p[k]}
                    onChange={(e) =>
                      map(
                        pairs.map((v, j) =>
                          i === j ? { ...v, [k]: e.target.value } : v,
                        ),
                      )
                    }
                  >
                    {options(k === "from" ? t : cat.tables[parent])}
                  </select>
                ))}
              </div>
            ))}
            <button
              type="button"
              onClick={() => map([...pairs, { from: "", to: "" }])}
            >
              Add column pair
            </button>
            {["action", "onUpdate"].map((n) => (
              <label key={n}>
                {n === "action" ? "On delete" : "On update"}
                <select name={n} defaultValue="NO ACTION">
                  {dialectActions(cat.dialect).map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
              </label>
            ))}
            {cat.dialect !== "MySQL" && (
              <label>
                <input type="checkbox" name="deferred" />
                Initially deferred
              </label>
            )}
          </>
        )}
        <button className="primary" disabled={saving} aria-busy={saving}>
          {task}
        </button>
      </form>
    </Modal>
  );
}
