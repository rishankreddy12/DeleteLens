package com.deletelens.cloud;

import static com.deletelens.cloud.ApiError.*;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.zaxxer.hikari.*;
import jakarta.annotation.PreDestroy;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

@Component
class Db {

  final HikariDataSource source;
  final ObjectMapper json;
  final Map<String, HikariDataSource> pools = new ConcurrentHashMap<>();
  final String readerCheck;

  Db(HikariDataSource source, ObjectMapper json) throws Exception {
    this.source = source;
    this.json = json;
    readerCheck = resource("reader.sql");
  }

  static String resource(String name) throws Exception {
    return new ClassPathResource(name).getContentAsString(
      StandardCharsets.UTF_8
    );
  }

  static HikariDataSource pool(String raw, int size) {
    URI u = Secrets.uri(raw, "postgres(ql)?");
    String[] auth = u.getRawUserInfo().split(":", 2);
    boolean local = Secrets.testing() && "127.0.0.1".equals(u.getHost());
    var cfg = new HikariConfig();
    cfg.setJdbcUrl(
      "jdbc:postgresql://" +
        u.getHost() +
        ":" +
        (u.getPort() < 0 ? 5432 : u.getPort()) +
        u.getPath()
    );
    cfg.setUsername(Secrets.decode(auth[0]));
    cfg.setPassword(Secrets.decode(auth[1]));
    cfg.addDataSourceProperty("sslmode", local ? "disable" : "verify-full");
    if (!local) cfg.addDataSourceProperty(
      "sslfactory",
      "org.postgresql.ssl.DefaultJavaSSLFactory"
    );
    cfg.addDataSourceProperty("stringtype", "unspecified");
    cfg.addDataSourceProperty("connectTimeout", 7);
    cfg.addDataSourceProperty("socketTimeout", 15);
    cfg.addDataSourceProperty("prepareThreshold", 0);
    cfg.setConnectionTimeout(8000);
    cfg.setMinimumIdle(0);
    cfg.setMaximumPoolSize(size);
    return new HikariDataSource(cfg);
  }

  List<String> readers() {
    return System.getenv()
      .keySet()
      .stream()
      .filter(k -> k.matches("DL_READER_[A-Z0-9_]{1,40}"))
      .map(k -> k.substring(10))
      .sorted()
      .toList();
  }

  @PreDestroy
  void stop() {
    pools.values().forEach(HikariDataSource::close);
  }

  Connection begin(String reader, boolean write) throws SQLException {
    if (reader != null) check(
      !write && readers().contains(reader),
      403,
      "Choose a configured read-only source."
    );
    var pool =
      reader == null
        ? source
        : pools.computeIfAbsent(reader, k ->
            pool(System.getenv("DL_READER_" + k), 2)
          );
    Connection c = pool.getConnection();
    try (var s = c.createStatement()) {
      c.setReadOnly(!write);
      c.setAutoCommit(false);
      if (!write) c.setTransactionIsolation(
        Connection.TRANSACTION_REPEATABLE_READ
      );
      s.execute(
        "set local search_path=pg_catalog;set local statement_timeout='10s';set local lock_timeout='3s';set local idle_in_transaction_session_timeout='20s'"
      );
      if (reader != null) try (var r = s.executeQuery(readerCheck)) {
        check(
          r.next() && r.getBoolean(1),
          403,
          "This source must use a dedicated read-only role."
        );
      }
      return c;
    } catch (Exception e) {
      c.close();
      throw e;
    }
  }

  // Translate numbered PostgreSQL parameters outside quoted identifiers and literal defaults only.
  static String placeholders(String sql, List<Integer> order) {
    StringBuilder out = new StringBuilder();
    char quote = 0;
    for (int i = 0; i < sql.length(); i++) {
      char ch = sql.charAt(i);
      if (quote != 0) {
        if (ch == quote) quote = 0;
      } else if (ch == '\'' || ch == '"') quote = ch;
      else if (ch == '?') out.append('?');
      else if (
        ch == '$' &&
        i + 1 < sql.length() &&
        Character.isDigit(sql.charAt(i + 1))
      ) {
        int start = ++i;
        while (i + 1 < sql.length() && Character.isDigit(sql.charAt(i + 1)))
          i++;
        order.add(Integer.parseInt(sql.substring(start, i + 1)) - 1);
        ch = '?';
      }
      out.append(ch);
    }
    return out.toString();
  }

