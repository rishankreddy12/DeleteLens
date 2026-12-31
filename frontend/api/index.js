import { nativeRequest } from "../cloud/native.mjs";
import { change } from "../cloud/structure.mjs";
import { worksheet } from "../cloud/worksheet.mjs";
import { waitUntil } from "@vercel/functions";
import { randomUUID } from "node:crypto";
import { catalog, table, check, browse, edit } from "../cloud/schema.mjs";
import {
  initialize,
  transaction,
  readers,
  workspace,
  create,
  schemaOf,
  removeOwned,
  db,
  changeState,
  enqueue,
  preview,
} from "../cloud/store.mjs";
import { validate } from "../cloud/analyze.mjs";
import { authenticate, otpRelay } from "../cloud/auth.mjs";
import { share, importStructure } from "../cloud/sharing.mjs";
import { forwardToSpring, USE_STANDBY } from "../cloud/spring.mjs";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const errors = {
  "2BP01":
    "Other objects depend on this structure. Remove or update those relationships first.",
  "55P03": "Table is busy. Please try again.",
  42846: "These types cannot be converted directly.",
  "42P16": "The selected columns cannot form this key.",
  23001: "A foreign key restricts this change.",
  42701: "Column already exists.",
  22007: "Invalid date or timestamp.",
  22003: "Number outside the supported range.",
  22001: "Value exceeds the column length.",
  23505: "Duplicate key.",
  23503: "Referenced key not found.",
  23502: "A required field is missing.",
  42830: "Referenced columns must be unique.",
  "42P07": "This table already exists.",
  42501: "Insufficient database privileges.",
  42804: "Column types must match.",
  57014: "Query timed out.",
  "22P02": "Invalid typed value.",
};
export async function dispatch(method, path, params, b, background, account) {
  check(account && uuid.test(account.id), "Log in to continue.", 401);
  const post = method === "POST";
  check(post || method === "GET", "Unsupported method.", 405);
  await initialize();
  if (path === "workspaces/import" && post) return importStructure(account, b);
  if (path === "workspaces")
    return post
      ? create(b, account)
      : (
          await db(
            "select id,name,mode,dialect,native_state is not null as native,source as host,created from dl_private.workspaces where account_id=$1 order by created desc",
            [account.id],
          )
        ).rows;
  if (path === "connections/test" && post) {
    check(
      account.owner,
      "No external source configured for this account.",
      403,
    );
    check(
      b.source && readers().includes(b.source),
      "Choose a configured read-only source.",
    );
    await transaction(b.source, false, (c) => catalog(c, null));
    return { verified: true };
  }
  const [kind, id, ...rest] = path.split("/"),
    action = rest.join("/");
  check(uuid.test(id), "Not found.", 404);
  if (kind === "simulations") {
    const workspaceId = params.get("workspace");
    check(uuid.test(workspaceId));
    await workspace(workspaceId, account);
    if (action === "cancel" && post) {
      await changeState({ id: workspaceId }, id, { state: "CANCELLED" });
      return {};
    }
    check(!post && (!action || action === "graph"));
    const {
      rows: [rec],
    } = await db(
      "select body,created<now()-interval '100 seconds' as expired from dl_private.history where id=$1 and workspace=$2",
      [id, workspaceId],
    );
    check(rec, "Report not found.", 404);
    if (rec.body.state === "RUNNING" && rec.expired) {
      await changeState({ id: workspaceId }, id, { state: "INTERRUPTED" });
      return { state: "INTERRUPTED" };
    }
    if (action === "graph" && rec.body.state === "DONE") {
      const variant = params.get("variant") || "baseline",
        offset = Number(params.get("offset") || 0),
        limit = Number(params.get("limit") || 300);
      check(
        ["baseline", "alternative"].includes(variant) &&
          Number.isInteger(offset) &&
          offset >= 0 &&
          Number.isInteger(limit) &&
          limit > 0 &&
          limit <= 1000,
      );
      const report = rec.body[variant];
      check(report);
      return {
        effects: report.effects.slice(offset, offset + limit),
        edges: report.edges.slice(offset, offset + limit),
        effectsTotal: report.effects.length,
        edgesTotal: report.edges.length,
      };
    }
    return rec.body;
  }
  check(kind === "workspaces", "Not found.", 404);
  if (action === "delete" && post) {
    await transaction(null, true, (c) =>
      removeOwned(c, account.id, id, b.confirmation),
    );
    return { deleted: true };
  }
  const w = await workspace(id, account),
    schema = schemaOf(w);
  if (action === "share") return share(w, method, b);
  if (action === "settings" && post) {
    check(typeof b.name === "string" && b.name.trim() && b.name.length <= 100);
    await db("update dl_private.workspaces set name=$1 where id=$2", [
      b.name.trim(),
      id,
    ]);
    return {};
  }
  if (action === "simulations" && !post)
    return (
      await db(
        "select id,created,kind,body->>'name' as name,body->'baseline'->>'status' as status,body->>'state' as state from dl_private.history where workspace=$1 order by created desc limit 100",
        [id],
      )
    ).rows;
  if (post && ["simulations", "comparisons"].includes(action)) {
    const job = await enqueue(w, b);
    background(preview(w, job, b));
    return { id: job };
  }
  if (post && action === "scenarios") {
    check(typeof b.name === "string" && b.name.trim() && b.name.length <= 100);
    if (w.native_state) validate(w.native_state.cat, b.request);
    else
      await transaction(w.source, false, async (c) =>
        validate(await catalog(c, schema, w.dialect), b.request),
      );
    const key = randomUUID();
    await db(
      "insert into dl_private.history(id,workspace,kind,body) values($1,$2,'SCENARIO',$3::jsonb)",
      [key, id, JSON.stringify({ name: b.name.trim(), request: b.request })],
    );
    return { id: key };
  }
  const schemaRequest =
    (action === "schema" && !post) || (action === "schema/refresh" && post);
  const rows = /^tables\/([0-9]+)\/rows$/.exec(action);
  const write = post && !schemaRequest;
  check(
    schemaRequest ||
      rows ||
      (post &&
        ["tables", "relationships", "worksheet", "schema/change"].includes(
          action,
        )),
    "Not found.",
    404,
  );
  if (w.native_state)
    return transaction(null, true, (c) =>
      nativeRequest(c, w, action, b, params, write),
    );
  if (write) check(w.mode === "SANDBOX" && schema, "Read-only workspace.", 403);
  return transaction(w.source, write, async (c) => {
    if (action === "worksheet")
      await c.query("set transaction isolation level repeatable read");
    if (write)
      await c.query(
        "select pg_advisory_xact_lock(hashtextextended($1::text,0))",
        [id],
      );
    const cat = await catalog(c, schema, w.dialect);
    if (action === "schema/change") {
      const result = await change(c, schema, cat, b);
      if (result.applied)
        await c.query(
          "insert into dl_private.events(workspace,action) values($1,$2)",
          [id, "schema/" + result.operation],
        );
      return result;
    }
    if (schemaRequest) {
      // The opening page and the catalog share one read-only snapshot.
      if (!post && schema && params.get("initial") === "1") {
        const first = Object.values(cat.tables)[0];
        if (first?.readable) {
          const page = await browse(
            c,
            table(cat, first.id),
            new URLSearchParams(),
          );
          const response = { ...cat, initial: { id: first.id, page } };
          if (Buffer.byteLength(JSON.stringify(response)) < 4100000)
            return response;
        }
      }
      return cat;
    }
    if (!write) return browse(c, table(cat, rows[1]), params);
    const response =
      action === "worksheet"
        ? await worksheet(c, schema, cat, b)
        : await edit(c, schema, cat, action, b);
    await c.query(
      "insert into dl_private.events(workspace,action) values($1,$2)",
      [id, action],
    );
    return response ?? {};
  });
}
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    // Public production uses application sessions. Preview deployments cannot access the API.
    check(
      process.env.VERCEL_ENV === "production" &&
        process.env.VERCEL_PROJECT_ID === "prj_2XOsYaLCZ6WltO3t3joEuJINrrHm",
      "Only the protected production project can access the API.",
      403,
    );
    const base = "https://" + req.headers.host;
    const url = new URL(req.url, base);
    if (
      url.pathname === "/api/internal/otp" ||
      (["/api", "/api/index"].includes(url.pathname) &&
        url.searchParams.get("route") === "internal/otp")
    )
      return await otpRelay(req, res, waitUntil);
    check(
      !req.headers.origin || req.headers.origin === base,
      "Origin rejected.",
      403,
    );
    if (req.method === "POST") {
      check(
        req.headers.origin === base &&
          req.headers["x-deletelens"] === "workspace" &&
          req.headers["content-type"]?.startsWith("application/json"),
        "Origin rejected.",
        403,
      );
      check(
        Number(req.headers["content-length"] || 0) <= 524288,
        "Request too large.",
        413,
      );
    }
    const path =
      url.pathname === "/api/index" || url.pathname === "/api"
        ? url.searchParams.get("route")
        : url.pathname.replace(/^\/api\//, "");
    check(path && !path.includes(".."), "Not found.", 404);
    // Only a slow readiness check can select standby. Once a request goes
    // to Spring, every result (including an exception) is final.
    if (process.env.DL_API_BACKEND === "spring") {
      const result = await forwardToSpring(req, res, path, url);
      if (result !== USE_STANDBY) return result;
    }
    const auth = await authenticate(req, res, path);
    const out = auth.account
      ? await dispatch(
          req.method,
          path,
          url.searchParams,
          req.body || {},
          waitUntil,
          auth.account,
        )
      : auth;
    const text = JSON.stringify(out);
    check(
      Buffer.byteLength(text) < 4100000,
      "Response too large. Narrow the selection.",
      413,
    );
    res
      .status(200)
      .setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(text);
  } catch (e) {
    const status =
      Number.isInteger(e.status) && e.status >= 400 && e.status < 600
        ? e.status
        : errors[e.code]
          ? 400
          : 503;
    if (status === 503)
      console.error(
        "DeleteLens database request unavailable",
        String(e.code || "configuration").slice(0, 10),
      );
    if (status === 429 && e.retryAfter)
      res.setHeader("Retry-After", String(e.retryAfter));
    res.status(status).json({
      message: e.status
        ? e.message
        : errors[e.code] ||
          "Database unavailable. Verify the production connection and permissions.",
    });
  }
}
