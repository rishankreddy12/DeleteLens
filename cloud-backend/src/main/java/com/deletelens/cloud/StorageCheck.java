package com.deletelens.cloud;

import java.net.URI;
import java.net.http.*;
import java.time.Duration;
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
    if (
      System.getenv("RENDER") == null || db.source.getJdbcUrl() == null
    ) return;
    tasks.submit(() ->
      probe("PostgreSQL", () -> {
        var state = db.one(
          """
          select exists(select from dl_private.accounts) and
           exists(select from dl_private.workspaces) and not exists(
            select from dl_private.workspaces where mode='SANDBOX' and native_state is null
             and to_regnamespace('dl_'||replace(id::text,'-','')) is null
           ) as populated,
           exists(select from dl_private.history) as history,
           exists(select from dl_private.workspaces where native_state is not null and dialect='MySQL') as mysql
          """
        );
        return state.path("populated").asBoolean()
          ? "existing schemas verified, history=" +
              state.path("history").asBoolean() +
              ", native MySQL=" +
              state.path("mysql").asBoolean()
          : "empty or missing schemas";
      })
    );
    tasks.submit(() ->
      probe("MySQL", () -> {
        if (storage.mysql == null) return "invalid or missing connection URL";
        try (
          var c = storage.connect();
          var s = c.createStatement();
          var rs = s.executeQuery("SELECT 1")
        ) {
          return rs.next() ? "verified" : "no response";
        }
      })
    );
    tasks.submit(() ->
      probe("SQLite", () -> {
        var rev = db
          .one(
            "select native_state->>'rev' as rev from dl_private.workspaces where native_state is not null and dialect='SQLite' limit 1"
          )
          .path("rev")
          .asText(null);
        if (rev != null) {
          byte[] bytes = storage.blob("GET", rev, null);
          return bytes.length > 16 &&
            new String(
              bytes,
              0,
              15,
              java.nio.charset.StandardCharsets.US_ASCII
            ).equals("SQLite format 3")
            ? "existing file verified"
            : "invalid file";
        }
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
        return response.statusCode() == 200 &&
          db.json.readTree(response.body()).path("blobs").isArray()
          ? "store verified, no active revisions"
          : "storage check failed";
      })
    );
  }

  interface Probe {
    String check() throws Exception;
  }

  static void probe(String name, Probe test) {
    try {
      log.info("Storage check {}: {}", name, test.check());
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
    }
  }
}
