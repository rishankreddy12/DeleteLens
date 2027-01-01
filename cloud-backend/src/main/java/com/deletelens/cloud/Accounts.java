package com.deletelens.cloud;

import static com.deletelens.cloud.ApiError.*;
import static com.deletelens.cloud.Secrets.*;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.*;
import java.sql.Connection;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.bouncycastle.crypto.generators.SCrypt;
import org.springframework.stereotype.Service;

@Service
class Accounts {

  static final String COOKIE = "__Host-dl_session";
  static final String SCHEME = "scrypt$131072$8$1$";
  static final String INVALID =
    "This code is invalid or expired. Request a new code if needed.";
  static final String CLAIM =
    "d5d7510ae95fdf2bd0f1a9fed38b9bb2a850cb670e347021cb93d94b3eda65ac";
  // One scrypt calculation uses ~128 MiB. Retain the original password cost.
  static final Semaphore HASH_SLOTS = new Semaphore(1);
  final GmailDelivery gmail;
  final Db db;
  final WorkspaceEngine engine;
  final ExecutorService tasks;

  Accounts(
    Db db,
    WorkspaceEngine engine,
    ExecutorService tasks,
    GmailDelivery gmail
  ) {
    this.gmail = gmail;
    // Do not promote a Render revision with a missing mail configuration.
    // The image's build-only class archive has no database URL.
    if (
      System.getenv("RENDER") != null &&
      db.source.getJdbcUrl() != null &&
      !canDeliver()
    ) throw new IllegalStateException("Gmail OAuth and OTP settings required");
    this.db = db;
    this.engine = engine;
    this.tasks = tasks;
  }

  void limit(String key, int max, int seconds) throws Exception {
    var row = db.one(
      """
       insert into dl_private.auth_limits as a(bucket,attempts,expires)
       values($1,1,now()+$2::int*interval '1 second') on conflict(bucket) do update set
       attempts=case when a.expires<=now() then 1 else a.attempts+1 end,
       expires=case when a.expires<=now() then excluded.expires else a.expires end
       returning attempts,ceil(extract(epoch from expires-now()))::int as retry
      """,
      digest(key),
      seconds
    );
    int retry = row.path("retry").asInt();
    if (row.path("attempts").asInt() > max) throw new ApiError(
      429,
      "Too many requests. Try again in " + retry + " seconds.",
      retry
    );
  }

  static String passwordHash(String password, String salt) {
    check(HASH_SLOTS.tryAcquire(), 429, "Login busy. Try again shortly.");
    try {
      return (
        SCHEME +
        salt +
        "$" +
        encode(SCrypt.generate(bytes(password), bytes(salt), 131072, 8, 1, 64))
      );
    } finally {
      HASH_SLOTS.release();
    }
  }

  static boolean matches(String password, String encoded) {
    String[] parts = encoded.split("\\$");
    return same(
      passwordHash(password, parts.length == 6 ? parts[4] : token(32)),
      encoded
    );
  }

  static String cookieHash(HttpServletRequest req) {
    if (req.getCookies() != null) for (var cookie : req.getCookies())
      if (
        COOKIE.equals(cookie.getName()) &&
        cookie.getValue().matches("[a-zA-Z0-9_-]{43}")
      ) return digest(cookie.getValue());
    return null;
  }

  static void cookie(HttpServletResponse response, String value) {
    response.setHeader(
      "Set-Cookie",
      COOKIE +
        "=" +
        value +
        "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
        (value.isEmpty() ? 0 : 43200)
    );
  }

  static String email(JsonNode body) {
    String raw = body.path("email").asText("");
    check(
      raw.length() <= 254 &&
        raw
          .strip()
          .matches(
            "[^\\s@\\x00-\\x1f<>,;]+@[^\\s@\\x00-\\x1f<>,;]+\\.[^\\s@\\x00-\\x1f<>,;]+"
          ),
      400,
      "Enter a valid email address."
    );
    return raw.strip().toLowerCase(Locale.ROOT);
  }

  static String proof(
    String recipient,
    String purpose,
    String nonce,
    String code
  ) throws Exception {
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(
      new SecretKeySpec(bytes(System.getenv("DL_OTP_SECRET")), "HmacSHA256")
    );
    return HexFormat.of().formatHex(
      mac.doFinal(
        bytes(
          String.join(":", "DeleteLens-otp-v1", recipient, purpose, nonce, code)
        )
      )
    );
  }

