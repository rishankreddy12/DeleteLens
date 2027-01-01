package com.deletelens.cloud;

import static com.deletelens.cloud.Accounts.*;
import static com.deletelens.cloud.ApiError.*;

import com.fasterxml.jackson.databind.*;
import jakarta.servlet.http.*;
import java.util.*;
import java.util.concurrent.ExecutorService;
import org.springframework.web.bind.annotation.*;

@RestController
class ApiController {

  final Db db;
  final Accounts accounts;
  final WorkspaceEngine engine;
  final StorageCheck storageCheck;
  final ExecutorService tasks;
  final String key = System.getenv("DL_GATEWAY_KEY");
  final String origin = System.getenv().getOrDefault(
    "DL_ORIGIN",
    "https://deletelens.vercel.app"
  );
  final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(getClass());
  static final String ID = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}";

  ApiController(
    Db db,
    Accounts accounts,
    WorkspaceEngine engine,
    StorageCheck storageCheck,
    ExecutorService tasks
  ) {
    this.db = db;
    this.accounts = accounts;
    this.engine = engine;
    this.storageCheck = storageCheck;
    this.tasks = tasks;
    if (key == null || key.length() < 32) throw new IllegalStateException(
      "DL_GATEWAY_KEY required"
    );
  }

  // Keep Render's configured health path separate from the on-demand
  // application request. Health checks alone may not wake a free instance.
  @GetMapping({ "/healthz", "/startup", "/" })
  Object health() {
    return Map.of(
      "status",
      db.source.getJdbcUrl() == null ? "awaiting_configuration" : "up"
    );
  }

  private long nextProbe;
  private boolean available;

  // Coalesce wake-ups across browser tabs and cap database load on this public URL.
  private synchronized boolean databaseAvailable() {
    if (System.currentTimeMillis() < nextProbe) return available;
    try {
      available =
        db.source.getJdbcUrl() != null &&
        db
          .one("select to_regclass('dl_private.accounts') is not null as ready")
          .path("ready")
          .asBoolean();
    } catch (Exception unavailable) {
      available = false;
    }
    nextProbe = System.currentTimeMillis() + (available ? 5000 : 1500);
    return available;
  }

  @GetMapping("/api/health")
  Object healthApi(HttpServletResponse response) {
    response.setHeader("Cache-Control", "no-store");
    if (databaseAvailable()) return Map.of("status", "up");
    response.setStatus(503);
    response.setHeader("Retry-After", "3");
    return Map.of("status", "starting");
  }

  @GetMapping("/readyz")
  Object readiness(HttpServletRequest request, HttpServletResponse response) {
    response.setHeader("Cache-Control", "no-store");
    if (!Secrets.same(key, request.getHeader("X-DL-Gateway"))) {
      response.setStatus(403);
      return Map.of("status", "denied");
    }
    if ("true".equals(request.getParameter("deep"))) {
      var checks = storageCheck.inspect();
      boolean ready = checks.values().stream().allMatch(Boolean::booleanValue);
      if (!ready) response.setStatus(503);
      return Map.of(
        "status",
        ready ? "verified" : "incomplete",
        "storage",
        checks
      );
    }
    try {
      if (
        db.source.getJdbcUrl() != null &&
        db
          .one(
            "select to_regclass('dl_private.accounts') is not null and to_regclass('dl_private.workspaces') is not null and to_regclass('dl_private.history') is not null as ready"
          )
          .path("ready")
          .asBoolean()
      ) return Map.of("status", "ready", "engines", engine.storage.engines());
    } catch (Exception unavailable) {
      // Return only the readiness signal, never the driver exception.
    }
    response.setStatus(503);
    return Map.of("status", "unavailable");
  }

  @RequestMapping("/api/**")
  void handle(
    HttpServletRequest request,
    HttpServletResponse response
  ) throws Exception {
    response.setHeader("Cache-Control", "private, no-store");
    response.setContentType("application/json;charset=utf-8");
    try {
      check(
        Secrets.same(key, request.getHeader("X-DL-Gateway")),
        403,
        "Origin rejected."
      );
      String method = request.getMethod(),
        site = request.getHeader("Origin");
      check(db.source.getJdbcUrl() != null, 503, "Database is not configured.");
      boolean post = method.equals("POST");
      check(post || method.equals("GET"), 405, "Unsupported method.");
      check(
        (site == null && !post) || origin.equals(site),
        403,
        "Origin rejected."
      );
      String ip = request.getHeader("X-DL-IP");
      // The Vercel rewrite overwrites this marker and the gateway key together.
      if ("vercel".equals(ip)) {
        ip = request.getHeader("X-Vercel-Forwarded-For");
        if (ip == null) ip = request.getHeader("X-Forwarded-For");
        if (ip != null) ip = ip.split(",", 2)[0].strip();
      }
      check(
        ip != null && ip.matches("[\\da-fA-F:.]{2,64}"),
        403,
        "Origin rejected."
      );
      String lane = post ? "write" : "read";
      accounts.limit("api:" + lane + ":" + ip, post ? 90 : 480, 60);
      if (Secrets.RANDOM.nextInt(100) == 0) db.rows(
        "delete from dl_private.auth_limits where expires<=now()"
      );
      String path = request.getRequestURI().substring(5);
      check(
        path.matches("[a-zA-Z0-9/-]+") && !path.contains("//"),
        404,
        "Not found."
      );
      JsonNode body = db.json.createObjectNode();
      if (post) {
        check(
          "workspace".equals(request.getHeader("X-DeleteLens")) &&
            request.getContentType() != null &&
            request
              .getContentType()
              .split(";")[0]
              .trim()
              .equalsIgnoreCase("application/json"),
          403,
          "Origin rejected."
        );
        byte[] bytes = request.getInputStream().readNBytes(524289);
        check(bytes.length <= 524288, 413, "Request too large.");
        if (bytes.length > 0) body = db.json.readTree(bytes);
        require(body != null && body.isObject());
      }
      Map<String, String> params = new HashMap<>();
      request.getParameterMap().forEach((k, v) -> params.put(k, v[0]));
      Object result = dispatch(
        path,
        method,
        body,
        params,
        ip,
        cookieHash(request),
        response
      );
      byte[] payload = db.json.writeValueAsBytes(result);
      check(
        payload.length < 4100000,
        413,
        "Response too large. Narrow the selection."
      );
      response.getOutputStream().write(payload);
    } catch (Exception ex) {
      ApiError error =
        ex instanceof ApiError e
          ? e
          : ex instanceof com.fasterxml.jackson.core.JsonProcessingException
            ? new ApiError(400, "Invalid JSON.")
            : ApiError.database(
                ex instanceof java.sql.SQLException sql
                  ? sql.getSQLState()
                  : null
              );
      if (error.status >= 500) log.warn(
        "Cloud request failed ({}, {})",
        ex.getClass().getSimpleName(),
        error.status
      );
      response.setStatus(error.status);
      if (error.retry > 0) response.setHeader("Retry-After", "" + error.retry);
      db.json.writeValue(
        response.getOutputStream(),
        Map.of("message", error.getMessage())
      );
    }
  }

  Object dispatch(
    String path,
    String method,
    JsonNode body,
    Map<String, String> params,
    String ip,
    String hash,
    HttpServletResponse response
  ) throws Exception {
    boolean post = method.equals("POST");
    if (post) switch (path) {
      case "auth/logout" -> {
        if (hash != null) db.rows(
          "delete from dl_private.sessions where token_hash=$1",
          hash
        );
        cookie(response, "");
        return Map.of("authenticated", false);
      }
      case "auth/code" -> {
        accounts.requestCode(body, ip);
        return Map.of("accepted", true);
      }
      case "auth/login", "auth/reset", "auth/signup" -> {
        return accounts.credentials(path, body, ip, hash, response);
      }
    }
    var account =
      hash == null
        ? db.json.missingNode()
        : db.one(
            "select a.id,a.email,a.owner from dl_private.sessions s join dl_private.accounts a on s.account=a.id where s.token_hash=$1 and s.expires>now()",
            hash
          );
    String user = account.path("id").asText(null);
    if (user != null) accounts.limit(
      "user:" + (post ? "write" : "read") + ":" + user,
      post ? 60 : 360,
      60
    );
    if (path.equals("session") && !post) return user == null
      ? Map.of("authenticated", false, "canSignUp", true)
      : accounts.session(
          account.get("email").asText(),
          account.get("owner").asBoolean()
        );
    check(user != null, 401, "Log in to continue.");
    if (path.equals("auth/delete") && post) {
      accounts.delete(account, body, hash);
      cookie(response, "");
      return Map.of("deleted", true);
    }
    if (path.equals("auth/claim") && post) return accounts.claim(account, body);
    var args = new HashMap<String, Object>();
    args.put("account", account);
    args.put("method", method);
    args.put("body", body);
    args.put("params", params);
    if (path.equals("workspaces")) return post
      ? engine.run("create", args)
      : db.rows(
          "select id,name,mode,dialect,native_state is not null as native,source as host,created from dl_private.workspaces where account_id=$1 order by created desc",
          user
        );
    if (path.equals("workspaces/import") && post) return engine.run(
      "import",
      args
    );
    if (path.equals("connections/test") && post) return engine.run(
      "test",
      args
    );
    String[] parts = path.split("/", 3);
    check(parts.length >= 2 && parts[1].matches(ID), 404, "Not found.");
    boolean report = parts[0].equals("simulations");
    check(report || parts[0].equals("workspaces"), 404, "Not found.");
    String action = parts.length == 3 ? parts[2] : "",
      id = report ? params.getOrDefault("workspace", "") : parts[1];
    require(id.matches(ID));
    check(
      !db
        .one(
          "select 1 from dl_private.workspaces where id=$1 and account_id=$2",
          id,
          user
        )
        .isMissingNode(),
      404,
      "Workspace not found."
    );
    if (report) return report(id, parts[1], action, post, params);
    args.put("action", action);
    args.put("id", id);
    if (action.equals("share")) return engine.run("share", args);
    if (action.equals("simulations") && !post) return db.rows(
      "select id,created,kind,body->>'name' as name,body->'baseline'->>'status' as status,body->>'state' as state from dl_private.history where workspace=$1 order by created desc limit 100",
      id
    );
    if (post) switch (action) {
      case "delete" -> {
        return engine.run("delete", args);
      }
      case "settings", "scenarios" -> {
        String name = body.path("name").textValue();
        require(name != null && !name.isBlank() && name.length() <= 100);
        if (action.equals("settings")) {
          db.rows(
            "update dl_private.workspaces set name=$1 where id=$2 and account_id=$3",
            name.strip(),
            id,
            user
          );
          return Map.of();
        }
        engine.run("validate", args);
        String scenario = UUID.randomUUID().toString();
        db.rows(
          "insert into dl_private.history(id,workspace,kind,body) values($1,$2,'SCENARIO',$3::jsonb)",
          scenario,
          id,
          Map.of("name", name.strip(), "request", body.path("request"))
        );
        return Map.of("id", scenario);
      }
      case "simulations", "comparisons" -> {
        String job = engine.run("enqueue", args).asText();
        args.put("job", job);
        tasks.submit(() -> {
          try {
            engine.run("preview", args);
          } catch (Exception e) {
            try {
              finish(id, job, "FAILED");
            } catch (Exception failure) {
              log.warn("Preview finalization deferred");
            }
          }
        });
        return Map.of("id", job);
      }
    }
    check(
      action.matches("tables/[0-9]+/rows") ||
        (post
          ? Set.of(
              "schema/refresh",
              "schema/change",
              "tables",
              "relationships",
              "worksheet"
            ).contains(action)
          : action.equals("schema")),
      404,
      "Not found."
    );
    return engine.run("data", args);
  }

  void finish(String workspace, String id, String state) throws Exception {
    db.rows(
      """
      with finished as (update dl_private.history set body=$3::jsonb where workspace=$1 and id=$2 and body->>'state'='RUNNING' returning id)
      insert into dl_private.events(workspace,action,item) select $1,$4,id from finished
      """,
      workspace,
      id,
      Map.of("state", state),
      state
    );
  }

  Object report(
    String workspace,
    String id,
    String action,
    boolean post,
    Map<String, String> params
  ) throws Exception {
    if (post && action.equals("cancel")) {
      finish(workspace, id, "CANCELLED");
      return Map.of();
    }
    require(!post && (action.isEmpty() || action.equals("graph")));
    var record = db.one(
      "select body,created<now()-interval '100 seconds' as expired from dl_private.history where id=$1 and workspace=$2",
      id,
      workspace
    );
    check(!record.isMissingNode(), 404, "Report not found.");
    var body = record.get("body");
    String state = body.path("state").asText();
    if (state.equals("RUNNING") && record.get("expired").asBoolean()) {
      finish(workspace, id, "INTERRUPTED");
      return Map.of("state", "INTERRUPTED");
    }
    if (!action.equals("graph") || !state.equals("DONE")) return body;
    String variant = params.getOrDefault("variant", "baseline");
    require(
      Set.of("baseline", "alternative").contains(variant) && body.has(variant)
    );
    var graph = body.path(variant);
    int offset, limit;
    try {
      offset = Integer.parseInt(params.getOrDefault("offset", "0"));
      limit = Integer.parseInt(params.getOrDefault("limit", "300"));
    } catch (NumberFormatException e) {
      throw new ApiError(400, "Invalid request.");
    }
    require(offset >= 0 && limit > 0 && limit <= 1000);
    var result = db.json.createObjectNode();
    for (String key : List.of("edges", "effects")) {
      var items = graph.path(key);
      result.put(key + "Total", items.size());
      var slice = result.putArray(key);
      for (
        int i = offset;
        i < items.size() && i - offset < limit;
        i++
      ) slice.add(items.get(i));
    }
    return result;
  }
}
