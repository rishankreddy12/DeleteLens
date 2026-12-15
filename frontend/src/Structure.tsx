import { useEffect, useRef, useState } from "react";
import {
  dialectActions,
  quoteFor,
  columnTypes,
  type Dialect,
  typeLabel,
  api,
  type Catalog,
  type Table,
} from "./model";
import { Modal } from "./Editors";
import { SquareTerminal, TriangleAlert, SlidersHorizontal } from "lucide-react";

const choices = {
  addColumn: "Add column",
  renameColumn: "Rename column",
  type: "Change data type",
  required: "Change required status",
  default: "Change default",
  primary: "Change primary key",
  rules: "Edit foreign key rules",
  dropLink: "Remove relationship",
  renameTable: "Rename table",
  dropColumn: "Remove column",
  dropTable: "Remove table",
};
type Review = {
  message: string;
  confirm: string;
  count: string;
  applied: boolean;
};
function example(
  dialect: Dialect | undefined,
  table: string,
  operation: string,
  column: string,
  fk?: string,
  form?: FormData,
) {
  const quote = quoteFor(dialect);
  const prefix = "ALTER TABLE " + quote(table) + "\n  ";
  const name = quote(String(form?.get("name") || "new_column"));
  const type = String(form?.get("type") || "text");
  const value = String(form?.get("initial") || "");
  const literal = "'" + value.replaceAll("'", "''") + "'";
  const col = quote(column);
  switch (operation) {
    case "primary":
    case "rules":
      return "";
    case "renameTable":
      return (
        prefix +
        "RENAME TO " +
        (form?.get("name") ? name : quote("new_table")) +
        ";"
      );
    case "renameColumn":
      return prefix + "RENAME COLUMN " + col + " TO " + name + ";";
    case "type":
      if (dialect === "MySQL")
        return prefix + "MODIFY COLUMN " + col + " " + type + ";";
      return prefix + "ALTER COLUMN " + col + " TYPE " + type + ";";
    case "required":
      if (dialect === "MySQL") return "";
      return (
        prefix +
        "ALTER COLUMN " +
        col +
        (form?.has("required") ? " SET" : " DROP") +
        " NOT NULL;"
      );
    case "default":
      return (
        prefix +
        "ALTER COLUMN " +
        col +
        (value ? " SET DEFAULT " + literal : " DROP DEFAULT") +
        ";"
      );
    case "dropLink":
      return (
        prefix +
        (dialect === "MySQL" ? "DROP FOREIGN KEY " : "DROP CONSTRAINT ") +
        quote(fk || "constraint_name") +
        ";"
      );
    case "dropColumn":
      return prefix + "DROP COLUMN " + col + ";";
    case "dropTable":
      return "DROP TABLE " + quote(table) + ";";
    default:
      return (
        prefix +
        "ADD COLUMN " +
        name +
        " " +
        type +
        (value ? " DEFAULT " + literal : "") +
        (form?.has("required") ? " NOT NULL" : "") +
        (form?.has("unique") ? " UNIQUE" : "") +
        ";"
      );
  }
}

export function differences(old: Catalog, next: Catalog) {
  const changes: string[] = [];
  for (const t of Object.values(old.tables))
    if (!next.tables[t.id])
      changes.push("Removed table " + t.schema + "." + t.name);
  for (const t of Object.values(next.tables)) {
    const before = old.tables[t.id];
    if (!before) {
      changes.push("Added table " + t.schema + "." + t.name);
      continue;
    }
    if (before.name !== t.name || before.schema !== t.schema)
      changes.push(
        before.schema + "." + before.name + " → " + t.schema + "." + t.name,
      );
    const prev = new Map(before.columns.map((c) => [c.name, c]));
    for (const col of t.columns) {
      if (!prev.has(col.name)) changes.push("Added " + t.name + "." + col.name);
      else if (JSON.stringify(prev.get(col.name)) !== JSON.stringify(col))
        changes.push("Changed " + t.name + "." + col.name);
      prev.delete(col.name);
    }
    for (const name of prev.keys())
      changes.push("Removed " + t.name + "." + name);
    if (JSON.stringify(before.pk) !== JSON.stringify(t.pk))
      changes.push("Primary key changed on " + t.name);
  }
  const fks = new Map(old.relationships.map((f) => [f.id, f]));
  for (const f of next.relationships) {
    if (JSON.stringify(fks.get(f.id)) !== JSON.stringify(f))
      changes.push(
        (fks.has(f.id) ? "Changed" : "Added") + " relationship " + f.name,
      );
    fks.delete(f.id);
  }
  for (const f of fks.values()) changes.push("Removed relationship " + f.name);
  return changes;
}

