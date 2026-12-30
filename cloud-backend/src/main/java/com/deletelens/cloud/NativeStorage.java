package com.deletelens.cloud;

import static com.deletelens.cloud.ApiError.*;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.security.KeyStore;
import java.security.cert.*;
import java.sql.*;
import java.time.Duration;
import java.util.*;
import org.springframework.stereotype.Component;

@Component
class NativeStorage {

  final String token = System.getenv("BLOB_READ_WRITE_TOKEN");
  final String dir = Secrets.testing()
    ? System.getenv("DL_TEST_SQLITE_DIR")
    : null;
  final HttpClient http = HttpClient.newBuilder()
    .connectTimeout(Duration.ofSeconds(6))
    .build();
  final URI mysql;

  NativeStorage() {
    URI uri = null;
    try {
      uri = Secrets.uri(System.getenv("DL_MYSQL_URL"), "mysql");
    } catch (IllegalStateException ignored) {}
    mysql = uri;
  }

  Map<String, Boolean> engines() {
    return Map.of(
      "SQLite",
      dir != null || (token != null && !token.isBlank()),
      "MySQL",
      mysql != null
    );
  }

  static String rev(String s) {
    require(s != null && s.matches("[a-f0-9]{32}"));
    return s;
  }

  Connection connect() throws Exception {
    check(mysql != null, 503, "MySQL storage is unavailable.");
    String[] auth = mysql.getRawUserInfo().split(":", 2);
    Properties p = new Properties();
    p.setProperty("user", Secrets.decode(auth[0]));
    p.setProperty("password", Secrets.decode(auth[1]));
    p.setProperty("connectTimeout", "6000");
    p.setProperty("socketTimeout", "12000");
    p.setProperty("allowLoadLocalInfile", "false");
    p.setProperty("useServerPrepStmts", "true");
    p.setProperty(
      "sslMode",
      Secrets.testing() && "127.0.0.1".equals(mysql.getHost())
        ? "REQUIRED"
        : "VERIFY_IDENTITY"
    );
    String ca = System.getenv("DL_MYSQL_CA_PEM");
    Path store = null;
    try {
      if (ca != null && !ca.isBlank()) {
        store = Files.createTempFile("dl-ca-", ".p12");
        String password = Secrets.token(20);
        var ks = KeyStore.getInstance("PKCS12");
        ks.load(null, null);
        String text = ca
          .strip()
          .replaceAll("^[\"']|[\"']$", "")
          .replace("\\r\\n", "\n")
          .replace("\\n", "\n");
        byte[] bytes = text.contains("BEGIN CERTIFICATE")
          ? Secrets.bytes(text)
          : Base64.getMimeDecoder().decode(text);
        var certs = CertificateFactory.getInstance(
          "X.509"
        ).generateCertificates(new ByteArrayInputStream(bytes));
        check(!certs.isEmpty(), 503, "Missing CA certificate.");
        for (var cert : certs) {
          check(
            ((X509Certificate) cert).getBasicConstraints() >= 0,
            503,
            "Invalid CA certificate."
          );
          ks.setCertificateEntry("ca" + ks.size(), cert);
        }
        try (var stream = Files.newOutputStream(store)) {
          ks.store(stream, password.toCharArray());
        }
        p.setProperty("trustCertificateKeyStoreUrl", store.toUri().toString());
        p.setProperty("trustCertificateKeyStoreType", "PKCS12");
        p.setProperty("trustCertificateKeyStorePassword", password);
      }
      var c = DriverManager.getConnection(
        "jdbc:mysql://" +
          mysql.getHost() +
          ":" +
          (mysql.getPort() < 0 ? 3306 : mysql.getPort()) +
          mysql.getPath(),
        p
      );
      try (var s = c.createStatement()) {
        s.execute(
          "SET SESSION sql_mode='STRICT_ALL_TABLES,NO_BACKSLASH_ESCAPES,NO_ENGINE_SUBSTITUTION', SESSION lock_wait_timeout=5, SESSION innodb_lock_wait_timeout=5"
        );
        try (var rs = s.executeQuery("SELECT VERSION()")) {
          rs.next();
          String version = rs.getString(1);
          check(
            version.matches("[89]\\..*") && !version.contains("MariaDB"),
            503,
            "MySQL 8 or 9 is required."
          );
        }
        return c;
      } catch (Exception e) {
        c.close();
        throw e;
      }
    } finally {
      if (store != null) Files.deleteIfExists(store);
    }
  }

