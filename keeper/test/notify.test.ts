// E-mail notices against a fake SMTP server on this machine.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { test } from "node:test";
import { message, recipients, smtpSender } from "../src/notify.ts";

async function fakeSmtp(rejectRcpt = false) {
  const lines: string[] = [];
  const server = createServer((s) => {
    let data = false;
    let buf = "";
    s.write("220 fake\r\n");
    s.on("data", (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        lines.push(line);
        if (data) {
          if (line === ".") { data = false; s.write("250 queued\r\n"); }
        } else if (line.startsWith("EHLO")) s.write("250-fake\r\n250 AUTH PLAIN\r\n");
        else if (line.startsWith("AUTH")) s.write("235 ok\r\n");
        else if (line.startsWith("RCPT") && rejectRcpt) s.write("550 no\r\n");
        else if (line === "DATA") { data = true; s.write("354 go\r\n"); }
        else if (line === "QUIT") s.end("221 bye\r\n");
        else s.write("250 ok\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { lines, server, url: `smtp://u:p@127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test("notify: sends one message with the notice", async () => {
  const f = await fakeSmtp();
  await smtpSender(f.url, "keeper@example.org")({ to: "owner@example.org", ...message("owner_check_in_soon", 3) });
  f.server.close();
  assert.ok(f.lines.includes("RCPT TO:<owner@example.org>"));
  assert.ok(f.lines.some((l) => l === "Subject: Colofon: check-in, plan 3"));
  const body = f.lines.slice(f.lines.indexOf("") + 1, f.lines.indexOf("."));
  assert.match(Buffer.from(body.join(""), "base64").toString("utf8"), /sinal de vida do plano 3/);
});

test("notify: a refusal from the server is an error", async () => {
  const f = await fakeSmtp(true);
  await assert.rejects(smtpSender(f.url, "keeper@example.org")({ to: "x@example.org", subject: "s", text: "t" }), /550/);
  f.server.close();
});

test("notify: refuses clear-text SMTP to another host and header injection", async () => {
  assert.throws(() => smtpSender("smtp://u:p@mail.example.org:25", "keeper@example.org"), /smtps/);
  await assert.rejects(
    smtpSender("smtp://127.0.0.1:1", "keeper@example.org")({ to: "a@b.org>\r\nRCPT TO:<c@d.org", subject: "s", text: "t" }),
    /invalid e-mail/,
  );
});

test("notify: the owner and the guardians get only their own notices", () => {
  const contacts = { "3": { owner: "o@example.org", guardians: ["g1@example.org", "g2@example.org"] } };
  assert.deepEqual(recipients(contacts, 3, "owner_check_in_soon"), ["o@example.org"]);
  assert.equal(recipients(contacts, 3, "guardians_confirm").length, 2);
  assert.deepEqual(recipients(contacts, 4, "guardians_confirm"), []);
});
