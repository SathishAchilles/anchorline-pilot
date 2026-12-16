import MailComposer from "nodemailer/lib/mail-composer";
import type { Mailbox } from "../core/ports";
import { toInbound } from "./mail";

export interface GmailOptions { clientId: string; clientSecret: string; refreshToken: string; address: string; trustedEmail: string; fetch?: typeof fetch }

/**
 * Gmail over its API, with read and send permission only.
 * The account is shared with other uses, so it reads ONLY messages that claim to come from the trusted address.
 */
export function createGmail(o: GmailOptions): Mailbox {
  const http = o.fetch ?? fetch;
  let token = { value: "", until: 0 };
  async function access() {
    if (token.until > Date.now()) return token.value;
    const r = await http("https://oauth2.googleapis.com/token", { method: "POST", signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({ client_id: o.clientId, client_secret: o.clientSecret, refresh_token: o.refreshToken, grant_type: "refresh_token" }) });
    if (!r.ok) throw new Error(`Gmail sign-in failed (${r.status})`);
    const j = (await r.json()) as { access_token: string; expires_in: number };
    token = { value: j.access_token, until: Date.now() + (j.expires_in - 120) * 1000 };
    return token.value;
  }
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const r = await http(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { ...init, signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${await access()}`, "content-type": "application/json" } });
    if (!r.ok) throw new Error(`Gmail request failed (${r.status})`);
    return (await r.json()) as T;
  }
  const search = async (q: string) => (await call<{ messages?: { id: string; threadId: string }[] }>(`messages?${new URLSearchParams({ q, includeSpamTrash: "true", maxResults: "50" })}`)).messages ?? [];
  const threads = new Map<string, string>();

  return {
    async fetchNew(since) {
      const found = await search(`from:${o.trustedEmail} after:${Math.floor(Date.parse(since) / 1000)} -in:trash -in:sent`);
      const out = [];
      for (const m of found) {
        const full = await call<{ raw: string; internalDate: string; labelIds?: string[]; threadId: string }>(`messages/${m.id}?format=raw`);
        const mail = await toInbound(Buffer.from(full.raw, "base64url"), full.labelIds?.includes("SPAM") ? "spam" : "inbox", 0, new Date(Number(full.internalDate)));
        mail.id = m.id; threads.set(mail.messageId, full.threadId); out.push(mail);
      }
      return out;
    },
    async send(m) {
      // Gmail gives every message a new id, so a lost answer is resolved by looking for our own marker.
      const marker = `anchorline-${Buffer.from(m.key).toString("hex").slice(-40)}`;
      if (m.key.startsWith("report-") && (await search(`in:sent "${marker}"`)).length) return;
      const raw = await new MailComposer({ from: { name: "Anchorline Pilot", address: o.address }, to: m.to, subject: m.subject, text: `${m.text}\n\nRef: ${marker}`, html: m.html, inReplyTo: m.inReplyTo, references: m.inReplyTo }).compile().build();
      await call("messages/send", { method: "POST", body: JSON.stringify({ raw: raw.toString("base64url"), threadId: m.inReplyTo ? threads.get(m.inReplyTo) : undefined }) });
    },
  };
}
