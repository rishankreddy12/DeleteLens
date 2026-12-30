import { collect } from "../../frontend/cloud/native.mjs";
export { schemaOf, createWorkspace } from "../../frontend/cloud/workspaces.mjs";

export function invoke(operation, ...args) {
  const { error, result } = JSON.parse(
    host.invoke(operation, JSON.stringify(args)),
  );
  if (error) throw Object.assign(new Error(error.message), error);
  return result;
}
export const randomUUID = () => invoke("uuid");
export const randomBytes = (size) => ({
  toString: () => invoke("token", size),
});
export const createHash = () => ({
  update: (value) => ({ digest: () => invoke("digest", value) }),
});
export const engines = () => invoke("engines");
export const readers = () => invoke("readers");
export const eraseVersion = async (...args) => invoke("erase", ...args);
export async function withEngine(dialect, old, rev, fn) {
  const mysql = dialect === "MySQL";
  const table = (version, t) =>
    mysql ? "`dl_" + version + "_" + t.id + "`" : "`" + t.name + "`";
  invoke("nativeOpen", dialect, old, rev);
  try {
    return await fn({
      mysql,
      name: (t) => table(rev, t),
      prior: (t) => (mysql ? "" : "prior.") + table(old, t),
      run: async (sql, args = []) => invoke("nativeQuery", sql, args).rows,
      save: async () => invoke("save"),
    });
  } finally {
    invoke("nativeClose");
  }
}
const query = async (scope, sql, args = []) =>
  typeof sql === "string"
    ? invoke(scope, sql, args, false)
    : invoke(scope, sql.text, sql.values ?? [], sql.rowMode === "array");
export const db = (...args) => query("db", ...args);
export async function transaction(reader, write, fn) {
  const client = { query: (...args) => query("query", ...args) };
  invoke("begin", reader, write);
  let committing = false;
  try {
    const result = await fn(client);
    committing = true;
    invoke("commit");
    if (client.collectNative)
      await collect(db).catch(() => console.error("Cleanup deferred"));
    return result;
  } catch (e) {
    invoke("rollback");
    if (!committing && client.nativeRollback)
      await Promise.allSettled(client.nativeRollback.map((fn) => fn()));
    throw e;
  }
}
