package com.deletelens.cloud;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

class ConnectionFormatTest {

  @Test
  void acceptsNeonCopyFormats() {
    String url =
      "postgresql://user:p%40ss@db.example.test:5432/neondb?sslmode=require&channel_binding=require";
    for (String input : new String[] {
      url,
      " psql '" + url + "' ",
      "DATABASE_URL=\"" + url + "\"",
      "jdbc:" + url,
    }) {
      var uri = Secrets.uri(input, "postgres(ql)?");
      assertEquals("db.example.test", uri.getHost());
      assertEquals("user:p@ss", Secrets.decode(uri.getRawUserInfo()));
    }
  }

  @Test
  void rejectsIncompleteInputsWithoutLoggingThem() {
    for (String input : new String[] {
      "postgres://db.example.test/foo",
      "psql 'postgresql://user:p@db.example.test/foo' --command=invalid",
      "mysql://u:p@db.example.test/db",
    }) {
      var error = assertThrows(IllegalStateException.class, () ->
        Secrets.uri(input, "postgres(ql)?")
      );
      assertFalse(error.getMessage().contains("example.test"));
    }
  }
}
