import { describe, expect, it } from "vitest";
import { createGmail } from "../../../src/adapters/gmail";
const raw = "From: Karthik <head@office.example>\r\nTo: bot@pilot.example\r\nSubject: Rules\r\nMessage-ID: <a@office.example>\r\nAuthentication-Results: mx.google.com; dkim=pass header.i=@office.example; dmarc=pass\r\n\r\nMaximum 5%\r\n";
function fake(o: { already?: boolean; status?: number } = {}) {
  const calls: { url: string; body?: string }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input); calls.push({ url, body: typeof init?.body === "string" ? init.body : undefined });
    const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status });
    if (url.includes("oauth2")) return json({ access_token: "t", expires_in: 3600 });
    if (url.includes("/messages/send")) return json({ id: "x" }, o.status ?? 200);
    if (url.includes("format=raw")) return json({ raw: Buffer.from(raw).toString("base64url"), internalDate: "1797418800000", labelIds: ["SPAM"], threadId: "th1" });
    return json({ messages: url.includes("in%3Asent") && !url.includes("-in%3Asent") ? (o.already ? [{ id: "s" }] : []) : [{ id: "m1", threadId: "th1" }] });
  }) as typeof fetch;
  return { calls, box: createGmail({ clientId: "c", clientSecret: "s", refreshToken: "r", address: "bot@pilot.example", trustedEmail: "head@office.example", fetch: f }) };
}
describe("Gmail", () => {
  it("IN-19 finds mail in spam and only asks for the trusted address", async () => {
    const { box, calls } = fake(); const m = await box.fetchNew("2026-12-16T00:00:00Z"); expect(m[0]).toMatchObject({ from: "head@office.example", folder: "spam", messageId: "<a@office.example>" }); expect(m[0]!.authResults).toHaveLength(1);
    const q = new URL(calls.find((c) => c.url.includes("messages?"))!.url).searchParams; expect(q.get("q")).toContain("from:head@office.example"); expect(q.get("includeSpamTrash")).toBe("true");
  });
  it("OUT-07 does not send a report twice when the first answer was lost", async () => { const { box, calls } = fake({ already: true }); await box.send({ to: "head@office.example", subject: "R", text: "t", key: "report-daily-2026-12-16" }); expect(calls.some((c) => c.url.includes("messages/send"))).toBe(false); });
  it("replies in the same thread", async () => { const { box, calls } = fake(); await box.fetchNew("2026-12-16T00:00:00Z"); await box.send({ to: "head@office.example", subject: "Re: Rules", text: "ok", inReplyTo: "<a@office.example>", key: "reply-1" }); const b = JSON.parse(calls.at(-1)!.body!); expect(b.threadId).toBe("th1"); expect(Buffer.from(b.raw, "base64url").toString()).toContain("In-Reply-To: <a@office.example>"); });
  it("reports a failed send instead of hiding it", async () => { await expect(fake({ status: 500 }).box.send({ to: "a@b.example", subject: "s", text: "t", key: "k" })).rejects.toThrow("500"); });
});
