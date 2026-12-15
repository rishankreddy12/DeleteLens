import { useRef, useState } from "react";
import { Play, Plus, X, Table2 } from "lucide-react";
import {
  api,
  type Table,
  type Dialect,
  quoteFor,
  columnTypes,
  typeLabel,
} from "./model";
import type { QueryReport } from "./QueryImpact";
import { Modal } from "./Editors";

type Output = { message: string; cols?: string[]; rows?: (string | null)[][] };
type Reply = {
  impact?: QueryReport;
  results: Output[];
  table: string;
  changed: boolean;
};
type Props = {
  dialect?: Dialect;
  native?: boolean;
  initial: string;
  preview: (r: QueryReport, sql: string) => void;
  grid: boolean;
  t?: Table;
  base: string;
  close: () => void;
  updated: (name: string) => Promise<void>;
};

export default function Worksheet({
  dialect = "PostgreSQL",
  native,
  initial,
  preview,
  grid,
  t,
  base,
  close,
  updated,
}: Props) {
  const [busy, setBusy] = useState(false),
    [error, warn] = useState(""),
    [out, report] = useState<Output[]>([]);
  const [sql, write] = useState(initial);
  const isImpact = /^(?:\s|--[^\n]*\n)*(?:delete|update|truncate)\b/i.test(sql);
  const input = useRef<HTMLTextAreaElement>(null);
  const cols = t?.columns.map((c) => c.name) ?? [];
  const blank = (): string[] => cols.map(() => "");
  const [rows, setRows] = useState<string[][]>(() => [
    blank(),
    blank(),
    blank(),
  ]);
  const filled = rows.filter((row) => row.some((v) => v !== ""));
  const quoted = quoteFor(dialect);
  function template(text: string) {
    write((s) => s + (s.trim() ? "\n\n" : "") + text);
    input.current?.focus();
  }
  function place(i: number, j: number, values: string[][]) {
    if (
      values.length + i > 500 ||
      values.some((row) => row.length + j > cols.length)
    ) {
      warn("Paste up to 500 rows within the visible columns.");
      return;
    }
    warn("");
    const next = rows.map((row) => row.slice());
    values.forEach((fields, r) => {
      const row = (next[i + r] ??= blank());
      fields.forEach((value, c) => (row[j + c] = value));
    });
    setRows(next);
  }
  async function run() {
    if (busy || (grid ? !filled.length : !sql.trim())) return;
    setBusy(true);
    warn("");
    report([]);
    try {
      const payload = grid
        ? {
            name: t?.name,
            columns: cols,
            rows: filled.map((row) => row.map((v) => (v === "\\N" ? null : v))),
          }
        : { sql };
      if (new TextEncoder().encode(JSON.stringify(payload)).length > 524288)
        throw Error("Batch exceeds 512 KB. Split it into smaller parts.");
      const result = await api<Reply>(base + "/worksheet", payload);
      if (result.impact) {
        preview(result.impact, sql);
        return;
      }
      report(result.results);
      if (grid) setRows([blank(), blank(), blank()]);
      if (result.changed) await updated(result.table);
    } catch (e) {
      warn(e instanceof Error ? e.message : "Could not complete the request.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={grid ? "Add records · " + t?.name : "SQL editor"}
      close={close}
      pending={busy}
    >
      <div className="worksheet">
        <fieldset disabled={busy}>
          {grid ? (
            <>
              <p>
                Type below or paste tab-separated cells from a spreadsheet. Skip
                the header row. Blank cells use defaults, <code>\N</code> means
                NULL. Empty rows are skipped.
              </p>
              <div className="gridbox sheet">
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      {t?.columns.map((c) => (
                        <th key={c.name}>
                          {c.name}
                          {c.required && !c.initial && !c.identity ? " *" : ""}
                          <small>
                            {typeLabel(c.type, dialect)}
                            {c.identity ? " · Auto ID" : ""}
                          </small>
                        </th>
                      ))}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr key={i}>
                        <td>{i + 1}</td>
                        {row.map((v, j) => (
                          <td key={j}>
                            <input
                              aria-label={cols[j] + " row " + (i + 1)}
                              placeholder={
                                t?.columns[j].identity ? "Auto" : undefined
                              }
                              value={v}
                              autoFocus={!i && !j}
                              onChange={(e) => place(i, j, [[e.target.value]])}
                              onPaste={(e) => {
                                const data = e.clipboardData
                                  .getData("text/plain")
                                  .replace(/\r\n?/g, "\n")
                                  .replace(/\n$/, "");
                                if (!/[\t\n]/.test(data)) return;
                                e.preventDefault();
                                place(
                                  i,
                                  j,
                                  data
                                    .split("\n")
                                    .map((line) => line.split("\t")),
                                );
                              }}
                            />
                          </td>
                        ))}
                        <td>
                          <button
                            aria-label={"Remove row " + (i + 1)}
                            onClick={() =>
                              setRows(
                                rows.length === 1
                                  ? [blank()]
                                  : rows.filter((_, k) => k !== i),
                              )
                            }
                          >
                            <X />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="line">
                <button
                  disabled={rows.length >= 500}
                  onClick={() => setRows([...rows, blank()])}
                >
                  <Plus /> Add row
                </button>
                <small>{filled.length} of 500 rows ready</small>
              </div>
            </>
          ) : (
            <>
              <p>
                <strong>
                  {dialect}
                  {dialect !== "PostgreSQL"
                    ? native
                      ? " · Native"
                      : " compatibility"
                    : ""}
                </strong>{" "}
                · CREATE and INSERT save changes. Preview{" "}
                {dialect === "SQLite"
                  ? "UPDATE or DELETE"
                  : "UPDATE, DELETE or TRUNCATE"}{" "}
                without changing data.
                {!native &&
                  dialect !== "PostgreSQL" &&
                  " Supported SQL runs on PostgreSQL."}
              </p>
              <div className="line">
                <small>Append template</small>
                {native && (
                  <button
                    disabled={!!sql.trim()}
                    onClick={() =>
                      template(
                        dialect === "MySQL"
                          ? "SELECT VERSION();"
                          : "SELECT sqlite_version();",
                      )
                    }
                  >
                    Engine version
                  </button>
                )}
                <button
                  onClick={() =>
                    template(
                      dialect === "MySQL"
                        ? "CREATE TABLE `new_table` (\n  id INT AUTO_INCREMENT PRIMARY KEY,\n  name VARCHAR(100) NOT NULL\n);"
                        : dialect === "SQLite"
                          ? "CREATE TABLE new_table (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  name TEXT NOT NULL\n);"
                          : "CREATE TABLE new_table (\n  id integer PRIMARY KEY,\n  name text NOT NULL\n);",
                    )
                  }
                >
                  <Table2 /> Create table
                </button>
                <button
                  onClick={() =>
                    template(
                      t
                        ? "INSERT INTO " +
                            quoted(t.name) +
                            " (" +
                            cols.map(quoted).join(", ") +
                            ")\nVALUES (" +
                            cols.map(() => "DEFAULT").join(", ") +
                            ");"
                        : "INSERT INTO new_table (id, name)\nVALUES (1, 'First'), (2, 'Second');",
                    )
                  }
                >
                  Bulk insert
                </button>
                <button
                  onClick={() =>
                    template(
                      "SELECT * FROM " +
                        (t ? quoted(t.name) : "new_table") +
                        " LIMIT 50;",
                    )
                  }
                >
                  Select rows
                </button>
              </div>
              {t && (
                <div className="line">
                  <small>Preview impact</small>
                  {(dialect === "SQLite"
                    ? ["UPDATE", "DELETE", "Delete all"]
                    : ["UPDATE", "DELETE", "TRUNCATE"]
                  ).map((op) => (
                    <button
                      key={op}
                      disabled={!!sql.trim()}
                      title={
                        sql.trim()
                          ? "Clear the editor before choosing a template"
                          : op
                      }
                      onClick={() => {
                        const name = quoted(t.name),
                          key = quoted(t.pk[0] || cols[0]);
                        const field = quoted(
                          cols.find((c) => !t.pk.includes(c)) || cols[0],
                        );
                        template(
                          op === "Delete all"
                            ? "DELETE FROM " + name + ";"
                            : op === "TRUNCATE"
                              ? "TRUNCATE TABLE " + name + ";"
                              : (op === "UPDATE"
                                  ? "UPDATE " +
                                    name +
                                    " SET " +
                                    field +
                                    " = 'value'"
                                  : "DELETE FROM " + name) +
                                " WHERE " +
                                key +
                                " = 1;",
                        );
                      }}
                    >
                      {op}
                    </button>
                  ))}
                </div>
              )}
              <textarea
                ref={input}
                aria-label="Sandbox SQL"
                autoFocus
                spellCheck={false}
                maxLength={64000}
                placeholder="Write a query or choose a template above"
                value={sql}
                onChange={(e) => write(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void run();
                  }
                }}
              />
              <details>
                <summary>Supported SQL</summary>
                <p>
                  Use unqualified table names. CREATE TABLE requires a primary
                  key. Types include {columnTypes(dialect).join(", ")}.{" "}
                  {dialect === "MySQL"
                    ? "Quote identifiers with backticks. Use AUTO_INCREMENT on an integer primary key."
                    : dialect === "SQLite"
                      ? "INTEGER PRIMARY KEY generates IDs automatically."
                      : ""}{" "}
                  Use REFERENCES for foreign keys. INSERT accepts up to 500 rows
                  of literal values or DEFAULT. SELECT supports columns or *,
                  WHERE column = value, ORDER BY one column and LIMIT up to 100.
                  UPDATE accepts literal assignments. UPDATE and DELETE accept
                  an optional WHERE column = value.{" "}
                  {dialect === "PostgreSQL"
                    ? "TRUNCATE supports CASCADE."
                    : dialect === "SQLite"
                      ? "Use DELETE FROM without WHERE to preview all rows."
                      : "TRUNCATE is blocked when another table references the target."}{" "}
                  These operations preview one statement at a time on temporary
                  copies. Other SQL is disabled.
                </p>
              </details>
            </>
          )}
        </fieldset>
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
        <div className="line">
          <small>
            {grid
              ? "* Required · All rows save together"
              : "Ctrl / ⌘ + Enter · Runs the entire editor"}
          </small>
          <button
            className="primary"
            aria-busy={busy}
            disabled={busy || (grid ? !filled.length : !sql.trim())}
            onClick={run}
          >
            {grid ? (
              <>
                <Plus />
                Insert records
              </>
            ) : (
              <>
                <Play />
                {isImpact ? "Preview impact" : "Run SQL"}
              </>
            )}
          </button>
        </div>
        <div role="status">
          {out.map((r, k) => (
            <div key={k} className="sheetResult">
              <strong>{r.message}</strong>
              {r.cols && (
                <div className="gridbox">
                  <table>
                    <thead>
                      <tr>
                        {r.cols.map((n) => (
                          <th key={n}>{n}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {r.rows?.map((row, i) => (
                        <tr key={i}>
                          {row.map((v, j) => (
                            <td key={j}>{v ?? <em>NULL</em>}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
