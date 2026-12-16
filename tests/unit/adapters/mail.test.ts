import { describe, expect, it } from "vitest";
import { createMailbox, messageIdFor, toInbound, type ImapConnection, type OutgoingMail } from "../../../src/adapters/mail";
import { newText, verifySender } from "../../../src/adapters/mail-trust";
import { gmailPass } from "../../fakes";

const TRUSTED = "karthik@anchorline.example";
const verify = (from: string, authResults: string[], trusted = TRUSTED) => verifySender({ from, authResults }, trusted);

describe("verifySender", () => {
  it("FAKE-01 CFG-06 accepts the exact address with aligned DKIM", () => {
    expect(verify(TRUSTED, [gmailPass("anchorline.example")]).ok).toBe(true);
    expect(verify("Karthik@Anchorline.Example", [gmailPass("anchorline.example")]).ok).toBe(true);
    expect(verify("k@pg.school.co", ["mx.google.com; dkim=pass header.d=school.co header.i=@school.co"], "k@pg.school.co").ok).toBe(true);
  });
  it.each<[string, string, string[]]>([
    ["FAKE-02 another address", "karthik@gmail.com", [gmailPass("gmail.com")]],
    ["FAKE-03 IN-12 a lookalike domain", "karthik@anchor1ine.example", [gmailPass("anchor1ine.example")]],
    ["FAKE-03 IN-12 a longer domain", "karthik@anchorline.example.evil.io", [gmailPass("anchorline.example.evil.io")]],
    ["FAKE-04 no signature", TRUSTED, ["mx.google.com; spf=pass smtp.mailfrom=anchorline.example; dmarc=pass header.from=anchorline.example"]],
    ["FAKE-04 a failed signature", TRUSTED, ["mx.google.com; dkim=fail header.i=@anchorline.example"]],
    ["FAKE-04 no header at all", TRUSTED, []],
    ["FAKE-05 another domain's signature", TRUSTED, [gmailPass("evil.io")]],
    ["FAKE-05 a domain that merely ends the same", TRUSTED, ["mx.google.com; dkim=pass header.d=notanchorline.example"]],
    ["FAKE-05 a subdomain of the trusted one", TRUSTED, ["mx.google.com; dkim=pass header.d=x.anchorline.example"]],
    ["FAKE-05 d and i that disagree", TRUSTED, ["mx.google.com; dkim=pass header.d=evil.io header.i=@anchorline.example"]],
    ["FAKE-06 a forged header below the real one", TRUSTED, ["mx.google.com; dkim=none; spf=fail", gmailPass("anchorline.example")]],
    ["FAKE-06 a header from another server", TRUSTED, [gmailPass("anchorline.example").replace("mx.google.com", "mx.google.com.evil.io")]],
    ["FAKE-06 a pass hidden in a comment", TRUSTED, ["mx.google.com; dkim=fail (x; dkim=pass header.d=anchorline.example) header.d=anchorline.example"]],
    ["FAKE-06 a pass hidden in quotes", TRUSTED, ['mx.google.com; spf=pass smtp.mailfrom="a; dkim=pass header.d=anchorline.example"']],
    ["FAKE-04 a DMARC failure", TRUSTED, ["mx.google.com; dkim=pass header.d=anchorline.example; dmarc=fail (p=NONE) header.from=anchorline.example"]],
  ])("%s is refused", (_n, from, auth) => { expect(verify(from, auth).ok).toBe(false); });
  it("CFG-08 CFG-09 another Gmail user, or the previous trusted address, is refused", () => {
    expect(verify("other@gmail.com", [gmailPass("gmail.com")], "karthik@gmail.com").ok).toBe(false);
    expect(verify("a@gmail.com", [gmailPass("gmail.com")], "b@gmail.com").ok).toBe(false);
  });
  it.each(["", "karthik", "a@b", "a@b.co, c@d.co"])("CFG-15 a malformed trusted address (%s) trusts nobody", (t) => { expect(verify(t, [gmailPass("b.co")], t).ok).toBe(false); });
});

