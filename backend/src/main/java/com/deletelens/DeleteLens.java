package com.deletelens;

import static com.deletelens.Catalog.*;
import static com.deletelens.Database.*;

import com.fasterxml.jackson.databind.*;
import java.sql.*;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@SpringBootApplication
@RestController
@RequestMapping("/api")
public class DeleteLens {

  public static void main(String[] args) {
    SpringApplication.run(DeleteLens.class, args);
  }

  private final Database db;
  private final ObjectMapper json;

  public DeleteLens(Database db, ObjectMapper json) {
    this.db = db;
    this.json = json;
  }

  @ExceptionHandler(Exception.class)
  ResponseEntity<?> error(Exception e) {
    if (
      e instanceof org.springframework.dao.EmptyResultDataAccessException
    ) return ResponseEntity.status(404).body(
      Map.of("message", "Workspace or report not found.")
    );
    if (
      e instanceof
        org.springframework.http.converter.HttpMessageNotReadableException
    ) return ResponseEntity.badRequest().body(
      Map.of("message", "Invalid request format.")
    );
    if (
      e instanceof org.springframework.dao.DataAccessException ||
      e instanceof IllegalStateException
    ) {
      org.slf4j.LoggerFactory.getLogger(DeleteLens.class).error(
        "Metadata operation failed: {}",
        e.getClass().getSimpleName()
      );
      return ResponseEntity.status(503).body(
        Map.of("message", "Metadata is unavailable. Please retry.")
      );
    }
    String code =
      e instanceof SQLException s ? String.valueOf(s.getSQLState()) : "";
    String message = switch (code) {
      case "23505" -> "Duplicate key. Choose another value.";
      case "23503" -> "Foreign key violation. Check the referenced values.";
      case "23502" -> "A required value is missing.";
      case "42830" -> "Referenced columns must form a unique key.";
      case "28P01" -> "Check the database credentials.";
      case "42P07" -> "That table already exists.";
      case "42804" -> "Column types must match.";
      default -> "Check the selected columns, values, connection and read-only permissions.";
    };
    return ResponseEntity.badRequest().body(
      Map.of("message", message, "code", code)
    );
  }

  @GetMapping("/session")
  Map<String, Boolean> session() {
    return Map.of("authenticated", true);
  }

  @GetMapping("/workspaces")
  Object list() {
    return db.app
      .queryForList(
        "select id,name,mode,host,db,created from workspaces order by created desc"
      )
      .stream()
      .peek(w ->
        w.put(
          "locked",
          "CONNECTED".equals(w.get("mode")) &&
            !db.secrets().containsKey(w.get("id"))
        )
      )
      .toList();
  }

  @PostMapping("/connections/test")
  Object test(@RequestBody Setup s) throws Exception {
    db.create(s, true);
    return Map.of("verified", true);
  }

  @PostMapping("/workspaces")
  Object create(@RequestBody Setup s) throws Exception {
    return db.create(s, false);
  }

  @PostMapping("/workspaces/{id}/settings")
  void settings(@PathVariable UUID id, @RequestBody Map<String, String> input) {
    String name = input.get("name").strip();
    require(!name.isBlank() && name.length() <= 100);
    require(
      db.app.update("update workspaces set name=? where id=?", name, id) == 1
    );
  }

  @PostMapping("/workspaces/{id}/lock")
  void lock(@PathVariable UUID id) {
    require(!db.get(id).sandbox());
    db.secrets().remove(id);
  }

  @PostMapping("/workspaces/{id}/unlock")
  void unlock(
    @PathVariable UUID id,
    @RequestBody Map<String, String> body
  ) throws Exception {
    Workspace w = db.get(id);
    require(!w.sandbox());
    try (var c = db.reader(w, body.get("password"))) {
      db.secrets().put(id, body.get("password"));
    }
  }

  @GetMapping("/workspaces/{id}/schema")
  Object schema(@PathVariable UUID id) throws Exception {
    return db.use(id, false, c -> c);
  }

  @PostMapping("/workspaces/{id}/schema/refresh")
  Object refresh(@PathVariable UUID id) throws Exception {
    return schema(id);
  }

