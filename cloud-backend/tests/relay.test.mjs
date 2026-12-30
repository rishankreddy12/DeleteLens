import { test } from "node:test";
import { createServer } from "node:http";
import mail from "../../frontend/node_modules/nodemailer/dist/esm/nodemailer.js";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { http } from "./http.mjs";
import { initialize } from "../../frontend/cloud/store.mjs";
import handler from "../../frontend/api/index.js";

test(
  "Spring and private Vercel relay verify single-use signup and reset codes",
  {
    skip: process.env.DL_OTP_DELIVERY !== "vercel",
  },
  async (t) => {
    await initialize();
    const delivered = [];
    t.mock.method(mail, "createTransport", () => ({
      sendMail: async (message) => {
        delivered.push(message.text.match(/\d{6}/)[0]);
        return { accepted: [message.to.address] };
      },
    }));
    Object.assign(process.env, {
      VERCEL_ENV: "production",
      VERCEL_PROJECT_ID: "prj_2XOsYaLCZ6WltO3t3joEuJINrrHm",
      GMAIL_USER: "test@example.test",
      GMAIL_APP_PASSWORD: "1234567890123456",
    });
    const server = createServer(async (req, res) => {
      res.status = (n) => {
        res.statusCode = n;
        return res;
      };
      res.json = (o) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(o));
      };
      let body = "";
      for await (const chunk of req) body += chunk;
      req.body = JSON.parse(body);
      await handler(req, res);
    });
    server.listen(18190, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const unauthorized = await fetch(
      "http://127.0.0.1:18190/api/internal/otp",
      { method: "POST", body: "{}" },
    );
    assert.equal(unauthorized.status, 404);
    const email = randomUUID() + "@example.test";
    const send = async (purpose) => {
      const result = await http("POST", "auth/code", { email, purpose });
      assert.equal(result.status, 200);
      for (let i = 0; i < 100 && !delivered.length; i++)
        await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(delivered.length, 1);
      return delivered.shift();
    };
    const code = await send("signup");
    const signup = () =>
      http("POST", "auth/signup", { email, code, password: "test-password" });
    assert.equal((await signup()).status, 200);
    assert.equal((await signup()).status, 400);
    assert.equal(
      (await http("POST", "auth/code", { email, purpose: "reset" })).status,
      429,
    );
    const { db } = await import("../../frontend/cloud/store.mjs");
    const { createHash } = await import("node:crypto");
    await db(
      "update dl_private.auth_limits set expires=now() where bucket=$1",
      [
        createHash("sha256")
          .update("mail-delay:" + email)
          .digest("hex"),
      ],
    );
    const resetCode = await send("reset");
    assert.equal(
      (
        await http("POST", "auth/reset", {
          email,
          code: resetCode,
          password: "test-replacement",
        })
      ).status,
      200,
    );
  },
);
