import { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  Database,
  LogOut,
  UserRound,
  Share2,
  Plus,
  ArrowUpRight,
  ChevronRight,
  Sun,
  Moon,
  Search,
  Table2,
  Workflow,
  History,
  RefreshCw,
  SquareTerminal,
  Grid2X2,
  FlaskConical,
  ScanEye,
  ArrowLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  LockKeyhole,
  X,
} from "lucide-react";
import {
  api,
  signOut,
  displayDate,
  displayCell,
  typeLabel,
  cloud,
  fail,
  useNotice,
  workspaceUrl,
  resolveWorkspace,
  type Workspace,
  type Row,
  type Table,
  type Result,
  type Catalog,
  type Preview,
} from "./model";
import { Setup, Editor, Modal } from "./Editors";
import Worksheet from "./Worksheet";
import QueryImpact, { type QueryReport } from "./QueryImpact";
import Structure, { differences } from "./Structure";
import Graph, { preloadDiagram } from "./Graph";
import Impact from "./Impact";
import "./style.css";
import DataLayers from "./DataLayers";
import Account from "./Account";
import Sharing from "./Sharing";
import {
  SiteHeader,
  SiteFooter,
  Information,
  useDestination,
} from "./SiteChrome";
import Deletion from "./Deletion";
import { ConnectionStatus, LoadFailure, RecoveryBoundary } from "./Recovery";
const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      networkMode: "always",
    },
  },
});
function useData<T>(url: string, load = () => api<T>(url), staleTime = 0) {
  return useQuery({ queryKey: [url], queryFn: load, staleTime });
}
function pageUrl(base: string, id: string, page = 0, filter = "") {
  return (
    base +
    "/tables/" +
    id +
    "/rows?offset=" +
    page * 50 +
    "&filter=" +
    encodeURIComponent(filter)
  );
}
function Rows({
  t,
  base,
  run,
  analyzing,
  blocked,
  cat,
}: {
  t: Table;
  base: string;
  run: (p: Preview) => void;
  analyzing: boolean;
  blocked: boolean;
  cat: Catalog;
}) {
  const [page, go] = useState(0),
    [filter, search] = useState(""),
    [keys, select] = useState<Row[]>([]);
  const [direction, turn] = useState("");
  const { data, isLoading, error, refetch, isFetching } = useData<Row[]>(
    pageUrl(base, t.id, page, filter),
    undefined,
    1000,
  );
  const key = (r: Row) => Object.fromEntries(t.pk.map((k) => [k, r[k]]));
  function checked(r: Row) {
    return keys.some((x) => JSON.stringify(x) === JSON.stringify(key(r)));
  }
  function toggle(r: Row) {
    select(
      checked(r)
        ? keys.filter((x) => JSON.stringify(x) !== JSON.stringify(key(r)))
        : [...keys, key(r)],
    );
  }
  return (
    <>
      <div className="line">
        <label className="search">
          <Search />
          <input
            placeholder="Filter records"
            value={filter}
            onChange={(e) => {
              turn("");
              search(e.target.value);
              go(0);
              select([]);
            }}
          />
        </label>
        <button
          className="primary"
          disabled={blocked || !!error || !keys.length || keys.length > 500}
          aria-busy={analyzing}
          onClick={() =>
            run({
              keys,
              operation: "DELETE",
              tableId: t.id,
              overrides: {},
              fingerprint: cat.fingerprint,
            })
          }
        >
          <ScanEye /> Preview deletion {keys.length || ""}
        </button>
      </div>
      {!t.pk.length && <p>Preview unavailable without a primary key.</p>}
      {error && (
        <LoadFailure
          subject="records"
          error={error}
          retry={refetch}
          busy={isFetching}
        />
      )}
      {!error && (
        <>
          <div className="gridbox">
            <table>
              <thead>
                <tr>
                  <th>
                    <input
                      aria-label="Select page"
                      type="checkbox"
                      disabled={!t.pk.length}
                      checked={!!data?.length && data.every(checked)}
                      onChange={() =>
                        select(data?.every(checked) ? [] : data?.map(key) || [])
                      }
                    />
                  </th>
                  {t.columns.map((c) => (
                    <th key={c.name}>
                      {c.name}{" "}
                      <small>
                        {t.pk.includes(c.name) ? "PK · " : ""}
                        {typeLabel(c.type, cat.dialect)}
                      </small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data?.map((r, i) => (
                  <tr
                    className={checked(r) ? "selected" : ""}
                    onClick={() => t.pk.length && toggle(r)}
                    key={i}
                  >
                    <td>
                      <input
                        aria-label={"Select row " + (i + 1)}
                        disabled={!t.pk.length}
                        type="checkbox"
                        checked={checked(r)}
                        readOnly
                      />
                    </td>
                    {t.columns.map((c) => (
                      <td key={c.name}>
                        {displayCell(r[c.name], c.type) ?? <em>NULL</em>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {!data?.length && (
              <p>
                {isLoading
                  ? "Reading records…"
                  : data
                    ? "No matching rows"
                    : "Table unavailable. Check types or access."}
              </p>
            )}
          </div>
          <div className="line">
            <small>
              {keys.length} selected · Page {page + 1}
            </small>
            <button
              disabled={!page || isLoading}
              aria-busy={isLoading && direction === "prev"}
              onClick={() => {
                turn("prev");
                go(page - 1);
              }}
            >
              Previous
            </button>
            <button
              disabled={isLoading || data?.length !== 50}
              aria-busy={isLoading && direction === "next"}
              onClick={() => {
                turn("next");
                go(page + 1);
              }}
            >
              Next
            </button>
          </div>
        </>
      )}
    </>
  );
}
function Past({
  base,
  load,
  origin,
}: {
  origin: string;
  base: string;
  load: (id: string) => void;
}) {
  const { data, error, refetch, isFetching } = useData<
    {
      id: string;
      name: string;
      kind: string;
      status: string;
      created: string;
      state: string;
    }[]
  >(base + "/simulations");
  return (
    <>
      <h2>History</h2>
      {error ? (
        <LoadFailure
          subject="history"
          error={error}
          retry={refetch}
          busy={isFetching}
        />
      ) : !data ? (
        <p role="status">Loading history…</p>
      ) : (
        !data.length && <p>Run a preview to see it here.</p>
      )}
      {data?.map((x) => (
        <button
          className="past"
          disabled={!!origin}
          aria-busy={origin === x.id}
          key={x.id}
          onClick={() => load(x.id)}
        >
          {x.name || x.status || x.state}
          <small>{displayDate(x.created, true)}</small>
          <ChevronRight />
        </button>
      ))}
    </>
  );
}
function AnalysisDialog({ stop }: { stop: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      className="analysisDialog"
      ref={dialog}
      aria-labelledby="analysisTitle"
      onCancel={(e) => {
        e.preventDefault();
        stop();
      }}
    >
      <button className="cancelAnalysis" onClick={stop}>
        <X aria-hidden="true" />
        Cancel
      </button>
      <span className="analysisMark">
        <Workflow aria-hidden="true" />
      </span>
      <h2 id="analysisTitle" role="status">
        Analyzing dependencies…
      </h2>
      <p>Checking related records and foreign keys.</p>
    </dialog>
  );
}
function Studio({
  requestAccount,
  w,
  address,
  navigate,
  exit,
  destination,
  consumed,
}: {
  requestAccount?: () => void;
  w: Workspace;
  address: URL;
  navigate: (path: string, replace?: boolean) => void;
  exit: () => void;
  destination: string;
  consumed: () => void;
}) {
  const prefix = requestAccount ? "/guest" : "";
  const base = prefix + "/workspaces/" + w.id,
    sandbox = w.mode === "SANDBOX";
  const schemaUrl = base + "/schema";
  const {
    data: cat,
    refetch,
    error: schemaError,
    isFetching: readingSchema,
  } = useData<Catalog>(schemaUrl, async () => {
    if (!cloud || !sandbox || client.getQueryData([schemaUrl]))
      return api<Catalog>(schemaUrl);
    const { initial, ...catalog } = await api<
      Catalog & {
        initial?: { id: string; page: Row[] };
      }
    >(schemaUrl + "?initial=1");
    if (initial) client.setQueryData([pageUrl(base, initial.id)], initial.page);
    return catalog;
  });
  const [query, setQuery] = useState<{ report: QueryReport; sql: string }>();
  const [draft, setDraft] = useState("");
  function editor(sql = "") {
    setDraft(sql);
    edit("SQL editor");
  }
  const [notice, notify] = useState<string[]>([]);
  const [revision, bump] = useState(0);
  const [settings, configure] = useState(false);
  const tabs = ["Records", "Schema", "Impact", "History"];
  const view =
    tabs.find((tab) => tab.toLowerCase() === address.searchParams.get("tab")) ??
    "Records";
  const tables = Object.values(cat?.tables ?? {});
  const t =
    tables.find(
      (item) =>
        item.name === address.searchParams.get("table") &&
        (!address.searchParams.has("schema") ||
          item.schema === address.searchParams.get("schema")),
    ) ?? tables[0];
  function edit(next: string) {
    if (requestAccount && next && next !== "Add records")
      return requestAccount();
    changeTask(next);
  }
  const [task, changeTask] = useState(""),
    [result, set] = useState<Result>(),
    [job, track] = useState("");
  const [origin, start] = useState("");
  const [settingsAction, saving] = useState("");
  function show(
    tab: string,
    table = t,
    replace = false,
    report: string | null = loadedReport || address.searchParams.get("report"),
  ) {
    const url = new URL(address);
    url.searchParams.set("tab", tab.toLowerCase());
    if (table) url.searchParams.set("table", table.name);
    else url.searchParams.delete("table");
    if (table && !sandbox) url.searchParams.set("schema", table.schema);
    else url.searchParams.delete("schema");
    if (report && tab === "Impact") url.searchParams.set("report", report);
    else url.searchParams.delete("report");
    navigate(url.pathname + url.search, replace);
  }
  useEffect(() => {
    if (cat && !destination && !location.hash)
      show(view, t, true, address.searchParams.get("report"));
  }, [cat, address, destination]);
  useEffect(() => {
    document.querySelector(".studio main")?.scrollTo(0, 0);
  }, [view, t?.id]);
  const [loadedReport, remember] = useState("");
  const requestedReport = address.searchParams.get("report");
  useEffect(() => {
    if (
      view !== "Impact" ||
      !requestedReport ||
      requestedReport === loadedReport ||
      !cat
    )
      return;
    let live = true;
    set(undefined);
    setQuery(undefined);
    api<Result>(route(encodeURIComponent(requestedReport)))
      .then((report) => {
        if (!live) return;
        if (!report.baseline)
          throw Error(
            "This report is unavailable. Open History to choose a saved preview.",
          );
        set(report);
        remember(requestedReport);
      })
      .catch((e) => {
        if (live) fail(e);
      });
    return () => {
      live = false;
    };
  }, [requestedReport, view, cat, loadedReport]);
  useEffect(() => {
    if (!destination) return;
    if (destination === "workspace-settings")
      requestAccount ? requestAccount() : configure(true);
    else if (destination === "sql") {
      if (sandbox && cloud) editor(draft);
      else
        fail(Error("Open an editable cloud workspace to use the SQL editor."));
    } else show(destination[0].toUpperCase() + destination.slice(1));
    consumed();
  }, [destination]);
  const [refreshing, refreshingNow] = useState(false);
  const [pinned, pin] = useState(true);
  const [hovered, hover] = useState(false);
  const sidebarOpen = pinned || hovered;
  const toggleLabel = pinned ? "Collapse sidebar" : "Expand sidebar";
  const request = useRef(0);
  const route = (job: string, action = "") =>
    prefix + "/simulations/" + job + action + "?workspace=" + w.id;
  const cancelJob = (id: string) => api(route(id, "/cancel"), {}).catch(fail);
  function stopAnalysis() {
    request.current++;
    if (job) void cancelJob(job);
    track("");
    start("");
  }
  async function run(p: Preview, source: string) {
    const current = ++request.current;
    start(source);
    preloadDiagram();
    try {
      const { id } = await api(
        base +
          (Object.keys(p.overrides).length ? "/comparisons" : "/simulations"),
        p,
      );
      if (current !== request.current) {
        void cancelJob(id);
        return;
      }
      track(id);
    } catch (e) {
      if (current === request.current) {
        start("");
        fail(e);
      }
    }
  }
  useEffect(() => {
    if (!job) return;
    const current = request.current;
    let live = true;
    async function poll() {
      if (!live || current !== request.current) return;
      try {
        const data = await api(route(job));
        if (!live || current !== request.current) return;
        if (data.state === "RUNNING") {
          setTimeout(poll, Math.min(350, 100 * ++attempts));
          return;
        }
        track("");
        start("");
        if (data.state === "CANCELLED") return;
        if (data.name) {
          if (data.request.fingerprint !== cat?.fingerprint)
            throw Error("Schema changed. Select rows again.");
          run(data.request, job);
          return;
        }
        if (data.state === "LIMIT")
          throw Error("Report too large. Select fewer records.");
        if (!data.baseline)
          throw Error(
            data.state === "STALE"
              ? "Schema changed. Refresh and select rows again."
              : "Analysis unavailable. Check connection and retry.",
          );
        setQuery(undefined);
        set(data);
        remember(job);
        show("Impact", t, false, job);
      } catch (e) {
        if (live && current === request.current) {
          track("");
          start("");
          fail(e);
        }
      }
    }
    let attempts = 0;
    poll();
    return () => {
      live = false;
    };
  }, [job]);
  const [expanded, setExpanded] = useState(false);
  const limit = 5;
  const hiddenCount = tables.length - limit;
  const visibleTables = [...tables];
  const selectedIndex = tables.indexOf(t);
  if (!expanded && selectedIndex >= limit) {
    // Keep the selected table visible without changing the height mid-transition.
    visibleTables[selectedIndex] = tables[limit - 1];
    visibleTables[limit - 1] = t;
  }
  const tableButton = (x: (typeof tables)[number]) => (
    <button
      className={t.id === x.id ? "active" : ""}
      key={x.id}
      onClick={() => open(x.id)}
    >
      <Table2 />
      <span>{sandbox ? x.name : x.schema + "." + x.name}</span>
    </button>
  );
  const open = (id: string) => {
    show("Records", cat?.tables[id]);
  };
  const refresh = async (target?: string, sync = false) => {
    refreshingNow(true);
    try {
      bump((v) => v + 1);
      const [fresh] = await Promise.all([
        refetch(),
        client.invalidateQueries({
          predicate: (q) => String(q.queryKey[0]).startsWith(base + "/tables"),
        }),
      ]);
      if (fresh.error || !fresh.data) {
        notify(["Schema sync failed. Retry before editing."]);
        return;
      }
      if (cat && fresh.data.fingerprint !== cat.fingerprint) {
        setQuery(undefined);
        set(undefined);
        if (view === "Impact") show("Schema");
        if (sync) notify(["Schema updated", ...differences(cat, fresh.data)]);
      } else if (sync) notify(["Schema is up to date."]);
      if (target && fresh.data) {
        const selected = Object.values(fresh.data.tables).find(
          (t) => t.name === target,
        );
        if (selected) show("Records", selected);
      }
    } finally {
      refreshingNow(false);
    }
  };
  return (
    <div className="studio">
      <div
        className="sidebarFrame"
        id="workspace-sidebar"
        data-compact={!sidebarOpen}
        onPointerEnter={(e) => {
          if (
            !pinned &&
            e.pointerType === "mouse" &&
            window.matchMedia("(min-width:851px)").matches
          )
            hover(true);
        }}
        onPointerLeave={() => hover(false)}
      >
        <div className="sidebarClip">
          <aside aria-label="Workspace navigation">
            <button
              className="sidebarToggle"
              aria-label={toggleLabel}
              title={toggleLabel}
              aria-expanded={sidebarOpen}
              onClick={() => {
                hover(false);
                pin(!pinned);
              }}
            >
              {pinned ? <PanelLeftClose /> : <PanelLeftOpen />}
            </button>
            <button onClick={exit}>
              <ArrowLeft /> <span>All workspaces</span>
            </button>
            <button
              className="workspaceSettings"
              onClick={() =>
                requestAccount ? requestAccount() : configure(true)
              }
            >
              <Settings aria-hidden="true" /> <span>Settings</span>
            </button>
            {!sandbox && <small>Read only</small>}
            <div className="line">
              <small>TABLES · {tables.length}</small>
            </div>
            <button
              title="Refresh tables and relationships"
              disabled={refreshing}
              aria-busy={refreshing}
              onClick={() => refresh(undefined, true)}
            >
              <RefreshCw />
              <span>Sync schema</span>
            </button>
            {visibleTables.slice(0, limit).map(tableButton)}
            {hiddenCount > 0 && (
              <div
                className="extraTables"
                inert={!expanded}
                aria-hidden={!expanded}
              >
                <div>{visibleTables.slice(limit).map(tableButton)}</div>
              </div>
            )}
            {hiddenCount > 0 && (
              <button
                className="tableToggle"
                aria-expanded={expanded}
                onClick={() => setExpanded((value) => !value)}
              >
                <ChevronRight aria-hidden="true" />
                <span>
                  {expanded ? "Show less" : "+" + hiddenCount + " more"}
                </span>
              </button>
            )}
            {sandbox && (
              <div className="tableTools" role="group" aria-label="Table tools">
                <button onClick={() => edit("Create table")}>
                  <Plus /> <span>Create table</span>
                </button>
                {cloud && (
                  <button disabled={!cat} onClick={() => editor()}>
                    <SquareTerminal /> <span>SQL editor</span>
                  </button>
                )}
              </div>
            )}
          </aside>
        </div>
      </div>
      {settings && (
        <Modal
          title="Workspace settings"
          pending={!!settingsAction}
          close={() => configure(false)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (settingsAction) return;
              saving("save");
              try {
                await api(base + "/settings", {
                  name: new FormData(e.currentTarget).get("name"),
                });
                configure(false);
                exit();
              } catch (e) {
                fail(e);
              } finally {
                saving("");
              }
            }}
          >
            <label>
              Workspace name
              <input
                name="name"
                defaultValue={w.name}
                required
                maxLength={100}
              />
            </label>
            <small>
              {!sandbox && (cloud ? w.host : w.host + " / " + w.db) + " · "}
              {w.dialect && w.dialect !== "PostgreSQL"
                ? w.dialect +
                  (w.native
                    ? " · Native"
                    : " compatibility · PostgreSQL storage")
                : "PostgreSQL"}
            </small>
            <p>
              {cloud
                ? "Up to 500 selected keys, 5,000 affected rows and 100 levels. Large reports are limited by response size."
                : "Per preview · 500 selected keys, 50,000 affected rows, 100 levels and a 60 second traversal budget."}
            </p>
            <button
              className="primary"
              disabled={!!settingsAction}
              aria-busy={settingsAction === "save"}
            >
              Save and return
            </button>
            {!sandbox && !cloud && (
              <button
                type="button"
                disabled={!!settingsAction}
                aria-busy={settingsAction === "lock"}
                onClick={async () => {
                  saving("lock");
                  try {
                    await api(base + "/lock", {});
                    client.clear();
                    exit();
                  } catch (e) {
                    fail(e);
                  } finally {
                    saving("");
                  }
                }}
              >
                Forget session password
              </button>
            )}
          </form>
          {cloud && (
            <Deletion
              workspace={w}
              pending={!!settingsAction}
              busy={(value) => saving(value ? "delete" : "")}
              done={() => {
                client.setQueryData<Workspace[]>(["/workspaces"], (old) =>
                  old?.filter((x) => x.id !== w.id),
                );
                client.removeQueries({
                  predicate: (q) => String(q.queryKey[0]).includes(w.id),
                });
                exit();
              }}
            />
          )}
        </Modal>
      )}

      <main className="studioScroll">
        <div className="studioContent">
          <div className="tabs">
            {tabs.map((v, i) => {
              const Icon = [Table2, Workflow, ScanEye, History][i];
              return (
                <button
                  key={v}
                  className={view === v ? "active" : ""}
                  aria-current={view === v ? "page" : undefined}
                  onClick={() => show(v)}
                >
                  <Icon />
                  {v}
                </button>
              );
            })}
          </div>
          {notice.length > 0 && (
            <div role="status" className="structureNotice">
              <div className="line">
                <strong>{notice[0]}</strong>
                <button
                  aria-label="Dismiss schema notice"
                  onClick={() => notify([])}
                >
                  <X />
                </button>
              </div>
              {notice.slice(1).map((x, i) => (
                <div key={i}>{x}</div>
              ))}
            </div>
          )}
          {origin && <AnalysisDialog stop={stopAnalysis} />}
          {schemaError && (
            <LoadFailure
              subject="the schema"
              error={schemaError}
              retry={refetch}
              busy={readingSchema}
            />
          )}
          {!cat ? (
            !schemaError && <p role="status">Loading schema…</p>
          ) : view === "History" ? (
            <Past
              base={base}
              origin={origin}
              load={(id) => {
                start(id);
                track(id);
              }}
            />
          ) : view === "Impact" && query ? (
            <QueryImpact
              report={query.report}
              sql={query.sql}
              edit={() => editor(query.sql)}
            />
          ) : view === "Impact" && !result ? (
            <div className="box">
              <h2>Preview database changes</h2>
              <p>
                Select records and choose Preview deletion to trace related
                rows.
                {sandbox && cloud
                  ? cat?.dialect === "SQLite"
                    ? " Or preview an UPDATE or DELETE statement in the SQL editor."
                    : " Or preview an UPDATE, DELETE or TRUNCATE statement in the SQL editor."
                  : ""}{" "}
                Red arrows show affected paths. Your data stays unchanged.
              </p>
              <div className="line">
                <button onClick={() => show("Records")}>Choose records</button>
                {sandbox && cloud && (
                  <button className="primary" onClick={() => editor()}>
                    <SquareTerminal />
                    SQL editor
                  </button>
                )}
              </div>
            </div>
          ) : view === "Impact" && result ? (
            <Impact
              key={result.snapshot}
              cat={cat}
              base={base}
              result={result}
              run={(p) => run(p, "impact")}
              analyzing={origin === "impact"}
              blocked={!!origin}
            />
          ) : !t ? (
            sandbox && cloud ? (
              <div className="box">
                <h2>Create your first table</h2>
                <p>
                  Define columns in a form or run a SQL script to create and
                  populate tables together.
                </p>
                <div className="line">
                  <button
                    className="primary"
                    onClick={() => edit("Create table")}
                  >
                    <Plus />
                    Use table designer
                  </button>
                  <button onClick={() => editor()}>
                    <SquareTerminal />
                    Write SQL
                  </button>
                </div>
              </div>
            ) : (
              <p>Create a table to start exploring.</p>
            )
          ) : (
            <>
              <div className="line">
                <h2>{view === "Schema" ? "Schema graph" : t.name}</h2>
                {sandbox && (
                  <>
                    {cloud && (
                      <button
                        disabled={refreshing || !!origin}
                        onClick={() => edit("Edit structure")}
                      >
                        <Table2 />
                        Edit structure
                      </button>
                    )}
                    <button onClick={() => edit("Add relationship")}>
                      <Workflow /> Add relationship
                    </button>
                    {!cloud && (
                      <button onClick={() => edit("Add records")}>
                        <Plus />
                        Add records
                      </button>
                    )}
                    {cloud && (
                      <button
                        className="primary"
                        onClick={() => edit("Add records")}
                      >
                        <Grid2X2 />
                        Add records
                      </button>
                    )}
                  </>
                )}
              </div>
              {requestAccount &&
                view === "Records" &&
                t.name === "students" && (
                  <p>
                    Try a deletion preview for Maya to see cascading changes, or
                    Leo to see how library loans block deletion.
                  </p>
                )}
              {view === "Schema" ? (
                <>
                  <p>
                    Parent → referencing table · Select a table to browse its
                    rows.
                  </p>
                  <Graph
                    items={tables.map((x) => ({
                      id: x.id,
                      title: x.name,
                      detail:
                        x.columns.length + " columns · PK " + x.pk.join(", "),
                      action: "GROUP",
                    }))}
                    links={cat.relationships.map((f) => ({
                      source: f.parent,
                      target: f.child,
                      constraint: f.name,
                      action: f.action,
                    }))}
                    onPick={open}
                  />
                  {cat.relationships.map((f) => (
                    <p key={f.id}>
                      {cat.tables[f.parent]?.name}.{f.to.join(",")} →{" "}
                      {cat.tables[f.child]?.name}.{f.from.join(",")} ·{" "}
                      {f.action}
                    </p>
                  ))}
                </>
              ) : (
                <Rows
                  key={t.id + ":" + revision}
                  t={t}
                  base={base}
                  run={(p) => run(p, "rows:" + t.id)}
                  analyzing={origin === "rows:" + t.id}
                  blocked={!!origin}
                  cat={cat}
                />
              )}
            </>
          )}
          {task === "Edit structure" && cat && t && sandbox && cloud ? (
            <Structure
              table={t}
              cat={cat}
              base={base}
              close={() => edit("")}
              done={(id, summary) => {
                edit("");
                show(view, cat.tables[id]);
                notify(["Schema change saved", summary]);
                void refresh();
              }}
            />
          ) : task &&
            cat &&
            sandbox &&
            cloud &&
            (task === "Add records" || task === "SQL editor") ? (
            <Worksheet
              native={cat.native}
              dialect={cat.dialect}
              initial={draft}
              preview={(report, sql) => {
                setQuery({ report, sql });
                set(undefined);
                edit("");
                remember("");
                show("Impact", t, false, null);
                document.querySelector(".studio main")?.scrollTo(0, 0);
              }}
              grid={task === "Add records"}
              t={t}
              base={base}
              close={() => edit("")}
              updated={refresh}
            />
          ) : (
            task &&
            cat && (
              <Editor
                task={task}
                base={base}
                t={t}
                cat={cat}
                close={() => edit("")}
                done={() => {
                  edit("");
                  refresh();
                }}
              />
            )
          )}
        </div>
        <SiteFooter />
      </main>
    </div>
  );
}
function App({ guest = false }: { guest?: boolean }) {
  const [prompt, ask] = useState(false);
  const [invite, showInvite] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const requestAccount = () => ask(true);
  const login = () => location.assign("/?auth=login");
  const signup = () => location.assign("/?auth=signup");
  useEffect(() => {
    if (!guest) return;
    const warn = () => setTemporary(true);
    const inviteUser = () => showInvite(true);
    window.addEventListener("guest-prompt", inviteUser);
    window.addEventListener("guest-temporary", warn);
    return () => {
      window.removeEventListener("guest-prompt", inviteUser);
      window.removeEventListener("guest-temporary", warn);
    };
  }, [guest]);
  async function reset() {
    if (
      confirm(
        "Reset Campus Impact Lab? This removes guest records and history saved in this browser.",
      )
    ) {
      try {
        (await import("./guest")).resetGuest();
      } catch {
        location.replace("/");
      }
    }
  }
  const route = useDestination();
  const [destination, goTo] = useState("");
  const [accountSettings, manage] = useState(false);
  const [deleting, deletingNow] = useState(false);
  const email = client.getQueryData<{ email: string }>([
    "cloud-session",
  ])?.email;
  const [sharing, share] = useState<Workspace | "import">();
  const {
    data = [],
    refetch,
    isFetching,
    error,
  } = useData<Workspace[]>(guest ? "/guest/workspaces" : "/workspaces");

  const [leaving, leave] = useState(false);
  const [address, setAddress] = useState(() => new URL(location.href));
  const workspacePath = address.pathname.startsWith("/workspaces/");
  const selected =
    !guest && address.searchParams.has("guest")
      ? undefined
      : resolveWorkspace(address, data);
  const w = selected?.locked ? undefined : selected;
  const [newWs, set] = useState(false),
    [locked, lock] = useState<Workspace>(),
    [filter, search] = useState(""),
    [dark, theme] = useState(() => {
      try {
        return localStorage.theme !== "light";
      } catch {
        return true;
      }
    });
  const { message, show } = useNotice();
  useEffect(() => {
    const restore = () => {
      setAddress(new URL(location.href));
      set(false);
      lock(undefined);
      manage(false);
      share(undefined);
      goTo("");
      show("");
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [show]);
  function navigate(path: string, replace = false) {
    if (location.pathname + location.search === path) return;
    if (replace) history.replaceState(null, "", path);
    else history.pushState(null, "", path);
    setAddress(new URL(location.href));
  }
  useEffect(() => {
    if (cloud) return;
    const lock = () => {
      client.clear();
      window.location.replace("/login.html");
    };
    let timer = window.setTimeout(lock, 15 * 60 * 1000);
    const reset = () => {
      clearTimeout(timer);
      timer = window.setTimeout(lock, 15 * 60 * 1000);
    };
    const verify = () => {
      if (!document.hidden) api("/session").catch(() => lock());
    };
    window.addEventListener("dl-session", reset);
    document.addEventListener("visibilitychange", verify);
    return () => {
      window.removeEventListener("dl-session", reset);
      document.removeEventListener("visibilitychange", verify);
      clearTimeout(timer);
    };
  }, []);
  const home = () => {
    navigate("/");
    goTo("");
    refetch();
    show("");
  };
  useEffect(() => {
    if (
      guest &&
      ["settings", "new", "import", "sql", "workspace-settings"].includes(route)
    )
      requestAccount();
    else if (
      [
        "records",
        "history",
        "impact",
        "schema",
        "workspace-settings",
        "sql",
      ].includes(route)
    ) {
      goTo(route);
      search("");
    } else if (route === "settings" && cloud) manage(true);
    else if (["new", "import", "workspaces"].includes(route)) {
      home();
      search("");
      if (route === "new") set(true);
      if (route === "import" && cloud) share("import");
    } else return;
    history.replaceState(null, "", location.pathname + location.search);
    window.dispatchEvent(new Event("hashchange"));
  }, [route]);
  const open = (ws: Workspace) => {
    if (ws.locked) {
      lock(ws);
      set(true);
      return;
    }
    set(false);
    lock(undefined);
    if (newWs)
      client.setQueryData<Workspace[]>(["/workspaces"], (old) => [
        ws,
        ...(old ?? []).filter((x) => x.id !== ws.id),
      ]);
    navigate(workspaceUrl(ws, data) + (guest ? "?guest=1" : ""));
    show("");
  };
  return (
    <div className={(dark ? "app dark" : "app") + (guest ? " guest" : "")}>
      <SiteHeader home={home} workspace={w?.name}>
        {!cloud && <small className="local">Owner</small>}
        {guest && (
          <>
            <button onClick={login}>Log in</button>
            <button className="accountSwitch" onClick={signup}>
              Sign up
            </button>
          </>
        )}
        {cloud && !guest && (
          <button
            title="Account settings"
            aria-label="Account settings"
            onClick={() => manage(true)}
          >
            <UserRound />
          </button>
        )}
        <button
          aria-label="Toggle theme"
          title={dark ? "Switch to light mode" : "Switch to dark mode"}
          onClick={() => {
            try {
              localStorage.theme = dark ? "light" : "dark";
            } catch {
              /* Session only */
            }
            theme(!dark);
          }}
        >
          {dark ? <Sun /> : <Moon />}
        </button>
        {!guest && (
          <button
            className="signOut"
            aria-label="Sign out"
            title="Sign out"
            disabled={leaving}
            aria-busy={leaving}
            onClick={() => {
              leave(true);
              signOut().catch((e) => {
                leave(false);
                fail(e);
              });
            }}
          >
            <LogOut aria-hidden="true" />
            <span>Sign out</span>
          </button>
        )}
      </SiteHeader>
      {guest && (
        <div className="guestBar" role="status">
          {invite && (
            <>
              <strong>
                Sign up or log in to unlock SQL, sharing and private workspaces.
              </strong>
              <button onClick={() => showInvite(false)}>Keep exploring</button>
            </>
          )}
          <span hidden={invite && !temporary}>
            {temporary
              ? "Storage unavailable. Changes last until you leave this page."
              : "Guest mode · Data stays in this browser only."}
          </span>
          {!invite && <button onClick={reset}>Reset sample</button>}
        </div>
      )}
      {message && (
        <button role="alert" className="alert" onClick={() => show("")}>
          {message}
          <X />
        </button>
      )}
      {w ? (
        <Studio
          key={w.id}
          requestAccount={guest ? requestAccount : undefined}
          w={w}
          address={address}
          navigate={navigate}
          exit={home}
          destination={destination}
          consumed={() => goTo("")}
        />
      ) : (
        <div className="scrollPage">
          <main className="home">
            {workspacePath && !error && !isFetching && (
              <div className="guidePrompt" role="status">
                {selected?.locked ? (
                  <>
                    Unlock this workspace to continue.
                    <button onClick={() => open(selected)}>Unlock</button>
                  </>
                ) : (
                  <>
                    This link doesn’t match a single workspace in your account.
                    Choose a workspace below.
                  </>
                )}
                <button onClick={home}>All workspaces</button>
              </div>
            )}
            {destination && (
              <div className="guidePrompt" role="status">
                Choose a workspace for {destination.replace("-", " ")}.
                <button onClick={() => goTo("")}>Cancel</button>
              </div>
            )}
            <div className="workspaceBanner">
              <div>
                <h1>{guest ? "Try DeleteLens" : "Workspaces"}</h1>
                {guest ? (
                  <>
                    <p>
                      Explore Campus Impact Lab with seven sample tables. Select
                      a student and preview a deletion to see which records
                      would change.
                    </p>
                    <button
                      className="primary"
                      disabled={!data[0]}
                      onClick={() => open(data[0])}
                    >
                      Open test database <ArrowUpRight />
                    </button>
                  </>
                ) : (
                  <>
                    <p>
                      Explore table relationships and preview how changes affect
                      your data.
                    </p>
                    <button className="primary" onClick={() => set(true)}>
                      <Plus /> New workspace
                    </button>
                  </>
                )}
              </div>
              <DataLayers />
            </div>
            <div className="line">
              <h3>
                Your workspaces <span className="count">{data.length}</span>
              </h3>
              <label className="search">
                <Search />
                <input
                  placeholder="Search workspaces"
                  aria-label="Search workspaces"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            </div>
            <div className="cards">
              {data
                .filter((x) =>
                  x.name.toLowerCase().includes(filter.toLowerCase()),
                )
                .map((x) => (
                  <div key={x.id} className="workspaceCard">
                    <button className="openWorkspace" onClick={() => open(x)}>
                      <div className="line">
                        {x.mode === "SANDBOX" ? <FlaskConical /> : <Database />}
                        {x.mode !== "SANDBOX" && (
                          <small className="tag">{x.mode}</small>
                        )}
                        {x.locked ? <LockKeyhole /> : <ArrowUpRight />}
                      </div>
                      <h3>{x.name}</h3>
                      <small>
                        {x.db ||
                          (x.dialect || "PostgreSQL") +
                            (x.dialect && x.dialect !== "PostgreSQL"
                              ? x.native
                                ? " · Native"
                                : " · Compatibility"
                              : "")}{" "}
                        · {displayDate(x.created)}
                      </small>
                    </button>
                    {cloud && (
                      <button
                        className="shareWorkspace"
                        aria-label={"Share " + x.name}
                        onClick={guest ? requestAccount : () => share(x)}
                      >
                        <Share2 />
                        Share
                      </button>
                    )}
                  </div>
                ))}
            </div>
            {error ? (
              <LoadFailure
                subject="workspaces"
                error={error}
                retry={refetch}
                busy={isFetching}
              />
            ) : isFetching && !data.length ? (
              <p role="status">Checking workspaces…</p>
            ) : !data.length ? (
              <div className="emptyWorkspace">
                <Database />
                <h2>Connect your first database</h2>
                <p>
                  {cloud
                    ? "Create a PostgreSQL workspace or choose native MySQL or SQLite when configured to design tables with familiar SQL."
                    : "Create a PostgreSQL workspace or connect a read-only database."}
                </p>
                <button className="primary" onClick={() => set(true)}>
                  Set up a workspace <ArrowUpRight />
                </button>
              </div>
            ) : filter &&
              !data.some((x) =>
                x.name.toLowerCase().includes(filter.toLowerCase()),
              ) ? (
              <p role="status">No workspaces match your search.</p>
            ) : null}
          </main>
          <SiteFooter
            onImport={
              guest ? requestAccount : cloud ? () => share("import") : undefined
            }
          />
        </div>
      )}
      {guest && prompt && (
        <Modal title="Unlock all features" close={() => ask(false)}>
          <p>
            Sign up or log in to create private workspaces, edit schemas, run
            SQL and share databases.
          </p>
          <p>
            Your sample records and previews stay in this browser. They won’t
            transfer to your account.
          </p>
          <div className="line">
            <button onClick={() => ask(false)}>Keep exploring</button>
            <button onClick={login}>Log in</button>
            <button className="primary" onClick={signup}>
              Sign up
            </button>
          </div>
        </Modal>
      )}
      {accountSettings && (
        <Modal
          title="Account settings"
          pending={deleting}
          close={() => manage(false)}
        >
          <div className="accountSummary">
            <UserRound />
            <div>
              <small>Signed in as</small>
              <strong>{email}</strong>
            </div>
          </div>
          <Deletion
            email={email}
            pending={deleting}
            busy={deletingNow}
            done={() => {
              client.clear();
              location.replace("/?auth=login");
              localStorage.setItem("dl-account-change", crypto.randomUUID());
            }}
          />
        </Modal>
      )}
      {sharing && (
        <Sharing
          target={sharing}
          close={() => share(undefined)}
          imported={(workspace) => {
            search("");
            client.setQueryData<Workspace[]>(["/workspaces"], (old) => [
              workspace,
              ...(old ?? []).filter((x) => x.id !== workspace.id),
            ]);
            share(undefined);
            void refetch();
            document.querySelector(".scrollPage")?.scrollTo({ top: 0 });
          }}
        />
      )}
      {newWs && (
        <Setup
          open={open}
          locked={locked}
          close={() => {
            set(false);
            lock(undefined);
          }}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <RecoveryBoundary>
    <ConnectionStatus />
    <QueryClientProvider client={client}>
      <Information>
        {cloud ? (
          <Account guest={<App key="guest" guest />}>
            <App />
          </Account>
        ) : (
          <App />
        )}
      </Information>
    </QueryClientProvider>
  </RecoveryBoundary>,
);
