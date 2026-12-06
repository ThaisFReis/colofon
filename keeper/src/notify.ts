// E-mail for the keeper's notices, over SMTP with node:net/node:tls only.
// Contacts live in a local file, off-chain. One message per recipient, so a
// guardian never learns the other addresses, and addresses are never logged.
import { readFileSync } from "node:fs";
import { connect as tcpConnect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

export type NoticeKind = "owner_check_in_soon" | "guardians_confirm";
export type Contacts = Record<string, { owner?: string; guardians?: string[] }>;
export type Mail = { to: string; subject: string; text: string };
export type Send = (mail: Mail) => Promise<void>;

const LOCAL = new Set(["localhost", "127.0.0.1", "::1"]);

export function recipients(contacts: Contacts, planId: number, kind: NoticeKind): string[] {
  const plan = contacts[String(planId)];
  if (!plan) return [];
  return kind === "owner_check_in_soon" ? (plan.owner ? [plan.owner] : []) : (plan.guardians ?? []);
}

/** No amounts, names or addresses: e-mail is not a private channel. */
export function message(kind: NoticeKind, planId: number): Omit<Mail, "to"> {
  const pt = kind === "owner_check_in_soon"
    ? `O prazo do sinal de vida do plano ${planId} está terminando. Dê o sinal de vida (check-in) para manter o plano ativo.`
    : `O plano ${planId} está em prazo de espera (carência) e aguarda a confirmação dos guardiões. Confirme somente se tiver certeza do falecimento.`;
  const en = kind === "owner_check_in_soon"
    ? `The check-in deadline of plan ${planId} is close. Check in to keep the plan active.`
    : `Plan ${planId} is in its grace period and awaits the guardians. Confirm only if you are sure of the death.`;
  const subject = kind === "owner_check_in_soon" ? `Colofon: check-in, plan ${planId}` : `Colofon: guardians, plan ${planId}`;
  return { subject, text: `${pt}\n\n${en}\n\nColofon never asks for keys or secrets.\n` };
}

export function loadContacts(path: string): Contacts {
  return JSON.parse(readFileSync(path, "utf8")) as Contacts;
}

function address(a: string): string {
  if (!/^[^\s<>]+@[^\s<>]+$/.test(a)) throw new Error("invalid e-mail address");
  return a;
}

/** `smtps://user:pass@host:465`; plain `smtp://` only to this machine. */
export function smtpSender(url: string, from: string, timeoutMs = 15_000): Send {
  const u = new URL(url);
  const secure = u.protocol === "smtps:";
  if (!secure && !(u.protocol === "smtp:" && LOCAL.has(u.hostname))) {
    throw new Error("SMTP_URL must be smtps:// (plain smtp:// is accepted only for localhost)");
  }
  const port = Number(u.port || (secure ? 465 : 25));
  const user = decodeURIComponent(u.username);
  const pass = decodeURIComponent(u.password);
  address(from);

  return async ({ to, subject, text }) => {
    address(to);
    const socket: Socket = secure
      ? tlsConnect({ host: u.hostname, port, servername: u.hostname })
      : tcpConnect({ host: u.hostname, port });
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error("SMTP timeout")));
    let buffer = "";
    let wake: (() => void) | undefined;
    let failure: Error | undefined;
    socket.setEncoding("utf8");
    socket.on("data", (d) => { buffer += d; wake?.(); });
    socket.on("error", (e) => { failure = e; wake?.(); });
    socket.on("close", () => { failure ??= new Error("SMTP connection closed"); wake?.(); });

    // A reply ends at a line "NNN text" (continuation lines use "NNN-").
    const expect = async (code: number) => {
      for (;;) {
        const m = buffer.match(/^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\n/);
        if (m) {
          buffer = buffer.slice(m[0].length);
          if (Number(m[1]) !== code) throw new Error(`SMTP replied ${m[1]}, expected ${code}`);
          return;
        }
        if (failure) throw failure;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    };
    const command = async (line: string, code: number) => {
      socket.write(`${line}\r\n`);
      await expect(code);
    };
    try {
      await expect(220);
      await command("EHLO colofon-keeper", 250);
      if (user) await command(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`).toString("base64")}`, 235);
      await command(`MAIL FROM:<${from}>`, 250);
      await command(`RCPT TO:<${to}>`, 250);
      await command("DATA", 354);
      // Base64 body: no line can start with "." or exceed the SMTP line limit.
      const body = Buffer.from(text, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
      await command([
        `From: Colofon <${from}>`,
        `To: <${to}>`,
        `Subject: ${subject.replace(/[\r\n]/g, " ")}`,
        `Date: ${new Date().toUTCString()}`,
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "Content-Transfer-Encoding: base64",
        "",
        body,
        ".",
      ].join("\r\n"), 250);
      socket.write("QUIT\r\n");
    } finally {
      socket.end();
    }
  };
}
