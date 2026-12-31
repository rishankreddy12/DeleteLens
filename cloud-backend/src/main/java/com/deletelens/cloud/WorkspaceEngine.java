package com.deletelens.cloud;

import com.fasterxml.jackson.databind.*;
import jakarta.annotation.PreDestroy;
import java.sql.*;
import java.util.*;
import org.graalvm.polyglot.*;
import org.graalvm.polyglot.io.IOAccess;
import org.springframework.stereotype.Component;

@Component
public class WorkspaceEngine {

  final Db db;
  final NativeStorage storage;
  private Engine engine;
  private Source bundle;
  final java.util.concurrent.Semaphore capacity =
    new java.util.concurrent.Semaphore(2, true);
  final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(getClass());

  WorkspaceEngine(Db db, NativeStorage storage) {
    this.db = db;
    this.storage = storage;
  }

  // Session, history and workspace-list requests do not need GraalJS.
  // Publish the shared runtime only after both parts are ready. Each call
  // still gets its own isolated context and evaluates the bundle just once.
  private synchronized Engine runtime() throws Exception {
    if (engine != null) return engine;
    bundle = Source.newBuilder(
      "js",
      """
      globalThis.Buffer={byteLength:value=>host.length(value)};
      globalThis.TextEncoder=class {encode(text){return {length:host.length(text)}}};
      globalThis.structuredClone=value=>JSON.parse(JSON.stringify(value));
      globalThis.console={error:()=>host.warn()};
      """ + Db.resource("engine.js"),
      "engine.js"
    ).build();
    engine = Engine.newBuilder("js")
      .option("engine.WarnInterpreterOnly", "false")
      .build();
    return engine;
  }

  private Context context() throws Exception {
    return Context.newBuilder("js")
      .engine(runtime())
      .allowHostAccess(HostAccess.EXPLICIT)
      .allowHostClassLookup(name -> false)
      .allowIO(IOAccess.NONE)
      .allowCreateThread(false)
      .build();
  }

  @PreDestroy
  synchronized void close() {
    if (engine != null) engine.close();
  }

  JsonNode run(String operation, Object input) throws Exception {
    return run(operation, input, null);
  }

  JsonNode run(
    String operation,
    Object input,
    Connection external
  ) throws Exception {
    if (
      !capacity.tryAcquire(5, java.util.concurrent.TimeUnit.SECONDS)
    ) throw new ApiError(429, "Workspace busy. Try again shortly.", 5);
    try (var bridge = new Bridge(external); var ctx = context()) {
      var js = ctx.getBindings("js");
      js.putMember("host", bridge);
      ctx.eval(bundle);
      js.getMember("operations").invokeMember(
        "run",
        operation,
        db.json.writeValueAsString(input)
      );
      var response = db.json.readTree(js.getMember("outcome").asString());
      if (response.has("error")) {
        var error = response.get("error");
        if (error.has("status")) throw new ApiError(
          error.get("status").asInt(),
          error.path("message").asText()
        );
        throw ApiError.database(error.path("code").asText());
      }
      return response.get("result");
    } finally {
      capacity.release();
    }
  }

  // A bridge owns only one request. Guest code gets no file, network or Java reflection access.
  public class Bridge implements AutoCloseable {

    final Connection external;
    Connection tx;
    final NativeStorage.Session session = storage.new Session();

    Bridge(Connection external) {
      this.external = external;
      this.tx = external;
    }

    @HostAccess.Export
    public int length(String value) {
      return Secrets.bytes(value).length;
    }

    @HostAccess.Export
    public void warn() {
      log.warn("Workspace background operation failed");
    }

    @HostAccess.Export
    public String invoke(String command, String data) throws Exception {
      var result = db.json.createObjectNode();
      try {
        result.set(
          "result",
          db.json.valueToTree(call(command, db.json.readTree(data)))
        );
      } catch (ApiError e) {
        result
          .putObject("error")
          .put("status", e.status)
          .put("message", e.getMessage());
      } catch (SQLException e) {
        String state = e.getSQLState();
        var err = result.putObject("error").put("code", state);
        if (
          e instanceof org.postgresql.util.PSQLException pg &&
          pg.getServerErrorMessage() != null
        ) {
          var failure = pg.getServerErrorMessage();
          err
            .put("constraint", failure.getConstraint())
            .put("column", failure.getColumn());
        }
        if (e instanceof org.sqlite.SQLiteException sqlite) err
          .put("code", "ERR_SQLITE_ERROR")
          .put("errcode", sqlite.getResultCode().code);
        else if (e.getErrorCode() != 0) err.put("errno", e.getErrorCode());
        if (Secrets.testing()) log.info(
          "Test SQL state {}, vendor {}",
          state,
          e.getErrorCode()
        );
      } catch (Exception e) {
        log.warn(
          "Workspace adapter {} failed ({})",
          command,
          e.getClass().getSimpleName()
        );
        result
          .putObject("error")
          .put("status", 503)
          .put("message", "Storage temporarily unavailable.");
      }
      return result.toString();
    }

    Object call(String command, JsonNode args) throws Exception {
      String first = args.path(0).asText(null);
      return switch (command) {
        case "uuid" -> UUID.randomUUID();
        case "digest" -> Secrets.digest(first);
        case "token" -> Secrets.token(args.get(0).asInt());
        case "engines" -> storage.engines();
        case "readers" -> db.readers();
        case "begin" -> {
          if (tx != null) throw new IllegalStateException();
          tx = db.begin(first, args.get(1).asBoolean());
          yield null;
        }
        case "commit" -> {
          tx.commit();
          tx.close();
          tx = null;
          yield null;
        }
        case "rollback" -> {
          if (tx != null) {
            tx.rollback();
            tx.close();
            tx = null;
          }
          yield null;
        }
        case "db" -> {
          try (var conn = db.source.getConnection()) {
            yield db.query(
              conn,
              first,
              args.get(1),
              args.get(2).asBoolean(),
              false
            );
          }
        }
        case "query" -> db.query(
          tx,
          first,
          args.get(1),
          args.get(2).asBoolean(),
          false
        );
        case "nativeOpen" -> {
          session.open(first, args.get(1).asText(null), args.get(2).asText());
          yield null;
        }
        case "nativeQuery" -> db.query(
          session.connection,
          first,
          args.get(1),
          false,
          true
        );
        case "save" -> {
          session.save();
          yield null;
        }
        case "nativeClose" -> {
          session.close();
          yield null;
        }
        case "erase" -> {
          storage.erase(first, args.get(1).asText(), args.get(2));
          yield null;
        }
        default -> throw new IllegalArgumentException();
      };
    }

    public void close() throws Exception {
      try {
        if (tx != null && external == null) tx.close();
      } finally {
        session.close();
      }
    }
  }
}
