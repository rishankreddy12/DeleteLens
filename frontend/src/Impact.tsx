import { useState } from "react";
import { Download, GitCompare, Bookmark } from "lucide-react";
import {
  dialectActions,
  displayDate,
  label,
  paths,
  api,
  fail,
  type Catalog,
  type Result,
  type Preview,
  type Report,
} from "./model";
import Graph from "./Graph";
function Summary({ report, title }: { report: Report; title: string }) {
  const s = report.summary,
    blocked = report.status === "BLOCKED",
    done = report.status === "COMPLETE_WITHIN_SUPPORTED_MODEL";
  const restrictions = new Map<string, string[]>();
  const messages: string[] = [];
  for (const blocker of report.blockers) {
    const match = /^(.+?) · (.+?) (\{.*\}) · (RESTRICT|NO ACTION)$/.exec(
      blocker,
    );
    if (!match) {
      messages.push(blocker);
      continue;
    }
    try {
      const heading = match[2] + " · " + match[4] + " · " + match[1];
      const keys = restrictions.get(heading) ?? [];
      keys.push(label(JSON.parse(match[3])));
      restrictions.set(heading, keys);
    } catch {
      messages.push(blocker);
    }
  }
  return (
    <article className="summary">
      <div className="line">
        <b>{title}</b>
        <span className={done ? "tag" : "warn"}>
          {done ? "Within supported model" : report.status}
        </span>
      </div>
      <div className="metrics">
        {Object.entries({
          Deletes: blocked ? 0 : s.totalDeletes,
          Updates: blocked ? 0 : s.updatedRows,
          Tables: blocked ? 0 : s.affectedTables,
          "Blocking rules": s.blockingConstraints,
        }).map(([k, v]) => (
          <div key={k}>
            <strong>{v}</strong>
            {k}
          </div>
        ))}
      </div>
      {blocked ? (
        <p>
          The database would reject the entire deletion. The diagram shows{" "}
          {s.directDeletes} selected and {s.cascadeDeletes} potential cascading
          deletions. No rows would change.
        </p>
      ) : (
        <small>
          {s.directDeletes} direct + {s.cascadeDeletes} cascading ·{" "}
          {done ? "Predicted effects" : "Potential effects only"}
        </small>
      )}
      {[...restrictions].map(([heading, keys]) => (
        <div key={heading} className="warning ruleNotice">
          <strong>
            {keys.length === 1
              ? "1 record references"
              : keys.length + " records reference"}{" "}
            a row marked for deletion.
          </strong>
          <div>{heading}</div>
          <div>{keys.join(" · ")}</div>
        </div>
      ))}
      {[
        ...messages,
        ...report.warnings.filter((x) => !x.startsWith("No supporting index")),
      ].map((x) => (
        <p key={x} className="warning">
          {x}
        </p>
      ))}
    </article>
  );
}
export default function Impact({
  result,
  cat,
  base,
  run,
  analyzing,
  blocked,
}: {
  result: Result;
  cat: Catalog;
  base: string;
  run: (p: Preview) => void;
  analyzing: boolean;
  blocked: boolean;
}) {
  const [saving, save] = useState(false);
  const [rules, set] = useState<Record<string, string>>(
      result.request.overrides,
    ),
    [alt, toggle] = useState(!!result.alternative),
    [focus, pick] = useState(""),
    [filter, change] = useState(""),
    [group, groupBy] = useState(result.baseline.effects.length > 15);
  const [page, go] = useState(0);
  const data = alt && result.alternative ? result.alternative : result.baseline;
  const effects = data.effects.filter(
    (e) => !filter || filter === e.action || filter === e.table,
  );
  const current = effects.find((x) => x.id === focus) ?? effects[page * 300];
  const byId = new Map(data.effects.map((e) => [e.id, e]));
  const request = {
    ...result.request,
    operation: "DELETE" as const,
    overrides: rules,
  };
  const stale = cat.fingerprint !== result.fingerprint;
  const visible = effects.slice(page * 300, (page + 1) * 300);
  const items = group
    ? [...new Set(effects.map((e) => e.table))].map((table) => ({
        id: table,
        title: table,
        action: "GROUP",
        detail:
          effects.filter((e) => e.table === table).length + " records · expand",
      }))
    : visible.map((e) => ({
        id: e.id,
        title: e.table,
        detail: e.action + " · " + label(e.key),
        action: e.action,
      }));
  const links = group
    ? Array.from(
        new Map(
          data.edges
            .map((e) => ({
              ...e,
              source: byId.get(e.source)!.table,
              target: byId.get(e.target)!.table,
            }))
            .map((e) => [JSON.stringify(e), e]),
        ).values(),
      )
    : data.edges;
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }),
    );
    a.download = "deletelens.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 500);
  };
  const diff = (a: Report, b: Report) => {
    const ids = new Set(b.effects.map((e) => e.id));
    return a.effects.filter((e) => !ids.has(e.id));
  };
  return (
    <>
      <div className="line">
        <h2>Deletion impact</h2>
        <button onClick={download}>
          <Download /> JSON
        </button>
      </div>
      <p>Snapshot · {displayDate(result.snapshot, true)} · Source unchanged</p>
      {stale && (
        <p className="warning">Schema changed. Select the records again.</p>
      )}
      <div className="summaries">
        <Summary title="Current rules" report={result.baseline} />
        {result.alternative && (
          <Summary title="What if" report={result.alternative} />
        )}
      </div>
      <details className="box" open={!!result.alternative}>
        <summary>
          <GitCompare /> What-if comparison
        </summary>
        {cat.relationships.map((f) => (
          <label className="line" key={f.id}>
            {cat.tables[f.child]?.name}.{f.from.join(", ")} →{" "}
            {cat.tables[f.parent]?.name} ({f.action})
            <select
              aria-label={f.name}
              value={rules[f.id] || f.action}
              onChange={(e) => {
                const r = { ...rules };
                if (e.target.value === f.action) delete r[f.id];
                else r[f.id] = e.target.value;
                set(r);
              }}
            >
              {dialectActions(cat.dialect).map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
        ))}
        <div className="line">
          <button
            disabled={stale || blocked}
            aria-busy={analyzing}
            className="primary"
            onClick={() => run(request)}
          >
            {Object.keys(rules).length ? "Compare rules" : "Run again"}
          </button>
          <button
            disabled={saving}
            aria-busy={saving}
            onClick={async () => {
              const name = prompt("Scenario name");
              if (name)
                try {
                  save(true);
                  await api(base + "/scenarios", { name, request });
                  alert("Saved to history");
                } catch (e) {
                  fail(e);
                } finally {
                  save(false);
                }
            }}
          >
            <Bookmark /> Save scenario
          </button>
        </div>
      </details>
      {result.alternative && (
        <>
          <div className="line">
            <button
              onClick={() => {
                toggle(!alt);
                go(0);
                pick("");
              }}
            >
              Viewing {alt ? "alternative" : "baseline"} · Switch
            </button>
            <details>
              <summary>Record differences</summary>
              {["Added", "Removed"].map((name, i) => (
                <p key={name}>
                  {name} ·{" "}
                  {(i
                    ? diff(result.baseline, result.alternative!)
                    : diff(result.alternative!, result.baseline)
                  )
                    .map((e) => e.table + " " + label(e.key))
                    .join(" / ") || "none"}
                </p>
              ))}
            </details>
          </div>
        </>
      )}
      <div className="line">
        <h3>Dependency paths</h3>
        <select
          aria-label="Filter impacts"
          value={filter}
          onChange={(e) => {
            change(e.target.value);
            go(0);
            pick("");
          }}
        >
          <option value="">All effects</option>
          {[...new Set(data.effects.flatMap((e) => [e.action, e.table]))].map(
            (v) => (
              <option key={v}>{v}</option>
            ),
          )}
        </select>
        <button
          onClick={() => {
            groupBy(!group);
            change("");
            go(0);
          }}
        >
          {group ? "Show records" : "Group by table"}
        </button>
      </div>
      {!group && effects.length > 300 && (
        <div className="line">
          <small>
            Showing records {page * 300 + 1}–{page * 300 + visible.length} of{" "}
            {effects.length}. Only links within this page are drawn.
          </small>
          <button disabled={!page} onClick={() => go(page - 1)}>
            Previous
          </button>
          <button
            disabled={(page + 1) * 300 >= effects.length}
            onClick={() => go(page + 1)}
          >
            Next
          </button>
        </div>
      )}
      <p>
        <b className="redEdge">⟶</b>{" "}
        {data.status === "BLOCKED"
          ? "Blocked deletion. Red arrows show potential effects only."
          : "Red arrows trace the predicted deletion paths."}{" "}
        Select a node for details.
      </p>
      <Graph
        impact
        items={[
          {
            id: "action:delete",
            title: "DELETE",
            detail: "Selected records",
            action: "ROOT",
          },
          ...items,
        ]}
        links={[
          ...items
            .filter(
              (item) =>
                item.action === "ROOT" ||
                (group &&
                  effects.some(
                    (e) => e.action === "ROOT" && e.table === item.id,
                  )),
            )
            .map((item) => ({
              source: "action:delete",
              target: item.id,
              action: "DELETE",
              constraint: "",
            })),
          ...links,
        ]}
        onPick={(id) => {
          if (id === "action:delete") return;
          if (group) {
            change(id);
            groupBy(false);
            go(0);
            pick("");
          } else pick(id);
        }}
      />
      {current && (
        <div className="box">
          <b>
            {current.table} · {label(current.key)}
          </b>{" "}
          {current.action} {label(current.changes)}
          {data.edges
            .filter((e) => e.target === current.id)
            .map((e, i) => (
              <p key={i}>
                {e.constraint} · {e.action}
              </p>
            ))}
          {paths(current.id, data.edges).map((p, i) => (
            <p key={i}>
              {p
                .map(
                  (id) =>
                    byId.get(id)!.table +
                    " " +
                    Object.values(byId.get(id)!.key).join(","),
                )
                .join(" → ")}
            </p>
          ))}
        </div>
      )}
      <details>
        <summary>
          Record list ({visible.length} of {effects.length})
        </summary>
        {visible.map((e) => (
          <button key={e.id} onClick={() => pick(e.id)}>
            {e.action} · {e.table} · {label(e.key)} {label(e.changes)}
          </button>
        ))}
      </details>
    </>
  );
}
