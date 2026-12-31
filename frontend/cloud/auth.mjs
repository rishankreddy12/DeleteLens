import {
  randomBytes,
  randomInt,
  createHmac,
  randomUUID,
  createHash,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import nodemailer from "nodemailer";
import { waitUntil } from "@vercel/functions";
import { engines } from "./native-driver.mjs";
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
export async function throttle(key, max, seconds = 900) {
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

function emailAddress(raw) {
  check(
    typeof raw === "string" &&
      raw.length <= 254 &&
      /^[^\s@\x00-\x1f<>,;]+@[^\s@\x00-\x1f<>,;]+\.[^\s@\x00-\x1f<>,;]+$/.test(
        raw.trim(),
      ),
    "Enter a valid email address.",
  );
  return raw.trim().toLowerCase();
}
function gmailCredentials() {
  const user = process.env.GMAIL_USER?.trim();
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  check(
    user &&
      /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(user) &&
      pass?.length === 16 &&
      process.env.DL_OTP_SECRET?.length >= 32,
    "Email delivery is unavailable.",
    503,
  );
  return { user, pass };
}
function codeProof(recipient, purpose, nonce, code) {
  return createHmac("sha256", process.env.DL_OTP_SECRET)
    .update(["DeleteLens-otp-v1", recipient, purpose, nonce, code].join(":"))
    .digest("hex");
}
async function issueCode(email, purpose) {
  const recipient = digest(email);
  const {
    rows: [user],
  } = await db("select id from dl_private.accounts where email=$1", [email]);
  if ((purpose === "reset") !== Boolean(user)) return;
  const code = String(randomInt(1000000)).padStart(6, "0");
  const nonce = randomUUID();
  await db("delete from dl_private.email_codes where expires<=now()");
  await db(
    `insert into dl_private.email_codes(recipient,purpose,account,nonce,proof,expires)
    values($1,$2,$3,$4,$5,now()+interval '10 minutes')
    on conflict(recipient,purpose) do update set account=excluded.account,nonce=excluded.nonce,
    proof=excluded.proof,expires=excluded.expires,attempts=0`,
    [
      recipient,
      purpose,
      user?.id ?? null,
      nonce,
      codeProof(recipient, purpose, nonce, code),
    ],
  );
  const action =
    purpose === "reset" ? "reset your password" : "verify your email";
  try {
    const auth = gmailCredentials();
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth,
      tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    const result = await transport.sendMail({
      from: { name: "DeleteLens", address: auth.user },
      to: { address: email, name: "" },
      subject: "DeleteLens · " + action,
      text:
        "Use " +
        code +
        " to " +
        action +
        " in DeleteLens. This code expires in 10 minutes. Never share it. If you did not request this, ignore this email.",
    });
    if (result.accepted.length !== 1) throw Error("Delivery failed");
  } catch {
    await db(
      "delete from dl_private.email_codes where recipient=$1 and purpose=$2 and nonce=$3",
      [recipient, purpose, nonce],
    );
    throw Error("Delivery failed");
  }
}
const invalidCode =
  "This code is invalid or expired. Request a new code if needed.";
async function verifiedChallenge(email, purpose, code) {
  check(typeof code === "string" && /^\d{6}$/.test(code), invalidCode);
  const recipient = digest(email);
  // Failed attempts must persist even if the later account transaction rolls back.
  const {
    rows: [row],
  } = await db(
    `update dl_private.email_codes set attempts=attempts+1
    where recipient=$1 and purpose=$2 and expires>now() and attempts<5 returning nonce,proof,account`,
    [recipient, purpose],
  );
  check(
    row &&
      timingSafeEqual(
        Buffer.from(row.proof, "hex"),
        Buffer.from(codeProof(recipient, purpose, row.nonce, code), "hex"),
      ),
    invalidCode,
  );
  return row;
}

// Render Free blocks outbound SMTP. Keep the existing Gmail credentials and
// proof key in Vercel. Spring consumes this exact nonce in its account transaction.
export async function otpRelay(req, res, background) {
  const key = process.env.DL_GATEWAY_KEY;
  const presented = req.headers["x-dl-gateway"];
  check(
    req.method === "POST" &&
      !req.headers.origin &&
      key?.length >= 32 &&
      typeof presented === "string" &&
      timingSafeEqual(Buffer.from(digest(presented)), Buffer.from(digest(key))),
    "Not found.",
    404,
  );
  const email = emailAddress(req.body?.email);
  const { purpose, operation, code } = req.body;
  check(["reset", "signup"].includes(purpose));
  if (operation === "issue") {
    gmailCredentials();
    background(
      issueCode(email, purpose).catch(() =>
        console.error("Verification delivery failed"),
      ),
    );
    return res.status(200).json({ accepted: true });
  }
  check(operation === "verify");
  const { nonce, account } = await verifiedChallenge(email, purpose, code);
  return res.status(200).json({ nonce, account });
}

async function verifyCode(email, purpose, code) {
  const recipient = digest(email);
  const row = await verifiedChallenge(email, purpose, code);
  return async (c) => {
    const used = await c.query(
      "delete from dl_private.email_codes where recipient=$1 and purpose=$2 and nonce=$3 and expires>now()",
      [recipient, purpose, row.nonce],
    );
    check(used.rowCount === 1, invalidCode);
    return row.account;
  };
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
  if (post && path === "auth/code") {
    const email = emailAddress(req.body?.email),
      purpose = req.body?.purpose;
    check(purpose === "signup" || purpose === "reset", "Invalid code request.");
    gmailCredentials();
    await throttle("mail-ip:" + ip, 15);
    await throttle("mail-delay:" + email, 1, 60);
    await throttle("mail-address:" + email, 4);
    // Acknowledge before looking up an account to avoid revealing membership.
    waitUntil(
      issueCode(email, purpose).catch(() =>
        console.error("DeleteLens verification delivery failed"),
      ),
    );
    return { accepted: true };
  }
  if (post && ["auth/signup", "auth/login", "auth/reset"].includes(path)) {
    const signup = path === "auth/signup";
    const reset = path === "auth/reset";
    const { email: raw, password } = req.body ?? {};
    const email = emailAddress(raw);
    // Keep verifying previously issued longer passphrases without truncating them.
    const length = typeof password === "string" ? [...password].length : 0;
    check(
      length >= 5 && length <= (signup || reset ? 20 : 256),
      signup || reset
        ? "Use 5–20 characters for your password."
        : "Enter a valid password.",
    );
    await throttle("ip:" + ip, 30);
    if (signup || reset) {
      await throttle("verification:" + email, 15);
      const consume = await verifyCode(
        email,
        signup ? "signup" : "reset",
        req.body.code,
      );
      const salt = random();
      const encoded =
        scheme +
        "$" +
        salt +
        "$" +
        (await hash(password, salt)).toString("base64url");
      const next = random();
      await transaction(null, true, async (c) => {
        const accountId = await consume(c);
        if (reset) {
          const changed = await c.query(
            "update dl_private.accounts set password_hash=$1 where id=$2 and email=$3",
            [encoded, accountId, email],
          );
          check(changed.rowCount === 1, invalidCode);
          await c.query("delete from dl_private.sessions where account=$1", [
            accountId,
          ]);
          await c.query("delete from dl_private.auth_limits where bucket=$1", [
            digest("login:" + email),
          ]);
        } else {
          const id = randomUUID();
          const added = await c.query(
            "insert into dl_private.accounts(id,email,password_hash) values($1,$2,$3) on conflict do nothing",
            [id, email, encoded],
          );
          check(added.rowCount === 1, invalidCode);
          await startSession(c, id, tokenHash, next, email);
        }
      });
      if (reset) return { reset: true };
      cookie(res, next);
      return { authenticated: true, engines: engines(), email, readers: [] };
    }
    await throttle("login:" + email, 10);
    const {
      rows: [record],
    } = await db(
      "select id,password_hash,owner from dl_private.accounts where email=$1",
      [email],
    );
    const parts = record?.password_hash.split("$");
    const salt = !record ? random() : parts[4];
    const key = await hash(password, salt);
    {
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
      const current = await c.query(
        "select id from dl_private.accounts where id=$1 and password_hash=$2 for update",
        [record.id, record.password_hash],
      );
      check(current.rowCount === 1, "Log in again.", 401);
      await startSession(c, record.id, tokenHash, next, email);
    });
    cookie(res, next);
    return {
      authenticated: true,
      engines: engines(),
      email,
      readers: record.owner ? readers() : [],
    };
  }
  async function startSession(c, id, tokenHash, next, email) {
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
        engines: engines(),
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
