package com.deletelens.cloud;

import com.fasterxml.jackson.databind.*;
import com.zaxxer.hikari.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.boot.*;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

@SpringBootApplication
public class CloudApplication {

  public static void main(String[] args) {
    // The Docker class-archive training process exits before serving requests.
    if (
      !"onRefresh".equals(System.getProperty("spring.context.exit"))
    ) DeploymentSettings.validate(System.getenv());
    SpringApplication.run(CloudApplication.class, args);
  }

  @Bean(destroyMethod = "close")
  ExecutorService tasks() {
    return Executors.newVirtualThreadPerTaskExecutor();
  }

  @Bean(destroyMethod = "close")
  HikariDataSource metadata() {
    // Render can start before the operator enters the connection settings.
    // Refuse API traffic until the service is redeployed with a real URL.
    if (
      System.getenv("RENDER") != null &&
      System.getenv("DATABASE_URL") == null &&
      System.getenv("POSTGRES_URL") == null
    ) return new HikariDataSource();
    return Db.pool(
      System.getenv().getOrDefault(
        "DATABASE_URL",
        System.getenv("POSTGRES_URL")
      ),
      12
    );
  }
}

class ApiError extends RuntimeException {

  final int status;
  final int retry;

  ApiError(int status, String message) {
    this(status, message, 0);
  }

  ApiError(int status, String message, int retry) {
    super(message);
    this.status = status;
    this.retry = retry;
  }

  static void check(boolean ok, int status, String message) {
    if (!ok) throw new ApiError(status, message);
  }

  static void require(boolean ok) {
    check(ok, 400, "Invalid request.");
  }

  static ApiError database(String code) {
    String message = switch (code == null ? "" : code) {
      case "2BP01" -> "Other objects depend on this structure. Remove or update those relationships first.";
      case "55P03" -> "Table is busy. Please try again.";
      case "42846" -> "These types cannot be converted directly.";
      case "42P16" -> "The selected columns cannot form this key.";
      case "23001" -> "A foreign key restricts this change.";
      case "42701" -> "Column already exists.";
      case "22007" -> "Invalid date or timestamp.";
      case "22003" -> "Number outside the supported range.";
      case "22001" -> "Value exceeds the column length.";
      case "23505" -> "Duplicate key.";
      case "23503" -> "Referenced key not found.";
      case "23502" -> "A required field is missing.";
      case "42830" -> "Referenced columns must be unique.";
      case "42P07" -> "This table already exists.";
      case "42501" -> "Insufficient database privileges.";
      case "42804" -> "Column types must match.";
      case "57014" -> "Query timed out.";
      case "22P02" -> "Invalid typed value.";
      default -> null;
    };
    return message == null
      ? new ApiError(
          503,
          "Database unavailable. Verify the production connection and permissions."
        )
      : new ApiError(400, message);
  }
}

class Secrets {

  static final SecureRandom RANDOM = new SecureRandom();

  static String token(int n) {
    byte[] b = new byte[n];
    RANDOM.nextBytes(b);
    return encode(b);
  }

  static String encode(byte[] bytes) {
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
  }

  static byte[] bytes(String text) {
    return text.getBytes(StandardCharsets.UTF_8);
  }

  static String digest(String text) {
    try {
      return HexFormat.of().formatHex(
        MessageDigest.getInstance("SHA-256").digest(bytes(text))
      );
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException();
    }
  }

  static boolean same(String a, String b) {
    return a != null && b != null && MessageDigest.isEqual(bytes(a), bytes(b));
  }

  static boolean testing() {
    return (
      "true".equals(System.getenv("DL_INTEGRATION_TEST")) &&
      System.getenv("K_SERVICE") == null &&
      System.getenv("RENDER") == null
    );
  }

  static String decode(String value) {
    return URLDecoder.decode(value.replace("+", "%2B"), StandardCharsets.UTF_8);
  }

  static URI uri(String raw, String scheme) {
    // Neon offers both a URI and a shell example. Treat both as data only.
    if (raw == null || raw.isBlank()) throw new IllegalStateException(
      "Missing database URL"
    );
    String value = raw.strip().replaceFirst("^\\uFEFF", "").strip();
    String variable = scheme.equals("mysql") ? "DL_MYSQL_URL" : "DATABASE_URL";
    value = value.replaceFirst("^(?:export\\s+)?" + variable + "\\s*=\\s*", "");
    if (!scheme.equals("mysql")) value = value.replaceFirst(
      "^psql\\s+(?:-d\\s+)?",
      ""
    );
    if (
      value.length() >= 2 &&
      ((value.startsWith("'") && value.endsWith("'")) ||
        (value.startsWith("\"") && value.endsWith("\"")))
    ) {
      value = value.substring(1, value.length() - 1).strip();
    }
    value = value.replaceFirst("^jdbc:", "");
    URI uri;
    try {
      uri = new URI(value);
    } catch (URISyntaxException e) {
      throw new IllegalStateException(
        "Invalid " +
          variable +
          " syntax. Use a URL with percent-encoded credentials."
      );
    }
    if (
      uri.getScheme() == null ||
      !uri.getScheme().toLowerCase(Locale.ROOT).matches(scheme)
    ) throw new IllegalStateException("Invalid " + variable + " protocol");
    if (
      uri.getHost() == null ||
      uri.getPort() == 0 ||
      uri.getPort() > 65535 ||
      uri.getFragment() != null
    ) throw new IllegalStateException(
      "Invalid " + variable + " host, port or unescaped delimiter"
    );
    if (
      uri.getRawUserInfo() == null || !uri.getRawUserInfo().matches("[^:]+:.+")
    ) throw new IllegalStateException(
      "Missing username or password in " + variable
    );
    if (
      !uri.getPath().matches("/[A-Za-z0-9_-]+")
    ) throw new IllegalStateException(
      "Missing or unsupported database name in " + variable
    );
    return uri;
  }
}
