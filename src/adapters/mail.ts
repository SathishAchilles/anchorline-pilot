import { createHash } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import type { Mailbox } from "../core/ports";
import type { InboundEmail } from "../core/types";
import { messageOf } from "./http";

export interface MailboxOptions {
  user: string; password: string; fromName?: string;
  imapHost?: string; imapPort?: number; smtpHost?: string; smtpPort?: number;
}

/** The parts of an IMAP connection used here, so tests can supply a fake one. */
export interface ImapConnection {
  connect(): Promise<unknown>;
  logout(): Promise<unknown>;
  close(): unknown;
  list(): Promise<{ path: string; specialUse?: string; name?: string }[]>;
  getMailboxLock(path: string, o: { readOnly: boolean }): Promise<{ release(): void }>;
  search(q: { since: Date }, o: { uid: boolean }): Promise<number[] | false | undefined>;
  fetchAll(range: number[], q: { uid: boolean; internalDate: boolean; source: { maxLength: number } }, o: { uid: boolean }): Promise<{ uid: number; internalDate?: Date | string; source?: Buffer }[]>;
}
export interface OutgoingMail {
  from: { name: string; address: string }; to: string; subject: string; text: string; html?: string;
  messageId: string; inReplyTo?: string; references?: string; headers: Record<string, string>;
}
export interface MailTransport { sendMail(m: OutgoingMail): Promise<unknown> }
export interface MailDeps { imap?: () => ImapConnection; smtp?: MailTransport }

const ADDRESS = /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/;
const MAX_BYTES = 1_000_000;

/** The same `key` always gives the same Message-ID, so a retried report is recognisably the same email. */
export function messageIdFor(key: string, user: string): string {
  return `<${createHash("sha256").update(key).digest("hex").slice(0, 40)}@${user.split("@")[1]}>`;
}

/** Reads one raw message. A message that cannot be read comes back with no sender, so it can never be trusted. */
export async function toInbound(raw: Buffer, folder: string, uid: number, receivedAt: Date): Promise<InboundEmail> {
  const fallbackId = `<no-id-${createHash("sha256").update(raw).digest("hex").slice(0, 32)}>`;
  const base = { id: `${folder}:${uid}`, folder, receivedAt: receivedAt.toISOString() };
  try {
    const mail = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true });
    const lines = mail.headerLines ?? [];
    const senders = mail.from?.value ?? [];
    // Two From headers or two addresses are a known way to show one sender and authenticate another.
    const single = lines.filter((h) => h.key === "from").length === 1 && senders.length === 1 ? senders[0]! : null;
    return {
      ...base, messageId: mail.messageId || fallbackId, from: single?.address?.toLowerCase() ?? "", fromName: single?.name ?? "",
      subject: mail.subject ?? "", body: mail.text ?? "",
      authResults: lines.filter((h) => h.key === "authentication-results")
        .map((h) => h.line.replace(/^authentication-results:\s*/i, "").replace(/\r?\n[ \t]+/g, " ").trim()),
    };
  } catch (e) {
    return { ...base, messageId: fallbackId, from: "", fromName: "", subject: `(unreadable message: ${messageOf(e).slice(0, 80)})`, body: "", authResults: [] };
  }
}

export function createMailbox(opts: MailboxOptions, deps: MailDeps = {}): Mailbox {
  if (!ADDRESS.test(opts.user)) throw new Error("The system mailbox address is missing or malformed");
  if (!opts.password && !(deps.imap && deps.smtp)) throw new Error("The system mailbox password is missing");
  const auth = { user: opts.user, pass: opts.password };

  const openImap = deps.imap ?? ((): ImapConnection => {
    const client = new ImapFlow({
      host: opts.imapHost ?? "imap.gmail.com", port: opts.imapPort ?? 993, secure: true, auth, logger: false,
      connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 30_000,
    });
    client.on("error", () => {}); // a dropped connection also rejects the call in progress
    return client as unknown as ImapConnection;
  });
  const smtpPort = opts.smtpPort ?? 465;
  const smtp: MailTransport = deps.smtp ?? nodemailer.createTransport({
    host: opts.smtpHost ?? "smtp.gmail.com", port: smtpPort, secure: smtpPort === 465, requireTLS: true, auth,
    connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 30_000,
  });

  return {
    async fetchNew(sinceIso) {
      const since = new Date(sinceIso);
      if (Number.isNaN(since.getTime())) throw new Error(`Not a time: ${sinceIso}`);
      const imap = openImap();
      const found = new Map<string, InboundEmail>();
      try {
        await imap.connect();
        const spam = (await imap.list()).find((f) => f.specialUse === "\\Junk")?.path;
        for (const folder of ["INBOX", ...(spam ? [spam] : [])]) {
          // Read-only, so nothing is marked as read.
          const lock = await imap.getMailboxLock(folder, { readOnly: true });
          try {
            // IMAP searches by whole days in the server's time zone, so ask for a day more and filter here.
            const uids = await imap.search({ since: new Date(since.getTime() - 86_400_000) }, { uid: true });
            if (!uids) throw new Error(`Could not search ${folder}`);
            if (!uids.length) continue;
            for (const m of await imap.fetchAll(uids, { uid: true, internalDate: true, source: { maxLength: MAX_BYTES } }, { uid: true })) {
              const at = new Date(m.internalDate ?? NaN);
              if (!m.source || Number.isNaN(at.getTime()) || at < since) continue;
              const email = await toInbound(m.source, folder, m.uid, at);
              if (!found.has(email.messageId)) found.set(email.messageId, email);
            }
          } finally { lock.release(); }
        }
        await imap.logout().catch(() => {});
      } finally { imap.close(); }
      return [...found.values()].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
    },

    async send(m) {
      if (!ADDRESS.test(m.to)) throw new Error("An email needs exactly one valid recipient");
      if (!m.key) throw new Error("An email needs a key");
      await smtp.sendMail({
        from: { name: opts.fromName ?? "Anchorline Pilot", address: opts.user }, to: m.to, subject: m.subject, text: m.text,
        ...(m.html ? { html: m.html } : {}), messageId: messageIdFor(m.key, opts.user),
        ...(m.inReplyTo ? { inReplyTo: m.inReplyTo, references: m.inReplyTo } : {}),
        headers: { "Auto-Submitted": "auto-generated" },
      });
    },
  };
}