  // Match the existing private Blob path and immutable version naming convention.
  byte[] blob(String method, String version, byte[] data) throws Exception {
    check(token != null, 503, "SQLite storage is unavailable.");
    String key = "sqlite/" + rev(version) + ".sqlite";
    String store = token.split("_")[3];
    require(store.matches("[a-zA-Z0-9-]+"));
    String api = "https://vercel.com/api/blob";
    var request = HttpRequest.newBuilder()
      .timeout(Duration.ofSeconds(15))
      .header("Authorization", "Bearer " + token)
      .header("x-api-version", "13");
    switch (method) {
      case "GET" -> request
        .uri(
          URI.create(
            "https://" +
              store.toLowerCase(Locale.ROOT) +
              ".private.blob.vercel-storage.com/" +
              key
          )
        )
        .header("Cache-Control", "no-cache")
        .GET();
      case "PUT" -> request
        .uri(URI.create(api + "/?pathname=sqlite%2F" + version + ".sqlite"))
        .header("x-vercel-blob-access", "private")
        .header("x-add-random-suffix", "0")
        .header("x-allow-overwrite", "0")
        .header("x-content-type", "application/vnd.sqlite3")
        .PUT(HttpRequest.BodyPublishers.ofByteArray(data));
      case "DELETE" -> request
        .uri(URI.create(api + "/delete"))
        .header("Content-Type", "application/json")
        .POST(
          HttpRequest.BodyPublishers.ofString("{\"urls\":[\"" + key + "\"]}")
        );
      default -> throw new IllegalArgumentException();
    }
    var response = http.send(
      request.build(),
      HttpResponse.BodyHandlers.ofInputStream()
    );
    try (var stream = response.body()) {
      check(
        response.statusCode() / 100 == 2,
        503,
        "SQLite file unavailable. Retry later."
      );
      byte[] bytes = stream.readNBytes(8388609);
      check(bytes.length <= 8388608, 413, "SQLite workspace limit is 8 MB.");
      return bytes;
    }
  }

  void erase(String dialect, String version, JsonNode ids) throws Exception {
    rev(version);
    if (dialect.equals("SQLite")) {
      if (dir != null) Files.deleteIfExists(Path.of(dir, version));
      else blob("DELETE", version, null);
    } else if (!ids.isEmpty()) {
      List<String> names = new ArrayList<>();
      for (var id : ids) {
        require(id.asText().matches("[0-9]{1,10}"));
        names.add("`dl_" + version + "_" + id.asText() + "`");
      }
      try (var c = connect(); var s = c.createStatement()) {
        s.execute("SET FOREIGN_KEY_CHECKS=0");
        s.execute("DROP TABLE IF EXISTS " + String.join(",", names));
      }
    }
  }

  class Session implements AutoCloseable {

    Connection connection;
    Path folder, path;
    String version;

    void open(String dialect, String old, String next) throws Exception {
      version = rev(next);
      if (old != null) rev(old);
      if ("MySQL".equals(dialect)) {
        connection = connect();
        return;
      }
      require("SQLite".equals(dialect));
      folder = Files.createTempDirectory("dl-sqlite-");
      path = folder.resolve("db.sqlite");
      Path prior = folder.resolve("prior.sqlite");
      if (old != null) {
        byte[] bytes =
          dir != null
            ? Files.readAllBytes(Path.of(dir, old))
            : blob("GET", old, null);
        Files.write(
          old.equals(next) ? path : prior,
          bytes,
          StandardOpenOption.CREATE_NEW
        );
      }
      connection = DriverManager.getConnection("jdbc:sqlite:" + path);
      try (var s = connection.createStatement()) {
        for (String setting : List.of(
          "trusted_schema=OFF",
          "foreign_keys=ON",
          "max_page_count=2048",
          "journal_mode=DELETE",
          "user_version=1"
        ))
          s.execute("PRAGMA " + setting);
      }
      if (old != null && !old.equals(next)) try (
        var s = connection.prepareStatement("ATTACH DATABASE ? AS prior")
      ) {
        s.setString(1, prior.toString());
        s.execute();
      }
    }

    void save() throws Exception {
      if (path == null) return;
      connection.close();
      check(
        Files.size(path) <= 8388608,
        400,
        "SQLite workspace limit is 8 MB."
      );
      if (dir != null) Files.copy(path, Path.of(dir, version));
      else blob("PUT", version, Files.readAllBytes(path));
    }

    public void close() throws Exception {
      try {
        if (connection != null) connection.close();
      } finally {
        if (folder != null) {
          try (var files = Files.list(folder)) {
            for (var file : files.toList()) Files.deleteIfExists(file);
          }
          Files.deleteIfExists(folder);
        }
        connection = null;
        folder = null;
        path = null;
      }
    }
  }
}
