import { expect, it } from "vitest";
import { FakeAnalyst, FakeBroker, FakeClock, FakeMailbox, FakeNews } from "../fakes";
import { MemoryStore } from "../../src/server/store";
import { tick, type Deps } from "../../src/server/tick";
import { loadConfig, pilotEnd } from "../../src/server/config";
import { originalDate } from "../../src/adapters/news-parse";
import type { Report, Trade } from "../../src/core/types";
function setup(at = "2026-12-16T15:00:00Z") {
  const clock = new FakeClock(at), broker = new FakeBroker(clock), news = new FakeNews(clock), analyst = new FakeAnalyst(), mailbox = new FakeMailbox(clock), store = new MemoryStore(() => clock.now().getTime());
  broker.setPrice("SPY", 600); for (const t of ["AAAA", "AAAB"]) broker.setPrice(t, 50);
  const deps: Deps = { clock, broker, news, analyst, mailbox, store, config: { start: "2026-12-16", end: "2026-12-19", trustedEmail: "h@o.example", systemEmail: "b@p.example", initialCapital: 1e5, targetTrades: 20, reportLeadMin: 75, testMode: true, dashboardUrl: "" } };
  const good = (t: string, sig = {}) => { const a = news.publish({ headline: `${t} wins big contract`, tickers: [t] }); analyst.onArticle(a.id, { ticker: t, ...sig }); return a; };
  const step = async (m = 5) => { clock.advance(m); await tick(deps); }; const trades = () => store.all<Trade>("trade"); return { clock, broker, news, analyst, mailbox, store, deps, good, step, trades };
}
it("CLK-07b losing ALL saved records does not buy twice", async () => { const s = setup(); s.good("AAAA"); await tick(s.deps); const q = s.broker.held("AAAA"); expect(q).toBeGreaterThan(0); s.deps.store = new MemoryStore(() => s.clock.now().getTime()); s.clock.advance(5); await tick(s.deps); expect(s.broker.held("AAAA")).toBeLessThanOrEqual(q); expect(s.broker.violations).toEqual([]); });
it("OUT-02 sold trades carry their news link", async () => { const s = setup(); const a = s.good("AAAA"); await tick(s.deps); s.broker.movePrice("AAAA", 6); await s.step(); await s.step(); s.clock.set("2026-12-17T13:30:00Z"); await tick(s.deps); const r = (await s.store.all<Report>("report")).find((x) => x.session === "2026-12-17")!; const i = r.text.toLowerCase().indexOf("sold"); expect(i).toBeGreaterThan(-1); expect(r.text.slice(i)).toContain(a.url); });
it("IN-10 says when a requested value is limited", async () => { const s = setup(); s.analyst.onEmail("500%", { kind: "change", changes: { capPct: 500 }, summary: "cap", unsupported: [] }); s.mailbox.receive({ from: "h@o.example", subject: "r", body: "cap 500%" }); await tick(s.deps); expect(s.mailbox.sent.find((m) => m.subject === "Re: r")!.text).toContain("Not applied"); });
it("RISK-10 and RISK-11", async () => { const s = setup(); s.good("AAAA", { issuer: "Same Co", confidence: 0.99 }); s.good("AAAB", { issuer: "Same Co", confidence: 0.99 }); await tick(s.deps); expect((s.broker.held("AAAA") + s.broker.held("AAAB")) * 50 / 1000).toBeLessThanOrEqual(10); const d = setup(); d.broker.lastEquity = 112000; d.good("AAAA"); await tick(d.deps); expect(d.broker.held("AAAA")).toBe(0); });
it("CFG-15 refuses a missing or malformed trusted address", () => { const e = { WINDOW_START: "2026-12-16", SYSTEM_EMAIL: "a@b.co" }; expect(() => loadConfig(e)).toThrow("TRUSTED_EMAIL"); expect(() => loadConfig({ ...e, TRUSTED_EMAIL: "x" })).toThrow("TRUSTED_EMAIL"); });
it("NEWS-08 uses the original dateline", () => { expect(originalDate("NEW YORK, Nov. 2, 2026 /PRNewswire/ -- X wins", "2026-12-16T15:00:00Z").slice(0, 7)).toBe("2026-11"); });

it("CFG-16 ends the pilot on the Sunday of the week after the start, ignoring any WINDOW_END", () => {
  expect(pilotEnd("2026-12-16")).toBe("2026-12-27");
  expect(pilotEnd("2026-12-14")).toBe("2026-12-27");
  expect(pilotEnd("2026-12-18")).toBe("2026-12-27");
  expect(pilotEnd("2026-12-20")).toBe("2026-12-27");
  expect(pilotEnd("2026-12-21")).toBe("2027-01-03");
  expect(loadConfig({ WINDOW_START: "2026-12-16", WINDOW_END: "2026-12-19", TRUSTED_EMAIL: "h@o.example", SYSTEM_EMAIL: "a@b.co" }).end).toBe("2026-12-27");
});
