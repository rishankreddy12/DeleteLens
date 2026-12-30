import { nativeRequest, collect } from "../../frontend/cloud/native.mjs";
import { db } from "./bridge.mjs";
import { change } from "../../frontend/cloud/structure.mjs";
import { worksheet } from "../../frontend/cloud/worksheet.mjs";
import {
  catalog,
  table,
  check,
  browse,
  edit,
} from "../../frontend/cloud/schema.mjs";
import {
  create,
  schemaOf,
  removeOwned,
  enqueue,
  preview,
  workspace,
} from "../../frontend/cloud/workspaces.mjs";
import { share, importStructure } from "../../frontend/cloud/sharing.mjs";
import { validate } from "../../frontend/cloud/analyze.mjs";
import { transaction, readers } from "./bridge.mjs";

const actions = {
  cleanup: () => collect(db).catch(() => console.error("Cleanup deferred")),
  create: ({ account, body }) => create(body, account),
  import: ({ account, body }) => importStructure(account, body),
  async test({ account, body }) {
    check(
      account.owner,
      "No external source configured for this account.",
      403,
    );
    check(
      readers().includes(body.source),
      "Choose a configured read-only source.",
    );
    await transaction(body.source, false, (c) => catalog(c, null));
    return { verified: true };
  },
  delete: ({ account, id, body }) =>
    transaction(null, true, async (c) => {
      await removeOwned(c, account.id, id, body.confirmation);
      return { deleted: true };
    }),
  removeAll: ({ account }) =>
    removeOwned(
      { query: async (sql, values) => invoke("query", sql, values, false) },
      account.id,
      null,
    ),
  share: ({ w, method, body }) => share(w, method, body),
  enqueue: ({ w, body }) => enqueue(w, body),
  preview: ({ w, job, body }) => preview(w, job, body),
  async validate({ w, body }) {
    if (w.native_state) validate(w.native_state.cat, body.request);
    else
      await transaction(w.source, false, async (c) =>
        validate(await catalog(c, schemaOf(w), w.dialect), body.request),
      );
  },
  async data({ w, action, body, method, params }) {
    const schema = schemaOf(w),
      schemaRequest = action === "schema" || action === "schema/refresh";
    const write = method === "POST" && !schemaRequest;
    const query = { get: (key) => params[key] ?? null };
    if (w.native_state)
      return transaction(null, true, (c) =>
        nativeRequest(c, w, action, body, query, write),
      );
    if (write)
      check(w.mode === "SANDBOX" && schema, "Read-only workspace.", 403);
    return transaction(w.source, write, async (c) => {
      if (action === "worksheet")
        await c.query("set transaction isolation level repeatable read");
      if (write)
        await c.query(
          "select pg_advisory_xact_lock(hashtextextended($1::text,0))",
          [w.id],
        );
      const cat = await catalog(c, schema, w.dialect);
      if (schemaRequest) {
        const first = Object.values(cat.tables)[0];
        if (
          method === "GET" &&
          schema &&
          params.initial === "1" &&
          first?.readable
        ) {
          const page = await browse(c, table(cat, first.id), {
            get: () => null,
          });
          const response = { ...cat, initial: { id: first.id, page } };
          if (Buffer.byteLength(JSON.stringify(response)) < 4100000)
            return response;
        }
        return cat;
      }
      if (!write) return browse(c, table(cat, action.split("/")[1]), query);
      const result =
        action === "schema/change"
          ? await change(c, schema, cat, body)
          : action === "worksheet"
            ? await worksheet(c, schema, cat, body)
            : await edit(c, schema, cat, action, body);
      if (action !== "schema/change" || result.applied)
        await c.query(
          "insert into dl_private.events(workspace,action) values($1,$2)",
          [
            w.id,
            action === "schema/change" ? "schema/" + result.operation : action,
          ],
        );
      return result;
    });
  },
};
import { invoke } from "./bridge.mjs";
export async function run(operation, json) {
  try {
    const args = JSON.parse(json);
    if (["share", "validate", "data", "enqueue", "preview"].includes(operation))
      args.w = await workspace(args.id, args.account);
    const result = await actions[operation](args);
    globalThis.outcome = JSON.stringify({ result: result ?? {} });
  } catch (error) {
    globalThis.outcome = JSON.stringify({
      error: {
        status: error.status,
        message: error.status ? error.message : undefined,
        code: error.code,
      },
    });
  }
}
