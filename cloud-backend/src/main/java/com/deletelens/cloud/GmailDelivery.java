package com.deletelens.cloud;

import com.fasterxml.jackson.databind.*;
import jakarta.mail.*;
import jakarta.mail.internet.*;
import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import org.springframework.stereotype.Service;

/** One transport per deployment. Never resubmit a possibly accepted message. */
@Service
final class GmailDelivery {

  private final ObjectMapper json;
  private final HttpClient http = HttpClient.newBuilder()
    .connectTimeout(Duration.ofSeconds(6))
    .build();
  private final String sender = setting("GMAIL_USER");
  private final String client = setting("GMAIL_CLIENT_ID");
  private final String secret = setting("GMAIL_CLIENT_SECRET");
  private final String refresh = setting("GMAIL_REFRESH_TOKEN");
  private final boolean smtp = "smtp".equals(setting("DL_MAIL_TRANSPORT"));
  private String bearer;
  private long renewAt;

  GmailDelivery(Db db) {
    json = db.json;
  }

  private static String setting(String key) {
    return System.getenv().getOrDefault(key, "").strip();
  }

  static boolean configured(Map<String, String> env) {
    String sender = env.getOrDefault("GMAIL_USER", "").strip();
    if (
      !sender.matches("[^\\s@<>,;]+@[^\\s@<>,;]+\\.[^\\s@<>,;]+")
    ) return false;
    return switch (env.getOrDefault("DL_MAIL_TRANSPORT", "gmail-api")) {
      case "smtp" -> Set.of("465", "587").contains(
        env.getOrDefault("GMAIL_SMTP_PORT", "465")
      ) &&
        ((Secrets.testing() && "fixture".equals(env.get("GMAIL_CLIENT_ID"))) ||
          password(env).matches("[a-zA-Z0-9]{16}"));
      case "gmail-api" -> !env.getOrDefault("GMAIL_CLIENT_ID", "").isBlank() &&
        !env.getOrDefault("GMAIL_CLIENT_SECRET", "").isBlank() &&
        !env.getOrDefault("GMAIL_REFRESH_TOKEN", "").isBlank();
      default -> false;
    };
  }

  private static String password(Map<String, String> env) {
    return env.getOrDefault("GMAIL_APP_PASSWORD", "").replaceAll("\\s+", "");
  }

  static Properties smtpSettings(int port) {
    var settings = new Properties();
    settings.setProperty("mail.smtp.auth", "true");
    settings.setProperty("mail.smtp.ssl.checkserveridentity", "true");
    settings.setProperty("mail.smtp.ssl.protocols", "TLSv1.3 TLSv1.2");
    if (port == 465) {
      settings.setProperty("mail.smtp.ssl.enable", "true");
    } else if (port == 587) {
      settings.setProperty("mail.smtp.starttls.enable", "true");
      settings.setProperty("mail.smtp.starttls.required", "true");
    } else throw new IllegalArgumentException("Unsupported SMTP port");
    settings.setProperty("mail.smtp.connectiontimeout", "6000");
    settings.setProperty("mail.smtp.timeout", "12000");
    settings.setProperty("mail.smtp.writetimeout", "12000");
    settings.setProperty("mail.smtp.quitwait", "false");
    return settings;
  }

  private void sendSmtp(MimeMessage message) throws MessagingException {
    int port = Integer.parseInt(
      System.getenv().getOrDefault("GMAIL_SMTP_PORT", "465")
    );
    var session = Session.getInstance(smtpSettings(port));
    message.saveChanges();
    try (var transport = session.getTransport("smtp")) {
      if (Secrets.testing()) {
        transport.connect("127.0.0.1", 18190, "sender@example.test", "fixture");
      } else {
        transport.connect(
          "smtp.gmail.com",
          port,
          sender,
          password(System.getenv())
        );
      }
      transport.sendMessage(message, message.getAllRecipients());
    }
  }

  private static String form(String input) {
    return URLEncoder.encode(input, StandardCharsets.UTF_8);
  }

  private static URI endpoint(String url) {
    if (Secrets.testing() && "fixture".equals(setting("GMAIL_CLIENT_ID"))) {
      return URI.create("http://127.0.0.1:18190" + URI.create(url).getPath());
    }
    return URI.create(url);
  }

  private synchronized String token() throws Exception {
    long now = System.currentTimeMillis();
    if (bearer != null && now < renewAt) return bearer;
    String body =
      "grant_type=refresh_token&refresh_token=" +
      form(refresh) +
      "&client_id=" +
      form(client) +
      "&client_secret=" +
      form(secret);
    var request = HttpRequest.newBuilder(
      endpoint("https://oauth2.googleapis.com/token")
    )
      .timeout(Duration.ofSeconds(12))
      .header("Content-Type", "application/x-www-form-urlencoded")
      .POST(HttpRequest.BodyPublishers.ofString(body))
      .build();
    var result = http.send(request, HttpResponse.BodyHandlers.ofString());
    if (result.statusCode() != 200) throw new IOException(
      "Gmail authorization failed"
    );
    JsonNode data = json.readTree(result.body());
    bearer = data.path("access_token").asText("");
    if (bearer.isBlank()) throw new IOException("Gmail token unavailable");
    renewAt =
      now + 1000L * (Math.min(3600, data.path("expires_in").asInt()) - 60);
    return bearer;
  }

  void send(String recipient, String purpose, String code) throws Exception {
    String action = purpose.equals("signup")
      ? "verify your email"
      : "reset your password";
    var message = new MimeMessage(Session.getInstance(new Properties()));
    message.setFrom(new InternetAddress(sender, "DeleteLens", "UTF-8"));
    message.setRecipient(
      Message.RecipientType.TO,
      new InternetAddress(recipient, true)
    );
    message.setSubject("DeleteLens · " + action, "UTF-8");
    message.setText(
      "Use " +
        code +
        " to " +
        action +
        " in DeleteLens. This code expires in 10 minutes. Never share it. If you did not request this, ignore this email.",
      "UTF-8"
    );
    if (smtp) {
      sendSmtp(message);
      return;
    }
    var bytes = new ByteArrayOutputStream();
    message.writeTo(bytes);
    String raw = Base64.getUrlEncoder()
      .withoutPadding()
      .encodeToString(bytes.toByteArray());
    var request = HttpRequest.newBuilder(
      endpoint("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")
    )
      .timeout(Duration.ofSeconds(15))
      .header("Content-Type", "application/json")
      .header("Authorization", "Bearer " + token())
      .POST(
        HttpRequest.BodyPublishers.ofString(
          json.writeValueAsString(Map.of("raw", raw))
        )
      )
      .build();
    var result = http.send(request, HttpResponse.BodyHandlers.discarding());
    if (result.statusCode() == 401) synchronized (this) {
      bearer = null;
    }
    if (result.statusCode() != 200) throw new IOException(
      "Gmail delivery failed"
    );
  }
}
