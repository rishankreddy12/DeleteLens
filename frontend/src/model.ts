declare const __DL_CLOUD__: boolean;
export const cloud = typeof __DL_CLOUD__ !== "undefined" && __DL_CLOUD__;
import { create } from "zustand";
export type Row = Record<string, string | null>;
const calendar = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
export function displayDate(value: string, withTime = false) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return (
    calendar.format(date) + (withTime ? ", " + date.toLocaleTimeString() : "")
  );
}
// Database dates use their stored calendar day, independent of browser time zone.
export function displayCell(value: string | null, type: string) {
  if (!value || !/^(date|datetime|timestamp|timestamptz)\b/i.test(type))
    return value;
  return value.replace(/^(\d{4})-(\d{2})-(\d{2})(?=$|[T ])/, "$3/$2/$1");
}
import dialects from "../cloud/dialects.json";
import { cloudRequest } from "./cloudTransport";
export type Dialect = keyof typeof dialects;
export const columnTypes = (dialect: Dialect = "PostgreSQL") =>
  dialects[dialect];
export const dialectActions = (dialect?: Dialect) =>
  actions.filter((a) => dialect !== "MySQL" || a !== "SET DEFAULT");
export function quoteFor(dialect?: Dialect) {
  const mark = dialect === "MySQL" ? "`" : '"';
  return (name: string) => mark + name.replaceAll(mark, mark + mark) + mark;
}
export function typeLabel(type: string, dialect?: Dialect) {
  if (!dialect || dialect === "PostgreSQL") return type;
  const names: Record<string, string> =
    dialect === "MySQL"
      ? {
          int4: "INT",
          int8: "BIGINT",
          numeric: "DECIMAL",
          bool: "BOOLEAN",
          timestamp: "DATETIME",
        }
      : { int4: "INTEGER", float4: "REAL" };
  return names[type] ?? type.toUpperCase();
}
export type Workspace = {
  dialect?: Dialect;
  native?: boolean;
  id: string;
  name: string;
  mode: string;
  locked?: boolean;
  host?: string;
  db?: string;
  created: string;
};
export function workspaceSlug(name: string) {
  return (
    name
      .normalize("NFC")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-|-$/g, "") || "workspace"
  );
}
export function workspaceUrl(workspace: Workspace, list: Workspace[]) {
  const slug = workspaceSlug(workspace.name);
  const duplicate = list.some(
    (item) => item.id !== workspace.id && workspaceSlug(item.name) === slug,
  );
  return (
    "/workspaces/" +
    encodeURIComponent(slug) +
    (duplicate ? "?id=" + encodeURIComponent(workspace.id) : "")
  );
}
export function resolveWorkspace(url: URL, list: Workspace[]) {
  const segment = url.pathname.match(/^\/workspaces\/([^/]+)\/?$/)?.[1];
  if (!segment) return undefined;
  let slug: string;
  try {
    slug = decodeURIComponent(segment);
  } catch {
    return undefined;
  }
  const id = url.searchParams.get("id");
  const matches = list.filter(
    (item) =>
      workspaceSlug(item.name) === slug && (id === null || item.id === id),
  );
  return matches.length === 1 ? matches[0] : undefined;
}
export type Table = {
  id: string;
  name: string;
  schema: string;
  columns: {
    name: string;
    type: string;
    required: boolean;
    identity?: boolean;
    initial: string | null;
  }[];
  pk: string[];
  readable: boolean;
};
export type FK = {
  id: string;
  name: string;
  from: string[];
  to: string[];
  parent: string;
  child: string;
  action: string;
  onUpdate?: string;
};
export type Catalog = {
  dialect?: Dialect;
  native?: boolean;
  tables: Record<string, Table>;
  relationships: FK[];
  fingerprint: string;
};
export type Effect = {
  id: string;
  table: string;
  key: Row;
  action: string;
  changes: Row;
};
export type Link = {
  source: string;
  target: string;
  action: string;
  constraint: string;
};
export type Report = {
  status: string;
  effects: Effect[];
  edges: Link[];
  summary: Record<string, number>;
  warnings: string[];
  blockers: string[];
};
export type Preview = {
  tableId: string;
  keys: Row[];
  overrides: Record<string, string>;
  fingerprint: string;
  operation: "DELETE";
};
export type Result = {
  baseline: Report;
  alternative?: Report;
  request: Preview;
  snapshot: string;
  state: string;
  fingerprint: string;
};
export const actions = [
  "CASCADE",
  "RESTRICT",
  "NO ACTION",
  "SET NULL",
  "SET DEFAULT",
];
export const label = (row: Row) =>
  Object.entries(row)
    .map(([k, v]) => k + " = " + (v ?? "NULL"))
    .join(", ");
