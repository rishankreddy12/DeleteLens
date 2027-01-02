package com.deletelens.cloud;

import static org.junit.jupiter.api.Assertions.*;

import java.util.*;
import org.junit.jupiter.api.Test;

class DeploymentSettingsTest {

  static Map<String, String> staging() {
    var env = new HashMap<String, String>();
    env.put("DL_DEPLOYMENT", "staging");
    env.put("DL_ORIGIN", "https://staging.example.test");
    env.put(
      "DATABASE_URL",
      "postgresql://user:secret@pg.example.test/test?sslmode=require"
    );
    env.put("DL_POSTGRES_TARGET", "pg.example.test:5432/test");
    env.put("DL_MYSQL_URL", "mysql://user:secret@mysql.example.test:3321/test");
    env.put("DL_MYSQL_TARGET", "mysql.example.test:3321/test");
    env.put("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_teststore_dummy");
    env.put("DL_BLOB_STORE_ID", "teststore");
    env.put("DL_GATEWAY_KEY", "g".repeat(32));
    env.put("DL_OTP_SECRET", "o".repeat(32));
    env.put("GMAIL_USER", "sender@example.test");
    for (String name : List.of(
      "GMAIL_CLIENT_ID",
      "GMAIL_CLIENT_SECRET",
      "GMAIL_REFRESH_TOKEN"
    ))
      env.put(name, "dummy");
    return env;
  }

  @Test
  void acceptsPinnedStores() {
    assertDoesNotThrow(() -> DeploymentSettings.validate(staging()));
  }

  @Test
  void deploymentRequiresCredentialsAndPins() {
    for (String k : staging().keySet()) {
      if (k.equals("DL_DEPLOYMENT")) continue;
      var env = staging();
      env.remove(k);
      assertThrows(
        IllegalStateException.class,
        () -> DeploymentSettings.validate(env),
        k
      );
    }
  }

  @Test
  void rejectsWrongDatabaseOrProductionOriginWithoutLoggingValues() {
    Map.of(
      "DATABASE_URL",
      "postgres://user:secret@bundled.local/empty",
      "DL_POSTGRES_TARGET",
      "pg.example.test:5432/wrong",
      "DL_MYSQL_TARGET",
      "mysql.example.test:3306/test",
      "DL_BLOB_STORE_ID",
      "other",
      "DL_ORIGIN",
      "https://deletelens.vercel.app",
      "DL_INTEGRATION_TEST",
      "true",
      "DL_TEST_SQLITE_DIR",
      "/tmp",
      "DL_OTP_SECRET",
      "g".repeat(32)
    ).forEach((k, v) -> {
      var env = staging();
      env.put(k, v);
      var error = assertThrows(
        IllegalStateException.class,
        () -> DeploymentSettings.validate(env),
        k
      );
      assertFalse(error.getMessage().contains(v));
    });
  }

  @Test
  void oldHostedConfigurationCannotSkipMailValidation() {
    var env = staging();
    env.remove("DL_DEPLOYMENT");
    env.remove("GMAIL_REFRESH_TOKEN");
    assertThrows(IllegalStateException.class, () ->
      DeploymentSettings.validate(env)
    );
  }

  @Test
  void smtpNeedsOnlyAnAppPasswordAndAnEncryptedPort() {
    var env = staging();
    env
      .keySet()
      .removeAll(
        List.of("GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN")
      );
    env.put("DL_MAIL_TRANSPORT", "smtp");
    assertThrows(IllegalStateException.class, () ->
      DeploymentSettings.validate(env)
    );
    env.put("GMAIL_APP_PASSWORD", "abcd efgh ijkl mnop");
    assertDoesNotThrow(() -> DeploymentSettings.validate(env));
    env.put("GMAIL_SMTP_PORT", "587");
    assertDoesNotThrow(() -> DeploymentSettings.validate(env));
    for (String key : List.of(
      "GMAIL_USER",
      "GMAIL_APP_PASSWORD",
      "DL_MAIL_TRANSPORT",
      "GMAIL_SMTP_PORT"
    )) {
      var invalid = new HashMap<>(env);
      invalid.put(key, "invalid");
      assertThrows(IllegalStateException.class, () ->
        DeploymentSettings.validate(invalid)
      );
    }
  }

  @Test
  void smtpAuthenticatesOnlyOverVerifiedTls() {
    for (int port : List.of(465, 587)) {
      var settings = GmailDelivery.smtpSettings(port);
      assertEquals("true", settings.getProperty("mail.smtp.auth"));
      assertEquals(
        "true",
        settings.getProperty("mail.smtp.ssl.checkserveridentity")
      );
      assertEquals(
        "true",
        settings.getProperty(
          port == 465 ? "mail.smtp.ssl.enable" : "mail.smtp.starttls.required"
        )
      );
      assertNull(settings.getProperty("mail.smtp.ssl.trust"));
    }
    assertThrows(IllegalArgumentException.class, () ->
      GmailDelivery.smtpSettings(25)
    );
  }
}
