import { expect, it } from "vitest";
import { FakeAnalyst, FakeBroker, FakeClock, FakeMailbox, FakeNews, makeArticle } from "../fakes";
import { MemoryStore } from "../../src/server/store";
import { splitCents, FAMILIES } from "../../src/server/families";
import { tick, type Deps } from "../../src/server/tick";

function setup(at: string) {
  const clock = new FakeClock(at), broker = new FakeBroker(clock), news = new FakeNews(clock), analyst = new FakeAnalyst(), mailbox = new FakeMailbox(clock), store = new MemoryStore(() => clock.now().getTime());
  broker.setPrice("SPY", 600); broker.setPrice("AAAA", 50);
  const deps: Deps = { clock, broker, news, analyst, mailbox, store, config: { start: "2026-12-16", end: "2026-12-19", trustedEmail: "head@office.example", systemEmail: "bot@pilot.example", initialCapital: 100_000, targetTrades: 20, reportLeadMin: 75, testMode: true, dashboardUrl: "" } };
  return { clock, broker, news, analyst, mailbox, store, deps };
}
it("NEWS-06 a source that returns a future-dated story cannot cause a trade", async () => {
  const s = setup("2026-12-16T15:00:00Z"); const a = makeArticle({ headline: "AAAA wins a large contract", tickers: ["AAAA"], publishedAt: "2026-12-16T17:00:00Z" });
  s.news.fetch = async () => ({ articles: [a], failures: [] }); s.analyst.onArticle(a.id, { ticker: "AAAA" }); await tick(s.deps); expect(s.broker.submits).toEqual([]); expect(s.analyst.assessed.flat()).toEqual([]);
});
it("IN-08 when only the older email fails to be read, the newer one waits its turn", async () => {
  const s = setup("2026-12-16T12:00:00Z"); const ch = (capPct: number) => ({ kind: "change" as const, changes: { capPct }, summary: "Cap", unsupported: [] });
  s.analyst.onEmail("5%", ch(5)); s.analyst.onEmail("7%", ch(7)); s.mailbox.receive({ from: "head@office.example", subject: "a", body: "Maximum 5%" }); s.clock.advance(1); s.mailbox.receive({ from: "head@office.example", subject: "b", body: "Maximum 7%" });
  const real = s.analyst.readEmail.bind(s.analyst); let failed = false; s.analyst.readEmail = async (...x) => { if (!failed) { failed = true; throw new Error("busy"); } return real(...x); };
  await tick(s.deps); expect(await s.store.get("policy", "active")).toBeNull(); s.clock.advance(5); await tick(s.deps); expect((await s.store.get<{ capPct: number }>("policy", "active"))!.capPct).toBe(7);
});
it("UI-05 every total splits back to the exact cent", () => { const w = FAMILIES.map((f) => f.sharePct); expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 9); for (let c = 9_900_001; c < 9_903_001; c++) { const p = splitCents(c, w); if (p.reduce((a, b) => a + b, 0) !== c) throw new Error(`off at ${c}`); } });
it("NEWS-07 a reworded story in a later run is still the same event", async () => {
  const s = setup("2026-12-16T15:00:00Z"); const pub = (headline: string, publisher: string) => { const a = s.news.publish({ headline, tickers: ["AAAA"], publisher, eventKey: `raw-${publisher}` }); s.analyst.onArticle(a.id, { ticker: "AAAA" }); };
  pub("Acme Health Receives FDA Approval for its Galen Blood Test", "Wire One"); await tick(s.deps); s.broker.movePrice("AAAA", -5); s.clock.advance(5); await tick(s.deps); s.clock.advance(5); await tick(s.deps);
  pub("FDA approves Acme Health's Galen blood test", "Wire Two"); s.clock.advance(30); await tick(s.deps); expect(s.broker.submits.filter((x) => x.side === "buy")).toHaveLength(1);
});
it("UI-10 before the first reading, the dashboard does not claim that a reading failed", async () => {
  const s = setup("2026-12-16T11:00:00Z"); const { loadDashboard } = await import("../../src/server/dashboard-live"); const d = await loadDashboard(s.store, s.deps.config, { kind: "home" }, s.clock.now());
  expect(d.ok && d.data.freshness).toMatchObject({ asOf: null, brokerReachable: true });
});
