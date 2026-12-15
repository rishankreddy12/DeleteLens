import test from "node:test";
import assert from "node:assert/strict";
import { engines } from "../cloud/native-driver.mjs";

test("only advertise MySQL when the production URI is usable", () => {
  const original = process.env.DL_MYSQL_URL;
  try {
    for (const uri of [
      "mysql://user:passhost:3306/db",
      "mysql://host:3306/db",
      "mysql://user:pass@host:3306/",
      "mysql://user:%xx@host:3306/db",
      "postgres://user:pass@host/db",
    ]) {
      process.env.DL_MYSQL_URL = uri;
      assert.equal(engines().MySQL, false);
    }
    process.env.DL_MYSQL_URL = "mysql://user:p%40ss@host:3306/db-test";
    assert.equal(engines().MySQL, true);
  } finally {
    if (original === undefined) delete process.env.DL_MYSQL_URL;
    else process.env.DL_MYSQL_URL = original;
  }
});
