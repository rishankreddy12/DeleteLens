package com.deletelens.cloud;

import java.net.URI;
import java.net.http.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/** Read-only cutover probes. Never log URLs, credentials, identifiers or row contents. */
@Component
class StorageCheck {

  private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(
    StorageCheck.class
  );
  final NativeStorage storage;
  final Db db;
  final ExecutorService tasks;

  StorageCheck(NativeStorage storage, Db db, ExecutorService tasks) {
    this.storage = storage;
    this.db = db;
    this.tasks = tasks;
  }

  @EventListener(ApplicationReadyEvent.class)
  public void checkServices() {
    if (Secrets.testing() || db.source.getJdbcUrl() == null) return;
    tasks.submit(this::inspect);
  }

  // Only used at startup and by the authenticated pre-cutover check.
  Map<String, Boolean> inspect() {
    return Map.of(
      "PostgreSQL",
      probe("PostgreSQL", () -> {
        var state = db.one(
          """
          select exists(select from dl_private.accounts) and
           exists(select from dl_private.workspaces) and not exists(
            select from dl_private.workspaces where mode='SANDBOX' and native_state is null
             and to_regnamespace('dl_'||replace(id::text,'-','')) is null
           ) as populated,
           exists(select from dl_private.history) as history
          """
        );
        return (
          state.path("populated").asBoolean() &&
          state.path("history").asBoolean()
        );
      }),
      "MySQL",
      probe("MySQL", () -> {
        if (storage.mysql == null) return false;
        try (
          var c = storage.connect();
          var s = c.createStatement();
          var rs = s.executeQuery("SELECT 1")
        ) {
          return rs.next();
        }
      }),
      "SQLite",
      probe("SQLite", () -> {
        var rev = db
          .one(
            "select native_state->>'rev' as rev from dl_private.workspaces where native_state is not null and dialect='SQLite' limit 1"
          )
          .path("rev")
          .asText(null);
        if (rev != null) {
          byte[] bytes =
            storage.dir == null
              ? storage.blob("GET", rev, null)
              : Files.readAllBytes(
                  Path.of(storage.dir, NativeStorage.rev(rev))
                );
          return (
            bytes.length > 16 &&
            new String(
              bytes,
              0,
              15,
              java.nio.charset.StandardCharsets.US_ASCII
            ).equals("SQLite format 3")
          );
        }
        if (storage.dir != null) return Files.isDirectory(Path.of(storage.dir));
        if (storage.token == null || storage.token.isBlank()) return false;
        var request = HttpRequest.newBuilder(
          URI.create("https://vercel.com/api/blob?limit=1&prefix=sqlite%2F")
        )
          .timeout(Duration.ofSeconds(12))
          .header("Authorization", "Bearer " + storage.token)
          .header("x-api-version", "13")
          .GET()
          .build();
        var response = storage.http.send(
          request,
          HttpResponse.BodyHandlers.ofString()
        );
        return (
          response.statusCode() == 200 &&
          db.json.readTree(response.body()).path("blobs").isArray()
        );
      })
    );
  }

  interface Probe {
    boolean check() throws Exception;
  }

  static boolean probe(String name, Probe test) {
    try {
      boolean ok = test.check();
      log.info("Storage check {}: {}", name, ok ? "verified" : "incomplete");
      return ok;
    } catch (Exception failure) {
      Throwable cause = failure;
      while (cause.getCause() != null && cause != cause.getCause())
        cause = cause.getCause();
      log.warn(
        "Storage check {} failed: {} {}",
        name,
        cause.getClass().getSimpleName(),
        failure instanceof java.sql.SQLException e ? e.getSQLState() : ""
      );
      return false;
    }
  }
}