  private boolean canDeliver() {
    return (
      gmail.configured() &&
      System.getenv().getOrDefault("DL_OTP_SECRET", "").length() >= 32
    );
  }

  void requestCode(JsonNode body, String ip) throws Exception {
    String address = email(body),
      purpose = body.path("purpose").asText();
    require(Set.of("signup", "reset").contains(purpose));
    check(canDeliver(), 503, "Email delivery is unavailable.");
    limit("mail-ip:" + ip, 15, 900);
    limit("mail-delay:" + address, 1, 60);
    limit("mail-address:" + address, 4, 900);
    tasks.submit(() -> {
      try {
        deliver(address, purpose);
      } catch (Exception e) {
        org.slf4j.LoggerFactory.getLogger(Accounts.class).warn(
          "Verification delivery failed"
        );
      }
    });
  }

  void deliver(String address, String purpose) throws Exception {
    var account = db.one(
      "select id from dl_private.accounts where email=$1",
      address
    );
    if (purpose.equals("reset") == account.isMissingNode()) return;
    String code = String.format(Locale.ROOT, "%06d", RANDOM.nextInt(1000000)),
      nonce = UUID.randomUUID().toString(),
      recipient = digest(address);
    db.rows("delete from dl_private.email_codes where expires<=now()");
    db.rows(
      """
      insert into dl_private.email_codes(recipient,purpose,account,nonce,proof,expires)
      values($1,$2,$3,$4,$5,now()+interval '10 minutes')
      on conflict(recipient,purpose) do update set account=excluded.account,nonce=excluded.nonce,proof=excluded.proof,expires=excluded.expires,attempts=0
      """,
      recipient,
      purpose,
      account.path("id").asText(null),
      nonce,
      proof(recipient, purpose, nonce, code)
    );
    try {
      gmail.send(address, purpose, code);
    } catch (Exception ex) {
      db.rows(
        "delete from dl_private.email_codes where recipient=$1 and purpose=$2 and nonce=$3",
        recipient,
        purpose,
        nonce
      );
      throw ex;
    }
  }

  void start(
    Connection c,
    String id,
    String address,
    String old,
    String next
  ) throws Exception {
    db.sql(
      c,
      "delete from dl_private.sessions where expires<=now() or token_hash=$1",
      old
    );
    db.sql(
      c,
      "delete from dl_private.auth_limits where expires<=now() or bucket=$1",
      digest("login:" + address)
    );
    db.sql(
      c,
      "insert into dl_private.sessions(token_hash,account,expires) values($1,$2,now()+interval '12 hours')",
      digest(next),
      id
    );
  }

  Object session(String address, boolean owner) {
    return Map.of(
      "authenticated",
      true,
      "email",
      address,
      "engines",
      engine.storage.engines(),
      "readers",
      owner ? db.readers() : List.of()
    );
  }

