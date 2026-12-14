import {
  randomBytes,
  randomUUID,
  createHash,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { db, initialize, readers, transaction, removeOwned } from "./store.mjs";
import { check } from "./schema.mjs";

const derive = promisify(scrypt);
const cookieName = "__Host-dl_session";
const lifetime = 12 * 60 * 60;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const random = () => randomBytes(32).toString("base64url");
const scheme = "scrypt$131072$8$1";
// Only the digest is deployed. The one-time migration secret stays on the owner's PC.
const legacyDigest =
  process.env.NODE_ENV === "test" && !process.env.VERCEL
    ? process.env.DL_TEST_CLAIM_HASH
    : "d5d7510ae95fdf2bd0f1a9fed38b9bb2a850cb670e347021cb93d94b3eda65ac";
async function hash(password, salt) {
  return derive(password, salt, 64, {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 160 * 1024 * 1024,
  });
}
function cookie(res, token) {
  res.setHeader(
    "Set-Cookie",
    cookieName +
      "=" +
      token +
      "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
      (token ? lifetime : 0),
  );
}
async function throttle(key, max, seconds = 900) {
  const {
    rows: [row],
  } = await db(
    `insert into dl_private.auth_limits as a(bucket,attempts,expires)
 values($1,1,now()+$2::int*interval '1 second') on conflict(bucket) do update set
 attempts=case when a.expires<=now() then 1 else a.attempts+1 end,
 expires=case when a.expires<=now() then excluded.expires else a.expires end returning attempts,ceil(extract(epoch from expires-now()))::int as retry`,
    [digest(key), seconds],
  );
  if (row.attempts > max)
    throw Object.assign(
      Error("Too many requests. Try again in " + row.retry + " seconds."),
      { status: 429, retryAfter: row.retry },
    );
}

export async function authenticate(req, res, path) {
  await initialize();
  const token = (req.headers.cookie || "").match(
    /(?:^|;\s*)__Host-dl_session=([A-Za-z0-9_-]{43})(?:;|$)/,
  )?.[1];
  const tokenHash = token ? digest(token) : null;
  const post = req.method === "POST";
  const ip = String(
    req.headers["x-vercel-forwarded-for"] ||
      req.socket?.remoteAddress ||
      "local",
  )
    .split(",")[0]
    .trim();
  const lane = post ? "write" : "read";
  await throttle("api:" + lane + ":" + ip, post ? 90 : 480, 60);
  if (Math.random() < 0.01)
    await db("delete from dl_private.auth_limits where expires<=now()");
  if (path === "auth/logout" && post) {
    if (tokenHash)
      await db("delete from dl_private.sessions where token_hash=$1", [
        tokenHash,
      ]);
    cookie(res, "");
    return { authenticated: false };
  }
  if (post && (path === "auth/signup" || path === "auth/login")) {
    const signup = path === "auth/signup";
    const { email: raw, password } = req.body ?? {};
    check(
      typeof raw === "string" &&
        raw.length <= 254 &&
        /^[^\s@\x00]+@[^\s@\x00]+\.[^\s@\x00]+$/.test(raw.trim()),
      "Enter a valid email address.",
    );
    const email = raw.trim().toLowerCase();
    // Keep verifying previously issued longer passphrases without truncating them.
    const length = typeof password === "string" ? [...password].length : 0;
    check(
      length >= 5 && length <= (signup ? 20 : 256),
      signup
        ? "Use 5–20 characters for your password."
        : "Enter a valid password.",
    );
    await throttle("ip:" + ip, 30);
    await throttle("login:" + email, 10);
    const {
      rows: [record],
    } = await db(
      "select id,password_hash,owner from dl_private.accounts where email=$1",
      [email],
    );
    const parts = record?.password_hash.split("$");
    const salt = signup || !record ? random() : parts[4];
    const key = await hash(password, salt);
    if (!signup) {
      const valid = timingSafeEqual(
        key,
        record ? Buffer.from(parts[5], "base64url") : Buffer.alloc(64),
      );
      check(
        valid && record && parts.slice(0, 4).join("$") === scheme,
        "Incorrect email or password.",
        401,
      );
    }
    const next = random();
    await transaction(null, true, async (c) => {
      const id = signup ? randomUUID() : record.id;
      if (signup) {
        const added = await c.query(
          "insert into dl_private.accounts(id,email,password_hash) values($1,$2,$3) on conflict do nothing",
          [id, email, scheme + "$" + salt + "$" + key.toString("base64url")],
        );
        check(
          added.rowCount === 1,
          "Unable to register this email. Try logging in.",
          409,
        );
      }
      await c.query(
        "delete from dl_private.sessions where expires<=now() or token_hash=$1",
        [tokenHash],
      );
      await c.query(
        "delete from dl_private.auth_limits where expires<=now() or bucket=$1",
        [digest("login:" + email)],
      );
      await c.query(
        "insert into dl_private.sessions(token_hash,account,expires) values($1,$2,now()+$3::int * interval '1 second')",
        [digest(next), id, lifetime],
      );
    });
    cookie(res, next);
    return {
      authenticated: true,
      email,
      readers: !signup && record.owner ? readers() : [],
    };
  }
  let account;
  if (tokenHash) {
    const { rows } = await db(
      "select a.email,a.id,a.owner from dl_private.sessions s join dl_private.accounts a on a.id=s.account where s.token_hash=$1 and s.expires>now()",
      [tokenHash],
    );
    account = rows[0];
  }
  if (account)
    await throttle("user:" + lane + ":" + account.id, post ? 60 : 360, 60);
  if (path === "session" && !post) {
    if (account)
      return {
        authenticated: true,
        email: account.email,
        readers: account.owner ? readers() : [],
      };
    return { authenticated: false, canSignUp: true };
  }
  check(account, "Log in to continue.", 401);
  if (path === "auth/delete" && post) {
    const { confirmation, password } = req.body ?? {};
    check(confirmation === account.email, "Enter your account email exactly.");
    check(
      typeof password === "string" &&
        password.length &&
        [...password].length <= 256,
      "Enter your current password.",
    );
    await throttle("delete:" + account.id, 5);
    const {
      rows: [record],
    } = await db("select password_hash from dl_private.accounts where id=$1", [
      account.id,
    ]);
    check(record, "Log in again.", 401);
    const parts = record.password_hash.split("$");
    const key = await hash(password, parts[4]);
    check(
      parts.slice(0, 4).join("$") === scheme &&
        timingSafeEqual(key, Buffer.from(parts[5], "base64url")),
      "Incorrect password.",
      403,
    );
    await transaction(null, true, async (c) => {
      const {
        rows: [locked],
      } = await c.query(
        "select a.owner from dl_private.accounts a join dl_private.sessions s on s.account=a.id where a.id=$1 and a.password_hash=$2 and s.token_hash=$3 and s.expires>now() for update of a,s",
        [account.id, record.password_hash, tokenHash],
      );
      check(locked, "Session expired. Please log in again.", 401);
      // Removing the original owner must never reactivate the migration code.
      if (locked.owner)
        await c.query(
          "insert into dl_private.legacy_claim values(true) on conflict do nothing",
        );
      await removeOwned(c, account.id, null);
      await c.query(
        "delete from dl_private.auth_limits where bucket=any($1::text[])",
        [
          [
            digest("login:" + account.email),
            digest("delete:" + account.id),
            digest("claim:" + account.id),
          ],
        ],
      );
      await c.query("delete from dl_private.accounts where id=$1", [
        account.id,
      ]);
    });
    cookie(res, "");
    return { deleted: true };
  }
  if (path === "auth/claim" && post) {
    await throttle("claim:" + account.id, 5);
    const code = req.body?.code;
    check(
      legacyDigest &&
        typeof code === "string" &&
        code.length === 43 &&
        timingSafeEqual(
          Buffer.from(digest(code), "hex"),
          Buffer.from(legacyDigest, "hex"),
        ),
      "The import code is invalid or already used.",
      403,
    );
    return transaction(null, true, async (c) => {
      await c.query("select pg_advisory_xact_lock(480721136)");
      const existing = await c.query(
        "select 1 from dl_private.accounts where owner union all select 1 from dl_private.legacy_claim",
      );
      check(
        !existing.rowCount,
        "The import code is invalid or already used.",
        403,
      );
      await c.query("insert into dl_private.legacy_claim values(true)");
      await c.query("update dl_private.accounts set owner=true where id=$1", [
        account.id,
      ]);
      const moved = await c.query(
        "update dl_private.workspaces set account_id=$1 where account_id is null",
        [account.id],
      );
      return { imported: moved.rowCount };
    });
  }
  return { account };
}
