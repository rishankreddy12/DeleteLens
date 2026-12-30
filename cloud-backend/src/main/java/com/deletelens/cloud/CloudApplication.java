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
    try {
      URI uri = new URI(raw);
      if (
        !uri.getScheme().matches(scheme) ||
        uri.getHost() == null ||
        uri.getRawUserInfo().split(":", 2).length != 2 ||
        !uri.getPath().matches("/[A-Za-z0-9_-]+") ||
        uri.getPort() == 0 ||
        uri.getFragment() != null
      ) throw new Exception();
      return uri;
    } catch (Exception e) {
      throw new IllegalStateException(
        "Invalid or missing database configuration"
      );
    }
  }
}