  @GetMapping("/workspaces/{id}/tables/{tid}/rows")
  Object rows(
    @PathVariable UUID id,
    @PathVariable String tid,
    @RequestParam(defaultValue = "0") int offset,
    @RequestParam(defaultValue = "50") int limit,
    @RequestParam(defaultValue = "") String filter
  ) throws Exception {
    return db.use(id, false, c -> c.rows(c.table(tid), offset, limit, filter));
  }

  @PostMapping("/workspaces/{id}/tables")
  void table(
    @PathVariable UUID id,
    @RequestBody Definition def
  ) throws Exception {
    db.use(id, true, c -> {
      createTable(c, db.get(id).schema(), def);
      return null;
    });
  }

  @PostMapping("/workspaces/{id}/relationships")
  void relationship(
    @PathVariable UUID id,
    @RequestBody Relation r
  ) throws Exception {
    db.use(id, true, c -> {
      relate(c, r);
      return null;
    });
  }

  @PostMapping("/workspaces/{id}/tables/{tid}/rows")
  void insertRow(
    @PathVariable UUID id,
    @PathVariable String tid,
    @RequestBody Map<String, String> values
  ) throws Exception {
    db.use(id, true, c -> {
      insert(c, tid, values);
      return null;
    });
  }

  record Job(UUID workspace, Thread worker) {}

  private final Semaphore capacity = new Semaphore(3);
  final ConcurrentMap<UUID, Job> jobs = new ConcurrentHashMap<>();
  final ConcurrentMap<UUID, Semaphore> slots = new ConcurrentHashMap<>();

  void save(UUID id, UUID workspace, String kind, Object value) {
    try {
      db.app.update(
        "insert into history(id,workspace,kind,body) values(?,?,?,?::jsonb)",
        id,
        workspace,
        kind,
        json.writeValueAsString(value)
      );
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  @org.springframework.context.event.EventListener(
    org.springframework.boot.context.event.ApplicationReadyEvent.class
  )
  public void recover() {
    db.app.queryForList(
      "select public.finish_preview(id, workspace, jsonb_build_object('state','INTERRUPTED')) from history where kind='REPORT' and body->>'state'='RUNNING'"
    );
  }

  void finish(UUID job, UUID workspace, Object value) {
    try {
      db.app.queryForObject(
        "select public.finish_preview(?,?,?::jsonb)",
        Boolean.class,
        job,
        workspace,
        json.writeValueAsString(value)
      );
    } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
      throw new IllegalArgumentException(e);
    }
  }

  record Preview(
    String tableId,
    String operation,
    List<Map<String, String>> keys,
    Map<String, String> overrides,
    String fingerprint
  ) {}

  Analyzer.Request validate(Preview p) {
    require(
      "DELETE".equals(p.operation) && !p.keys.isEmpty() && p.keys.size() <= 500
    );
    Map<String, String> rules = p.overrides == null ? Map.of() : p.overrides;
    require(ACTIONS.containsAll(rules.values()));
    return new Analyzer.Request(p.tableId, p.keys, rules, p.fingerprint);
  }

  @PostMapping({
    "/workspaces/{id}/simulations",
    "/workspaces/{id}/comparisons",
  })
  Object simulate(@PathVariable UUID id, @RequestBody Preview p) {
    db.get(id);
    var req = validate(p);
    var lock = slots.computeIfAbsent(id, k -> new Semaphore(2));
    var secret = db.secrets().get(id);
    if (!lock.tryAcquire()) return ResponseEntity.status(429).body(
      Map.of("message", "This workspace already has two running previews.")
    );
    if (!capacity.tryAcquire()) {
      lock.release();
      return ResponseEntity.status(429).body(
        Map.of("message", "The analysis queue is full. Try again shortly.")
      );
    }
    UUID job = UUID.randomUUID();
    try {
      save(job, id, "REPORT", Map.of("state", "RUNNING"));
    } catch (RuntimeException e) {
      capacity.release();
      lock.release();
      throw e;
    }
    var worker = Thread.ofVirtual().unstarted(() -> {
      try {
        var result = db.use(id, false, secret, c -> {
          var data = new LinkedHashMap<String, Object>();
          data.put("request", req);
          data.put("snapshot", java.time.Instant.now().toString());
          data.put("fingerprint", c.fingerprint());
          data.put("model", "1.0");
          if (!c.fingerprint().equals(req.fingerprint())) {
            data.put("state", "STALE");
            return data;
          }
          require(
            c.relationships
              .stream()
              .map(FK::id)
              .toList()
              .containsAll(req.overrides().keySet())
          );
          long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60);
          var base = new Analyzer(c, deadline).run(
            new Analyzer.Request(
              req.tableId(),
              req.keys(),
              Map.of(),
              req.fingerprint()
            )
          );
          data.put("baseline", base);
          if (!req.overrides().isEmpty() && !base.analysisTruncated()) data.put(
            "alternative",
            new Analyzer(c, deadline).run(req)
          );
          data.put("state", "DONE");
          return data;
        });
        finish(
          job,
          id,
          Thread.interrupted() ? Map.of("state", "CANCELLED") : result
        );
      } catch (Exception ex) {
        boolean cancelled = Thread.interrupted();
        if (!cancelled) org.slf4j.LoggerFactory.getLogger(
          DeleteLens.class
        ).warn("Preview {} failed ({})", job, ex.getClass().getSimpleName());
        finish(job, id, Map.of("state", cancelled ? "CANCELLED" : "FAILED"));
      } finally {
        jobs.remove(job);
        capacity.release();
        lock.release();
      }
    });
    jobs.put(job, new Job(id, worker));
    worker.start();
    return Map.of("id", job);
  }