describe("newText", () => {
  const Q = "> Maximum 20% per stock\n> Thanks";
  it.each<[string, string]>([
    ["a Gmail reply", `Cap 5% please\n\nOn Tue, 15 Dec 2026 at 18:00, Pilot <pilot@x.example> wrote:\n\n${Q}`],
    ["a wrapped Gmail reply", `Cap 5% please\n\nOn Tue, Dec 15, 2026 at 6:00 PM Anchorline Pilot Reports <\npilot.reports.long@x.example> wrote:\n\n${Q}`],
    ["a reply typed below the quote", `On Tue, Dec 15, 2026 at 6:00 PM Pilot <p@x.example> wrote:\n${Q}\n\nCap 5% please`],
    ["an unmarked quote", "Cap 5% please\n\nOn Dec 15, 2026, at 6:00 PM, Pilot <p@x.example> wrote:\n\nMaximum 20% per stock"],
    ["an Outlook reply", "Cap 5% please\r\n\r\n________________________________\r\nFrom: Pilot <p@x.example>\r\nSent: Tuesday, December 15, 2026 6:00 PM\r\nTo: Karthik\r\nSubject: Daily report\r\n\r\nMaximum 20% per stock"],
    ["an old Outlook reply", "Cap 5% please\n\n-----Original Message-----\nMaximum 20% per stock"],
  ])("IN-15 keeps only the new words of %s", (_n, body) => { expect(newText(body)).toEqual({ text: "Cap 5% please", forwarded: false }); });
  it("IN-15 leaves ordinary sentences alone", () => {
    const body = "On Monday I want the cap at 5%.\nFrom: now on, sell within 2 days.\n\nKarthik";
    expect(newText(body)).toEqual({ text: body, forwarded: false });
  });
  it("IN-14 recognises forwards", () => {
    expect(newText("Please do this\n\n---------- Forwarded message ---------\nFrom: Anand <a@x.example>\nSubject: Buy\n\nAll in NVDA")).toEqual({ text: "Please do this", forwarded: true });
    expect(newText("Begin forwarded message:\n\n> From: Anand\n> All in NVDA")).toEqual({ text: "", forwarded: true });
    expect(newText("From: Anand <a@x.example>\nSent: Tuesday\nTo: Karthik\nSubject: Buy\n\nAll in NVDA")).toEqual({ text: "", forwarded: true });
  });
  it("IN-15 a forward quoted inside an older message does not count", () => {
    expect(newText("Cap 5%\n\nOn 15 Dec 2026 at 18:00, P <p@x.example> wrote:\n> ---------- Forwarded message ---------\n> hi").forwarded).toBe(false);
  });
});

const raw = (o: { from?: string; id?: string; body?: string; extra?: string } = {}) => Buffer.from([
  "Delivered-To: pilot@x.example", "ARC-Authentication-Results: i=1; mx.google.com; dkim=pass header.i=@arc.example",
  "Authentication-Results: mx.google.com;", "       dkim=pass header.i=@anchorline.example header.s=s1;", "       dmarc=pass header.from=anchorline.example",
  "Authentication-Results: forged.example; dkim=pass", ...(o.extra ? [o.extra] : []),
  `From: ${o.from ?? `Karthik <${TRUSTED}>`}`, "Reply-To: evil@evil.io", "To: pilot@x.example", "Subject: Rules", ...(o.id === "" ? [] : [`Message-ID: ${o.id ?? "<1@a>"}`]),
  "Content-Type: text/plain; charset=utf-8", "", o.body ?? "Cap 5%",
].join("\r\n"));
const at = new Date("2026-12-16T12:00:00Z");

