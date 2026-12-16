import { expect, it } from "vitest";
import { createNews } from "../../../src/adapters/news";
it("sends the contact address to the SEC and to nobody else", async () => {
  const seen: [string, string][] = []; const f = (async (u: string | URL | Request, i?: RequestInit) => { const h = new Headers(i?.headers); seen.push([new URL(String(u)).hostname, h.get("user-agent") ?? ""]); return new Response("", { status: 500 }); }) as typeof fetch;
  const n = createNews({ alpaca: { key: "k", secret: "s" }, userAgent: "Pilot/1.0", secContact: "me@office.example", fetch: f, retryDelayMs: 1 });
  await n.fetch("2026-12-16T00:00:00Z"); await n.checkLink("https://www.sec.gov/Archives/x"); await n.checkLink("https://sec.gov.evil.example/x"); await n.checkLink("https://www.benzinga.com/x");
  const sec = seen.filter(([h]) => h === "www.sec.gov"), rest = seen.filter(([h]) => h !== "www.sec.gov"); expect(sec.length).toBeGreaterThan(1); expect(rest.length).toBeGreaterThan(3);
  expect(sec.every(([, a]) => a.includes("me@office.example"))).toBe(true); expect(rest.some(([, a]) => a.includes("me@office.example"))).toBe(false);
});