export default function Structure({
  base,
  cat,
  table,
  close,
  done,
}: {
  base: string;
  cat: Catalog;
  table: Table;
  close: () => void;
  done: (id: string, message: string) => void;
}) {
  const [id, select] = useState(table.id),
    [operation, choose] = useState("addColumn");
  const t = cat.tables[id];
  const refs = cat.relationships.filter((f) => f.child === t.id);
  const [busy, setBusy] = useState(false),
    [error, warn] = useState(""),
    [review, setReview] = useState<Review>(),
    [confirmation, confirm] = useState("");
  const [fkId, pick] = useState(""),
    fk = refs.find((f) => f.id === fkId) ?? refs[0];
  const [field, setField] = useState("");
  const [sqlMode, useSQL] = useState(false);
  const [sql, write] = useState("");
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (review || error) controls.current?.scrollIntoView({ block: "nearest" });
  }, [review, error]);
  const col = t.columns.find((c) => c.name === field) ?? t.columns[0];
  function reset() {
    setReview(undefined);
    warn("");
    confirm("");
  }
  const link = ["rules", "dropLink"].includes(operation);
  const useCol = [
    "renameColumn",
    "type",
    "required",
    "default",
    "dropColumn",
  ].includes(operation);
  return (
    <Modal title="Edit structure" pending={busy} close={close}>
      <form
        className="structure"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const data = new FormData(e.currentTarget);
          const payload = {
            ...(sqlMode
              ? { operation: "sql", sql }
              : {
                  ...Object.fromEntries(data),
                  operation,
                  required: data.has("required"),
                  unique: data.has("unique"),
                  keys: data.getAll("keys"),
                }),
            tableId: id,
            fingerprint: cat.fingerprint,
            confirm: confirmation,
            count: review?.count,
            apply: !!review,
          };
          setBusy(true);
          warn("");
          try {
            const response = await api<Review>(
              base + "/schema/change",
              payload,
            );
            if (response.applied) done(id, response.message);
            else setReview(response);
          } catch (err) {
            reset();
            warn(
              err instanceof Error ? err.message : "Could not validate change.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="structureMode">
          <div>
            <strong>
              {cat.dialect && cat.dialect !== "PostgreSQL"
                ? cat.dialect + " · "
                : ""}
              {sqlMode ? "SQL structure editor" : "Use SQL for this change"}
            </strong>
            <small>
              {sqlMode
                ? "Review one statement for the selected table."
                : "Write a statement or continue with the form."}
            </small>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              if (
                !sqlMode &&
                !sql &&
                !(
                  cat.dialect === "SQLite" &&
                  ["type", "default", "required", "dropLink"].includes(
                    operation,
                  )
                )
              )
                write(
                  example(
                    cat.dialect,
                    t.name,
                    operation,
                    col.name,
                    fk?.name,
                    new FormData(e.currentTarget.form!),
                  ),
                );
              useSQL(!sqlMode);
              reset();
            }}
          >
            {sqlMode ? (
              <>
                <SlidersHorizontal />
                Use form
              </>
            ) : (
              <>
                <SquareTerminal />
                Use SQL
              </>
            )}
          </button>
        </div>
        <fieldset disabled={busy} onChange={reset}>
          <label>
            Table
            <select
              value={id}
              onChange={(e) => {
                select(e.target.value);
                choose("addColumn");
                pick("");
                setField("");
                write("");
              }}
            >
              {Object.values(cat.tables).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <div className="gridbox">
            <table>
              <thead>
                <tr>
                  <th>Column</th>
                  <th>Type</th>
                  <th>Constraint</th>
                  <th>Default</th>
                </tr>
              </thead>
              <tbody>
                {t.columns.map((c) => (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td>{typeLabel(c.type, cat.dialect)}</td>
                    <td>
                      {t.pk.includes(c.name)
                        ? "Primary key"
                        : c.required
                          ? "Required"
                          : "Optional"}
                    </td>
                    <td>{c.identity ? "Auto ID" : (c.initial ?? "—")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sqlMode && (
            <>
              <label>
                Structure SQL
                <textarea
                  placeholder={example(
                    cat.dialect,
                    t.name,
                    "addColumn",
                    col.name,
                  )}
                  autoFocus
                  required
                  spellCheck={false}
                  maxLength={64000}
                  value={sql}
                  onChange={(e) => {
                    write(e.target.value);
                    reset();
                  }}
                  rows={3}
                />
              </label>
              <div className="sqlExamples">
                <select
                  aria-label="Load SQL template"
                  value=""
                  onChange={(e) => {
                    write(
                      example(
                        cat.dialect,
                        t.name,
                        e.target.value,
                        col.name,
                        fk?.name,
                      ),
                    );
                    reset();
                  }}
                >
                  <option disabled value="">
                    Load SQL template…
                  </option>
                  {Object.entries(choices)
                    .filter(
                      ([key]) =>
                        !(
                          cat.dialect === "SQLite" &&
                          ["type", "default", "required", "dropLink"].includes(
                            key,
                          )
                        ) &&
                        !(cat.dialect === "MySQL" && key === "required") &&
                        !["primary", "rules"].includes(key) &&
                        (key !== "dropLink" || fk),
                    )
                    .map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                </select>
                <small>
                  Use the form to replace primary keys or edit foreign key
                  rules.
                </small>
              </div>
            </>
          )}
          <fieldset
            disabled={sqlMode}
            hidden={sqlMode}
            className="structureForm"
            onChange={() => write("")}
          >
            <label>
              Change
              <select
                value={operation}
                onChange={(e) => {
                  choose(e.target.value);
                  write("");
                }}
              >
                {Object.entries(choices).map(([key, label]) => (
                  <option
                    key={key}
                    value={key}
                    disabled={
                      !refs.length && ["rules", "dropLink"].includes(key)
                    }
                  >
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="structureFields" key={id + operation}>
              {useCol && (
                <label>
                  Column
                  <select
                    name="column"
                    value={col.name}
                    onChange={(e) => setField(e.target.value)}
                  >
                    {t.columns.map((c) => (
                      <option key={c.name}>{c.name}</option>
                    ))}
                  </select>
                </label>
              )}
              {["renameTable", "addColumn", "renameColumn"].includes(
                operation,
              ) && (
                <label>
                  New name
                  <input
                    required
                    name="name"
                    maxLength={63}
                    pattern="[a-zA-Z_][a-zA-Z0-9_]*"
                    placeholder="Use letters, digits and underscores"
                  />
                </label>
              )}
              {["type", "addColumn"].includes(operation) && (
                <label>
                  Data type
                  <select name="type" defaultValue="text">
                    {columnTypes(cat.dialect).map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
              )}
              {["default", "addColumn"].includes(operation) && (
                <label>
                  Default value
                  <input
                    name="initial"
                    maxLength={500}
                    placeholder={
                      operation === "default"
                        ? "Blank removes the current default"
                        : "Optional literal value"
                    }
                  />
                </label>
              )}
              {["required", "addColumn"].includes(operation) && (
                <label className="tick">
                  <input
                    type="checkbox"
                    key={col.name}
                    name="required"
                    defaultChecked={operation === "required" && col.required}
                  />
                  Required
                </label>
              )}
              {operation === "addColumn" && (
                <label className="tick">
                  <input type="checkbox" name="unique" />
                  Unique
                </label>
              )}
              {operation === "primary" && (
                <>
                  <small>
                    Select key columns in table order. Existing values must be
                    unique and non-null.
                  </small>
                  {t.columns.map((c) => (
                    <label className="tick" key={c.name}>
                      <input
                        type="checkbox"
                        name="keys"
                        value={c.name}
                        defaultChecked={t.pk.includes(c.name)}
                      />
                      {c.name}
                    </label>
                  ))}
                </>
              )}
              {link && fk && (
                <>
                  <label>
                    Relationship
                    <select
                      name="fk"
                      value={fk.id}
                      onChange={(e) => pick(e.target.value)}
                    >
                      {refs.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.from.join(", ")} → {cat.tables[f.parent].name}.
                          {f.to.join(", ")}
                        </option>
                      ))}
                    </select>
                  </label>
                  {operation === "rules" && (
                    <div key={fk.id} className="structureFields">
                      {(["action", "onUpdate"] as const).map((key) => (
                        <label key={key}>
                          {key === "action" ? "On delete" : "On update"}
                          <select name={key} defaultValue={fk[key]}>
                            {dialectActions(cat.dialect).map((a) => (
                              <option key={a}>{a}</option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </fieldset>
        </fieldset>
        <div className="structureCaution">
          <TriangleAlert aria-label="Warning" />
          <div>
            <strong>
              {review
                ? "Applying this change will modify the database structure."
                : "This change may affect existing records and relationships."}
            </strong>
            <p>
              {review
                ? "Check the details below. Removed data cannot be restored here."
                : "Review tests the change without saving it. Nothing is saved until you apply it."}
            </p>
          </div>
        </div>
        {error && (
          <div role="alert" className="warning">
            {error}
          </div>
        )}
        {review && (
          <div className={review.confirm ? "warning" : "box"} role="status">
            <strong>{review.message}</strong>
            <div>
              {review.count} existing rows · Validation passed · No changes
              saved yet
            </div>
            {review.confirm && (
              <label>
                Type <b>{review.confirm}</b> to confirm
                <input
                  aria-label="Confirm change"
                  value={confirmation}
                  autoComplete="off"
                  onChange={(e) => confirm(e.target.value)}
                />
              </label>
            )}
          </div>
        )}
        <div className="line" ref={controls}>
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={
              busy ||
              (sqlMode && !sql.trim()) ||
              (!!review?.confirm && confirmation !== review.confirm)
            }
            aria-busy={busy}
          >
            {review ? "Apply change" : "Review change"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
