import { createServer } from "node:tls";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";

// Loopback only. Require TLS and fixture authentication before accepting mail.
export function smtpFixture(accept) {
  const pfx = readFileSync(process.env.DL_TEST_SMTP_CERT);
  return createServer(
    { pfx, passphrase: "fixture", minVersion: "TLSv1.2" },
    (socket) => {
      socket.setTimeout(10000, () => socket.destroy());
      const reply = (line) => socket.write(line + "\r\n");
      reply("220 localhost ESMTP");
      let state = "hello";
      const lines = [];
      forSmtpLines();
      async function forSmtpLines() {
        for await (const line of createInterface({
          input: socket,
          crlfDelay: Infinity,
        })) {
          if (state === "data") {
            if (line !== ".") {
              lines.push(line);
              continue;
            }
            reply(accept(lines.join("\r\n")) ? "250 queued" : "550 rejected");
            state = "done";
          } else if (line === "QUIT") {
            socket.end("221 bye\r\n");
            return;
          } else if (state === "hello" && line.startsWith("EHLO ")) {
            reply("250-localhost");
            reply("250 AUTH LOGIN");
            state = "auth";
          } else if (state === "auth" && line === "AUTH LOGIN") {
            reply("334 VXNlcm5hbWU6");
            state = "user";
          } else if (state === "user") {
            assert.ok(
              Buffer.from(line, "base64").toString() === "sender@example.test",
            );
            reply("334 UGFzc3dvcmQ6");
            state = "password";
          } else if (state === "password") {
            assert.ok(Buffer.from(line, "base64").toString() === "fixture");
            reply("235 authenticated");
            state = "from";
          } else if (
            state === "from" &&
            line === "MAIL FROM:<sender@example.test>"
          ) {
            reply("250 ok");
            state = "to";
          } else if (
            state === "to" &&
            /^RCPT TO:<[\w-]+@example\.test>$/.test(line)
          ) {
            reply("250 ok");
            state = "body";
          } else if (state === "body" && line === "DATA") {
            reply("354 proceed");
            state = "data";
          } else if (state === "done" && line === "RSET") {
            reply("250 reset");
          } else {
            socket.end("503 unexpected command\r\n");
            return;
          }
        }
      }
    },
  );
}