  @GetMapping("/simulations/{job}")
  Object result(
    @PathVariable UUID job,
    @RequestParam UUID workspace
  ) throws Exception {
    var j = jobs.get(job);
    if (j != null) {
      require(j.workspace.equals(workspace));
      return Map.of("state", "RUNNING");
    }
    var value = db.app.queryForObject(
      "select body::text from history where id=? and workspace=?",
      String.class,
      job,
      workspace
    );
    return json.readTree(value);
  }

  @GetMapping("/simulations/{job}/graph")
  Object graph(
    @PathVariable UUID job,
    @RequestParam UUID workspace,
    @RequestParam(defaultValue = "0") int offset,
    @RequestParam(defaultValue = "300") int limit,
    @RequestParam(defaultValue = "baseline") String variant
  ) throws Exception {
    require(
      offset >= 0 &&
        limit > 0 &&
        limit <= 1000 &&
        Set.of("baseline", "alternative").contains(variant)
    );
    if (jobs.containsKey(job)) return result(job, workspace);
    String value = db.app.queryForObject(
      """
      with r as (select body->? as report from history where id=? and workspace=?)
      select jsonb_build_object(
        'effectsTotal', jsonb_array_length(report->'effects'),
        'edgesTotal', jsonb_array_length(report->'edges'),
        'effects', (select coalesce(jsonb_agg(v),'[]') from (select v from jsonb_array_elements(report->'effects') v limit ? offset ?) s),
        'edges', (select coalesce(jsonb_agg(v),'[]') from (select v from jsonb_array_elements(report->'edges') v limit ? offset ?) s)
      )::text from r where report is not null
      """,
      String.class,
      variant,
      job,
      workspace,
      limit,
      offset,
      limit,
      offset
    );
    return json.readTree(value);
  }

  @PostMapping("/simulations/{job}/cancel")
  void cancel(@PathVariable UUID job, @RequestParam UUID workspace) {
    var j = jobs.get(job);
    require(j != null && workspace.equals(j.workspace));
    finish(job, workspace, Map.of("state", "CANCELLED"));
    j.worker.interrupt();
  }

  @GetMapping("/workspaces/{id}/simulations")
  Object history(@PathVariable UUID id) {
    return db.app.queryForList(
      "select id,created,kind,body->>'snapshot' as snapshot,body->>'name' as name,body->'baseline'->>'status' as status,body->>'state' as state from history where workspace=? order by created desc limit 100",
      id
    );
  }

  record Scenario(String name, Preview request) {}

  @PostMapping("/workspaces/{id}/scenarios")
  void scenario(@PathVariable UUID id, @RequestBody Scenario s) {
    validate(s.request);
    require(!s.name.isBlank());
    save(UUID.randomUUID(), id, "SCENARIO", s);
  }
}
