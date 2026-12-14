import { useState } from "react";
import { SquareTerminal } from "lucide-react";
import Graph from "./Graph";
import { type Row, type Link } from "./model";

export type QueryReport = {
  operation: string;
  target: string;
  root: string;
  matched: number;
  blocked: string | null;
  links: Link[];
  tables: {
    id: string;
    name: string;
    count: number;
    updated: number;
    removed: number;
    samples: { before: Row; after: Row | null }[];
  }[];
};
export default function QueryImpact({
  report: r,
  sql,
  edit,
}: {
  report: QueryReport;
  sql: string;
  edit: () => void;
}) {
  const [selected, select] = useState(r.root);
  const current = r.tables.find((t) => t.id === selected) ?? r.tables[0];
  const updated = r.tables.reduce((n, t) => n + t.updated, 0);
  const removed = r.tables.reduce((n, t) => n + t.removed, 0);
  const items = [
    {
      id: "query",
      title: r.operation,
      detail: r.blocked ? "Blocked" : r.matched + " rows targeted",
      action: "ROOT",
    },
    ...r.tables.map((t) => ({
      id: t.id,
      title: t.name,
      action: r.blocked
        ? "CHECK"
        : t.removed
          ? "DELETE"
          : t.updated
            ? "UPDATE"
            : "GROUP",
      detail: r.blocked
        ? "Constraint check"
        : t.count
          ? t.updated + " updated · " + t.removed + " removed"
          : "0 rows changed",
    })),
  ];
  const links = [
    {
      source: "query",
      target: r.root,
      constraint: "",
      action: r.blocked ? "BLOCKED" : r.operation,
    },
    ...r.links,
  ];
  const show = (v: string | null) =>
    v === null ? <em>NULL</em> : v === "" ? '""' : v;
  return (
    <div className="queryImpact">
      <div className="line">
        <h2>{r.operation} impact</h2>
        <button onClick={edit}>
          <SquareTerminal />
          Edit query
        </button>
      </div>
      <pre>{sql}</pre>
      <div className="line" role="status">
        <strong>
          {r.blocked ? "Blocked" : updated + removed + " rows affected"}
        </strong>
        <span>{updated} updated</span>
        <span>{removed} removed</span>
        <span>Preview only · Original data unchanged</span>
      </div>
      {r.blocked && (
        <p className="warning">{r.blocked} No changes would commit.</p>
      )}
      <p>
        <b className="redEdge">⟶</b> Red arrows trace the query and affected
        relationships. Select a table to inspect its rows.
      </p>
      <Graph
        impact
        items={items}
        links={links}
        onPick={(id) => select(id === "query" ? r.root : id)}
      />
      <div className="line">
        <h3>{current.name} · Row changes</h3>
        {r.tables.map((t) => (
          <button
            key={t.id}
            aria-pressed={current === t}
            className={current === t ? "active" : ""}
            onClick={() => select(t.id)}
          >
            {t.name} ({t.count})
          </button>
        ))}
      </div>
      {current.count > current.samples.length && (
        <p>
          Showing the first {current.samples.length} of {current.count} affected
          rows.
        </p>
      )}
      {current.samples.length ? (
        <div className="gridbox">
          <table>
            <thead>
              <tr>
                <th>Change</th>
                {Object.keys(current.samples[0].before).map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {current.samples.map(({ before, after }, i) => (
                <tr key={i}>
                  <td>
                    {after
                      ? "UPDATE"
                      : r.operation === "TRUNCATE"
                        ? "TRUNCATE"
                        : "DELETE"}
                  </td>
                  {Object.entries(before).map(([k, v]) => (
                    <td key={k}>
                      {after && after[k] === v ? (
                        show(v)
                      ) : (
                        <>
                          <del>{show(v)}</del>
                          {after && (
                            <>
                              {" "}
                              → <strong>{show(after[k])}</strong>
                            </>
                          )}
                        </>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No rows would change in this table.</p>
      )}
    </div>
  );
}
