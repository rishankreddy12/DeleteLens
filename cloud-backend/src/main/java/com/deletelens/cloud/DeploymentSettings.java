package com.deletelens.cloud;

import java.net.URI;
import java.util.Map;

/** Validate settings before Spring opens a database connection. Never echo secrets. */
final class DeploymentSettings {

  private DeploymentSettings() {}

  static void validate(Map<String, String> env) {
    if ("true".equals(env.get("DL_INTEGRATION_TEST"))) {
      if (
        env.containsKey("DL_DEPLOYMENT") ||
        env.containsKey("RENDER") ||
        env.containsKey("K_SERVICE") ||
        env.containsKey("VERCEL") ||
        !"http://127.0.0.1:18189".equals(env.get("DL_ORIGIN")) ||
        !"fixture".equals(env.get("GMAIL_CLIENT_ID")) ||
        !"fixture".equals(env.get("GMAIL_CLIENT_SECRET")) ||
        !"fixture".equals(env.get("GMAIL_REFRESH_TOKEN")) ||
        !"sender@example.test".equals(env.get("GMAIL_USER")) ||
        !env.getOrDefault("GMAIL_APP_PASSWORD", "").isBlank() ||
        !env.getOrDefault("BLOB_READ_WRITE_TOKEN", "").isBlank() ||
        !"127.0.0.1".equals(
          Secrets.uri(env.get("DATABASE_URL"), "postgres(ql)?").getHost()
        ) ||
        !"127.0.0.1".equals(
          Secrets.uri(env.get("DL_MYSQL_URL"), "mysql").getHost()
        )
      ) throw new IllegalStateException(
        "Integration fixtures require isolated local settings"
      );
      return;
    }
    if (
      env.containsKey("DL_TEST_SQLITE_DIR") ||
      "fixture".equals(env.get("GMAIL_CLIENT_ID"))
    ) throw new IllegalStateException(
      "Test settings are not permitted on the server"
    );

    String gateway = required(env, "DL_GATEWAY_KEY"),
      proof = required(env, "DL_OTP_SECRET");
    if (
      gateway.length() < 32 ||
      proof.length() < 32 ||
      Secrets.same(gateway, proof)
    ) throw new IllegalStateException(
      "Use separate gateway and OTP secrets of at least 32 characters"
    );
    if (!GmailDelivery.configured(env)) throw new IllegalStateException(
      "Check the selected mail transport and its credentials"
    );

    // The portable release pins both targets separately from credentials.
    // A provider-injected DATABASE_URL must never silently select a fresh database.
    if (!env.containsKey("DL_DEPLOYMENT")) return;
    String mode = env.get("DL_DEPLOYMENT");
    if (
      !"staging".equals(mode) && !"production".equals(mode)
    ) throw new IllegalStateException(
      "DL_DEPLOYMENT must be staging or production"
    );
    String origin = required(env, "DL_ORIGIN");
    if (
      !origin.matches("https://[a-zA-Z0-9.-]+") ||
      ("staging".equals(mode) &&
        origin.equalsIgnoreCase("https://deletelens.vercel.app"))
    ) throw new IllegalStateException(
      "Set the correct HTTPS origin for this deployment"
    );
    checkTarget(
      env,
      "DL_POSTGRES_TARGET",
      Secrets.uri(required(env, "DATABASE_URL"), "postgres(ql)?"),
      5432
    );
    checkTarget(
      env,
      "DL_MYSQL_TARGET",
      Secrets.uri(required(env, "DL_MYSQL_URL"), "mysql"),
      3306
    );
    String[] parts = required(env, "BLOB_READ_WRITE_TOKEN").split("_");
    if (
      parts.length < 5 ||
      !parts[3].equalsIgnoreCase(required(env, "DL_BLOB_STORE_ID"))
    ) throw new IllegalStateException("Unexpected Blob store");
  }

  private static String required(Map<String, String> env, String key) {
    String value = env.get(key);
    if (value == null || value.isBlank()) throw new IllegalStateException(
      key + " is required"
    );
    return value;
  }

  private static void checkTarget(
    Map<String, String> env,
    String key,
    URI uri,
    int defaultPort
  ) {
    String expected = required(env, key);
    int port = uri.getPort() == -1 ? defaultPort : uri.getPort();
    if (
      !expected.equals(uri.getHost() + ":" + port + uri.getPath())
    ) throw new IllegalStateException("Database does not match " + key);
  }
}