  ObjectNode query(
    Connection c,
    String sql,
    JsonNode args,
    boolean array,
    boolean nativeEngine
  ) throws Exception {
    List<Integer> order = new ArrayList<>();
    if (!nativeEngine) sql = placeholders(sql, order);
    else for (int i = 0; i < args.size(); i++) order.add(i);
    var result = json.createObjectNode();
    var rows = result.putArray("rows");
    try (var stmt = c.prepareStatement(sql)) {
      int index = 1;
      for (int key : order) {
        JsonNode value = args.get(key);
        if (value == null || value.isNull()) stmt.setObject(index++, null);
        else if (!nativeEngine && value.isArray()) {
          String[] elements = new String[value.size()];
          for (int i = 0; i < elements.length; i++) elements[i] = value
            .get(i)
            .asText(null);
          stmt.setArray(
            index++,
            c.createArrayOf(sql.contains("::oid[]") ? "oid" : "text", elements)
          );
        } else if (value.isIntegralNumber()) stmt.setLong(
          index++,
          value.longValue()
        );
        else if (value.isBoolean()) stmt.setBoolean(index++, value.asBoolean());
        else stmt.setString(
          index++,
          value.isTextual() ? value.textValue() : value.toString()
        );
      }
      if (!stmt.execute()) return result.put(
        "rowCount",
        Math.max(0, stmt.getUpdateCount())
      );
      try (ResultSet rs = stmt.getResultSet()) {
        ResultSetMetaData meta = rs.getMetaData();
        while (rs.next()) {
          JsonNode row = array ? rows.addArray() : rows.addObject();
          for (int i = 1; i <= meta.getColumnCount(); i++) {
            JsonNode cell = nativeEngine
              ? json.valueToTree(rs.getString(i))
              : cell(rs, meta, i);
            if (array) ((ArrayNode) row).add(cell);
            else ((ObjectNode) row).set(meta.getColumnLabel(i), cell);
          }
        }
      }
      return result.put("rowCount", rows.size());
    }
  }

  private JsonNode cell(
    ResultSet rs,
    ResultSetMetaData meta,
    int i
  ) throws Exception {
    if (rs.getObject(i) == null) return NullNode.instance;
    return switch (meta.getColumnTypeName(i)) {
      case "json", "jsonb" -> json.readTree(rs.getString(i));
      case "bool" -> BooleanNode.valueOf(rs.getBoolean(i));
      case "int2", "int4", "oid" -> LongNode.valueOf(rs.getLong(i));
      case "timestamptz" -> TextNode.valueOf(
        rs.getTimestamp(i).toInstant().toString()
      );
      default -> meta.getColumnType(i) == Types.ARRAY
        ? json.valueToTree(rs.getArray(i).getArray())
        : TextNode.valueOf(rs.getString(i));
    };
  }

  ObjectNode sql(Connection c, String sql, Object... args) throws Exception {
    return query(c, sql, json.valueToTree(args), false, false);
  }

  JsonNode rows(String sql, Object... args) throws Exception {
    try (var c = source.getConnection()) {
      return sql(c, sql, args).path("rows");
    }
  }

  JsonNode one(String sql, Object... args) throws Exception {
    return rows(sql, args).path(0);
  }

  interface Work<T> {
    T run(Connection c) throws Exception;
  }

  <T> T write(Work<T> fn) throws Exception {
    try (var c = begin(null, true)) {
      try {
        T value = fn.run(c);
        c.commit();
        return value;
      } catch (Exception ex) {
        c.rollback();
        throw ex;
      }
    }
  }
}
