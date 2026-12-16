import type { Clock, Mailbox } from "../../src/core/ports";
import type { InboundEmail } from "../../src/core/types";

export type Outgoing = Parameters<Mailbox["send"]>[0];

/** What Gmail writes for a correctly signed message from `domain`. */
export const gmailPass = (domain: string) => `mx.google.com; dkim=pass header.i=@${domain} header.s=s1 header.b=abc; spf=pass smtp.mailfrom=${domain}; dmarc=pass header.from=${domain}`;

let made = 0;

export class FakeMailbox implements Mailbox {
  readonly inbox: InboundEmail[] = [];
  /** Emails that reached their recipient. */
  readonly sent: (Outgoing & { at: string })[] = [];
  readonly attempts: Outgoing[] = [];
  /** Set to make reading fail, as an expired login would. Mail still arrives meanwhile. */
  readError: Error | null = null;
  private sendFailures: { error: Error; delivered: boolean }[] = [];

  constructor(private clock: Clock) {}

  /** Delivers a genuine, signed email unless the test overrides something. */
  receive(m: Partial<InboundEmail> & { from: string; body: string }): InboundEmail {
    const n = ++made;
    const email: InboundEmail = {
      id: `INBOX:${n}`, messageId: `<m${n}@mail.example>`, fromName: "", subject: "", receivedAt: this.clock.now().toISOString(), folder: "INBOX",
      authResults: [gmailPass(m.from.split("@")[1] ?? "")], ...m,
    };
    this.inbox.push(email);
    return email;
  }
  /** Fails the next `times` sends. With `delivered`, the email arrives but the sender sees an error. */
  failSends(times: number, delivered = false, error = new Error("SMTP connection lost")) {
    for (let i = 0; i < times; i++) this.sendFailures.push({ error, delivered });
  }

  async fetchNew(sinceIso: string): Promise<InboundEmail[]> {
    if (this.readError) throw this.readError;
    const now = this.clock.now().toISOString();
    return this.inbox.filter((e) => e.receivedAt >= sinceIso && e.receivedAt <= now).map((e) => ({ ...e }));
  }
  async send(m: Outgoing): Promise<void> {
    this.attempts.push(m);
    const failure = this.sendFailures.shift();
    if (!failure || failure.delivered) this.sent.push({ ...m, at: this.clock.now().toISOString() });
    if (failure) throw failure.error;
  }
}