const requestErrors: Record<number, string> = {
  400: "Check the values you entered and try again.",
  401: "Please log in again.",
  403: "You don’t have access. Check which account you’re using.",
  404: "This item could not be found. It may have been removed.",
  409: "The data changed. Refresh before making another change.",
  413: "The request is too large. Try fewer rows or smaller values.",
  429: "Too many requests. Wait a moment before trying again.",
  500: "DeleteLens ran into a server error. Try again in a moment.",
  502: "The server is temporarily unreachable. Try again shortly.",
  503: "The service is temporarily unavailable. Try again shortly.",
  504: "The server took too long to respond.",
};
async function request(path: string, options: RequestInit = {}) {
  const writing = options.method === "POST";
  const caution = writing
    ? " Check whether the change took effect before submitting again."
    : "";
  let response: Response, text: string;
  try {
    if (cloud) return { ...(await cloudRequest(path, options)), caution };
    response = await fetch(path, {
      ...options,
      signal: AbortSignal.timeout(writing ? 95000 : 30000),
    });
    text = await response.text();
  } catch (e) {
    const reason =
      e instanceof Error && e.name === "TimeoutError"
        ? "The request timed out."
        : navigator.onLine === false
          ? "You’re offline. Reconnect to continue."
          : "Couldn’t reach DeleteLens. Check your connection.";
    throw Error(reason + caution);
  }
  return { response, text, caution };
}
async function csrf() {
  const { response, text } = await request("/session/token", {
    cache: "no-store",
  });
  if (!response.ok) throw Error("Cannot start secure session");
  try {
    const { token } = JSON.parse(text);
    if (typeof token === "string" && token) return token;
  } catch {}
  throw Error("Couldn’t verify your session. Reload to sign in again.");
}
export async function signOut() {
  if (cloud) {
    await api("/auth/logout", {});
    localStorage.setItem("dl-account-change", crypto.randomUUID());
    location.replace("/?auth=login");
    return;
  }
  const { response } = await request("/session/logout", {
    method: "POST",
    headers: { "X-CSRF-TOKEN": await csrf() },
  });
  if (!response.ok) throw Error("Could not end this session");
  location.replace("/login.html?out");
}
export async function api<T = any>(url: string, data?: unknown): Promise<T> {
  if (cloud && url.startsWith("/guest/"))
    return (await import("./guest")).guestApi(url, data) as Promise<T>;
  const {
    response: res,
    text,
    caution,
  } = await request(
    "/api" + url,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(cloud
              ? { "X-DeleteLens": "workspace" }
              : { "X-CSRF-TOKEN": await csrf() }),
          },
          body: JSON.stringify(data),
        },
  );
  if (cloud && res.status === 401 && !url.startsWith("/auth/")) {
    window.dispatchEvent(new Event("dl-expired"));
    throw Error("Log in to continue.");
  }
  if (cloud && res.redirected)
    throw Error("Your Vercel session has expired. Reload the page to sign in.");
  if (!cloud && (res.status === 401 || res.redirected)) {
    window.location.replace("/login.html");
    throw Error("Sign in again");
  }
  window.dispatchEvent(new Event("dl-session"));
  let body = null;
  try {
    if (text) body = JSON.parse(text);
  } catch {
    if (res.ok)
      throw Error("The server returned an unexpected response." + caution);
  }
  if (!res.ok) {
    if (res.status < 500 && typeof body?.message === "string" && body.message)
      throw Error(body.message);
    throw Error(
      (requestErrors[res.status] || "Couldn’t complete the request.") +
        (res.status >= 500 ? caution : ""),
    );
  }
  if (data === undefined && body == null)
    throw Error("The server returned an empty response. Try again.");
  return body;
}
export const useNotice = create<{
  message: string;
  show: (message: string) => void;
}>((set) => ({ message: "", show: (message) => set({ message }) }));
export function fail(e: unknown) {
  useNotice
    .getState()
    .show(e instanceof Error ? e.message : "Something went wrong");
}
export function paths(
  id: string,
  edges: Link[],
  seen: string[] = [],
  budget = { left: 200 },
): string[][] {
  if (--budget.left < 0 || seen.includes(id) || seen.length > 30) return [];
  const incoming = edges.filter((e) => e.target === id);
  if (!incoming.length) return [[id]];
  return incoming
    .slice(0, 8)
    .flatMap((e) =>
      paths(e.source, edges, [...seen, id], budget).map((p) => [...p, id]),
    )
    .slice(0, 10);
}