  Object credentials(
    String path,
    JsonNode body,
    String ip,
    String old,
    HttpServletResponse response
  ) throws Exception {
    String address = email(body),
      password = body.path("password").textValue();
    boolean login = path.equals("auth/login"),
      reset = path.equals("auth/reset");
    int size =
      password == null ? 0 : password.codePointCount(0, password.length());
    check(
      size >= 5 && size <= (login ? 256 : 20),
      400,
      login
        ? "Enter a valid password."
        : "Use 5–20 characters for your password."
    );
    limit("ip:" + ip, 30, 900);
    String next = token(32);
    if (login) {
      limit("login:" + address, 10, 900);
      var account = db.one(
        "select id,password_hash,owner from dl_private.accounts where email=$1",
        address
      );
      String hash = account.path("password_hash").asText(""),
        id = account.path("id").asText();
      check(matches(password, hash), 401, "Incorrect email or password.");
      db.write(c -> {
        check(
          db
            .sql(
              c,
              "select id from dl_private.accounts where id=$1 and password_hash=$2 for update",
              id,
              hash
            )
            .path("rowCount")
            .asInt() == 1,
          401,
          "Log in again."
        );
        start(c, id, address, old, next);
        return null;
      });
      cookie(response, next);
      return session(address, account.get("owner").asBoolean());
    }
    limit("verification:" + address, 15, 900);
    check(canDeliver(), 503, "Email verification is unavailable.");
    String recipient = digest(address),
      purpose = reset ? "reset" : "signup",
      code = body.path("code").asText("");
    check(
      body.path("code").isTextual() && code.matches("[0-9]{6}"),
      400,
      INVALID
    );
    // Failed guesses must survive rollback of the account transaction.
    var row = db.one(
      "update dl_private.email_codes set attempts=attempts+1 where recipient=$1 and purpose=$2 and expires>now() and attempts<5 returning nonce,proof,account",
      recipient,
      purpose
    );
    String nonce = row.path("nonce").asText();
    check(
      !row.isMissingNode() &&
        same(
          row.path("proof").asText(),
          proof(recipient, purpose, nonce, code)
        ),
      400,
      INVALID
    );
    String hash = passwordHash(password, token(32));
    db.write(c -> {
      check(
        db
          .sql(
            c,
            "delete from dl_private.email_codes where recipient=$1 and purpose=$2 and nonce=$3 and expires>now()",
            recipient,
            purpose,
            nonce
          )
          .path("rowCount")
          .asInt() == 1,
        400,
        INVALID
      );
      if (reset) {
        String id = row.path("account").asText();
        check(
          db
            .sql(
              c,
              "update dl_private.accounts set password_hash=$1 where id=$2 and email=$3",
              hash,
              id,
              address
            )
            .path("rowCount")
            .asInt() == 1,
          400,
          INVALID
        );
        db.sql(c, "delete from dl_private.sessions where account=$1", id);
        db.sql(
          c,
          "delete from dl_private.auth_limits where bucket=$1",
          digest("login:" + address)
        );
      } else {
        String id = UUID.randomUUID().toString();
        check(
          db
            .sql(
              c,
              "insert into dl_private.accounts(id,email,password_hash) values($1,$2,$3) on conflict do nothing",
              id,
              address,
              hash
            )
            .path("rowCount")
            .asInt() == 1,
          400,
          INVALID
        );
        start(c, id, address, old, next);
      }
      return null;
    });
    if (reset) return Map.of("reset", true);
    cookie(response, next);
    return session(address, false);
  }

  void delete(JsonNode account, JsonNode body, String hash) throws Exception {
    String id = account.get("id").asText(),
      address = account.get("email").asText();
    check(
      address.equals(body.path("confirmation").asText()),
      400,
      "Enter your account email exactly."
    );
    String password = body.path("password").asText("");
    require(
      !password.isEmpty() &&
        password.codePointCount(0, password.length()) <= 256
    );
    limit("delete:" + id, 5, 900);
    String saved = db
      .one("select password_hash from dl_private.accounts where id=$1", id)
      .path("password_hash")
      .asText("");
    check(matches(password, saved), 403, "Incorrect password.");
    db.write(c -> {
      var locked = db
        .sql(
          c,
          "select a.owner from dl_private.accounts a join dl_private.sessions s on s.account=a.id where a.id=$1 and a.password_hash=$2 and s.token_hash=$3 and s.expires>now() for update of a,s",
          id,
          saved,
          hash
        )
        .path("rows")
        .path(0);
      check(
        !locked.isMissingNode(),
        401,
        "Session expired. Please log in again."
      );
      if (locked.path("owner").asBoolean()) db.sql(
        c,
        "insert into dl_private.legacy_claim values(true) on conflict do nothing"
      );
      engine.run("removeAll", Map.of("account", account), c);
      db.sql(
        c,
        "delete from dl_private.auth_limits where bucket in ($1,$2,$3)",
        digest("login:" + address),
        digest("delete:" + id),
        digest("claim:" + id)
      );
      db.sql(c, "delete from dl_private.accounts where id=$1", id);
      return null;
    });
    engine.run("cleanup", Map.of());
  }

  Object claim(JsonNode account, JsonNode body) throws Exception {
    String id = account.get("id").asText(),
      message = "The import code is invalid or already used.";
    limit("claim:" + id, 5, 900);
    check(same(digest(body.path("code").asText()), CLAIM), 403, message);
    return db.write(c -> {
      db.sql(c, "select pg_advisory_xact_lock(480721136)");
      check(
        db
          .sql(
            c,
            "select 1 from dl_private.accounts where owner union all select 1 from dl_private.legacy_claim"
          )
          .path("rows")
          .isEmpty(),
        403,
        message
      );
      db.sql(c, "insert into dl_private.legacy_claim values(true)");
      db.sql(c, "update dl_private.accounts set owner=true where id=$1", id);
      return Map.of(
        "imported",
        db
          .sql(
            c,
            "update dl_private.workspaces set account_id=$1 where account_id is null",
            id
          )
          .path("rowCount")
      );
    });
  }
}