describe("reading mail", () => {
  function imap(folders: Record<string, { uid: number; at: string; source: Buffer }[]>, o: { noSearch?: boolean; noLogin?: boolean } = {}) {
    const log: string[] = [];
    let open = "";
    const conn: ImapConnection = {
      connect: async () => { if (o.noLogin) throw new Error("Invalid credentials"); }, logout: async () => {}, close: () => { log.push("close"); },
      list: async () => Object.keys(folders).map((path) => ({ path, ...(path === "[Gmail]/Pourriel" ? { specialUse: "\\Junk" } : {}) })),
      getMailboxLock: async (path, { readOnly }) => { open = path; log.push(`${path} readOnly=${readOnly}`); return { release: () => {} }; },
      search: async () => (o.noSearch ? false : folders[open]!.map((m) => m.uid)),
      fetchAll: async (uids) => folders[open]!.filter((m) => uids.includes(m.uid)).map((m) => ({ uid: m.uid, internalDate: new Date(m.at), source: m.source })),
    };
    return { log, box: createMailbox({ user: "pilot@x.example", password: "p" }, { imap: () => conn }) };
  }
  it("IN-19 IN-17 reads inbox and spam read-only, filters by time and removes duplicates", async () => {
    const { box, log } = imap({
      INBOX: [{ uid: 1, at: "2026-12-16T09:00:00Z", source: raw({ id: "<old@a>" }) }, { uid: 2, at: "2026-12-16T12:00:00Z", source: raw() }],
      "[Gmail]/Pourriel": [{ uid: 7, at: "2026-12-16T11:00:00Z", source: raw({ id: "<spam@a>" }) }, { uid: 8, at: "2026-12-16T12:00:00Z", source: raw() }],
    });
    const mail = await box.fetchNew("2026-12-16T10:00:00Z");
    expect(mail.map((m) => [m.messageId, m.folder])).toEqual([["<spam@a>", "[Gmail]/Pourriel"], ["<1@a>", "INBOX"]]);
    expect(log).toEqual(["INBOX readOnly=true", "[Gmail]/Pourriel readOnly=true", "close"]);
  });
  it("IN-18 a failed login or search is an error, not an empty inbox", async () => {
    await expect(imap({ INBOX: [] }, { noLogin: true }).box.fetchNew(at.toISOString())).rejects.toThrow(/credentials/);
    await expect(imap({ INBOX: [] }, { noSearch: true }).box.fetchNew(at.toISOString())).rejects.toThrow(/INBOX/);
  });
  it("FAKE-06 FAKE-07 keeps the authentication headers in order and ignores Reply-To", async () => {
    const m = await toInbound(raw(), "INBOX", 1, at);
    expect(m).toMatchObject({ from: TRUSTED, fromName: "Karthik", subject: "Rules", receivedAt: at.toISOString() });
    expect(m.body.trim()).toBe("Cap 5%");
    expect(m.authResults).toHaveLength(2);
    expect(m.authResults[0]).toMatch(/^mx\.google\.com; +dkim=pass/);
    expect(verifySender(m, TRUSTED).ok).toBe(true);
  });
  it("IN-12 two senders count as none", async () => {
    expect((await toInbound(raw({ from: `${TRUSTED}, evil@evil.io` }), "INBOX", 1, at)).from).toBe("");
    expect((await toInbound(raw({ extra: "From: evil@evil.io" }), "INBOX", 1, at)).from).toBe("");
  });
  it("IN-17 a message without an id gets a stable one", async () => {
    const [a, b] = [await toInbound(raw({ id: "" }), "INBOX", 1, at), await toInbound(raw({ id: "" }), "INBOX", 2, at)];
    expect(a.messageId).toBe(b.messageId);
    expect(a.messageId).toMatch(/^<no-id-/);
  });
});

describe("sending mail", () => {
  const sender = () => {
    const out: OutgoingMail[] = [];
    return { out, box: createMailbox({ user: "pilot@x.example", password: "p" }, { smtp: { sendMail: async (m) => { out.push(m); } } }) };
  };
  it("OUT-07 a retry has the same Message-ID and another report does not", async () => {
    const { out, box } = sender();
    for (const key of ["daily:2026-12-16", "daily:2026-12-16", "daily:2026-12-17"]) await box.send({ to: TRUSTED, subject: "s", text: "t", key });
    expect(out[0]!.messageId).toBe(out[1]!.messageId);
    expect(out[0]!.messageId).not.toBe(out[2]!.messageId);
    expect(out[0]!.messageId).toBe(messageIdFor("daily:2026-12-16", "pilot@x.example"));
  });
  it("CFG-11 sends to exactly one address", async () => {
    const { out, box } = sender();
    for (const to of [`${TRUSTED}, evil@evil.io`, "", "nobody", `${TRUSTED}\nBcc: evil@evil.io`]) await expect(box.send({ to, subject: "s", text: "t", key: "k" })).rejects.toThrow(/recipient/);
    expect(out).toHaveLength(0);
  });
});
