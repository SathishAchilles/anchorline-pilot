import { expect, it } from "vitest";
import { FakeAnalyst, FakeBroker, FakeClock, FakeMailbox, FakeNews } from "../fakes";
import { MemoryStore } from "../../src/server/store";
import { splitRatio } from "../../src/server/orders";
import { tick, type Deps } from "../../src/server/tick";
import type { SourceScore, Trade } from "../../src/core/types";

async function holding() {
  const clock = new FakeClock("2026-12-16T15:00:00Z"), broker = new FakeBroker(clock), news = new FakeNews(clock), analyst = new FakeAnalyst(), mailbox = new FakeMailbox(clock), store = new MemoryStore(() => clock.now().getTime());
  broker.setPrice("SPY", 600); broker.setPrice("AAAA", 50);
  const deps: Deps = { clock, broker, news, analyst, mailbox, store, config: { start: "2026-12-16", end: "2026-12-19", trustedEmail: "h@o.example", systemEmail: "b@p.example", initialCapital: 1e5, targetTrades: 20, reportLeadMin: 75, testMode: true, dashboardUrl: "" } };
  const a = news.publish({ headline: "AAAA wins big contract", tickers: ["AAAA"], publisher: "Wire" }); analyst.onArticle(a.id, { ticker: "AAAA" });
  const step = async (m = 5) => { clock.advance(m); await tick(deps); }; const trade = async () => (await store.all<Trade>("trade")).find((t) => t.ticker === "AAAA")!;
  return { clock, broker, mailbox, store, deps, step, trade };
}
it.each([["4-for-1", 4, 320], ["1-for-4", 0.25, 20], ["3-for-2", 1.5, 120]])("ORD-11 a %s split keeps the shares and profit right, through to the sale", async (_n, ratio, after) => {
  const s = await holding(); await tick(s.deps); expect(s.broker.held("AAAA")).toBe(80); s.broker.split("AAAA", ratio); await s.step();
  expect(await s.trade()).toMatchObject({ status: "open", qtyHeld: after, realisedPnl: 0 }); await s.step(); expect((await s.trade()).splits).toHaveLength(1);
  s.broker.movePrice("AAAA", 6); await s.step(); await s.step(); const t = await s.trade();
  expect(t).toMatchObject({ status: "closed", exitReason: "target" }); expect(t.returnPct).toBeCloseTo(6, 1); expect(t.realisedPnl).toBeCloseTo(240, 0); expect(s.broker.held("AAAA")).toBe(0); expect(s.broker.violations).toEqual([]);
  expect((await s.store.all<SourceScore>("source")).find((x) => x.publisher === "Wire")!.wins).toBe(1); expect(s.mailbox.sent.filter((m) => m.text.includes("split"))).toHaveLength(1);
});
it("ORD-11 a split after a trim counts the earlier sale correctly", async () => {
  const s = await holding(); await tick(s.deps); await s.store.put("policy", "active", { capPct: 3 }); await s.step(); await s.step(); const kept = s.broker.held("AAAA"); expect(kept).toBeLessThan(80); expect(kept).toBeGreaterThan(0);
  s.broker.split("AAAA", 2); await s.step(); expect((await s.trade()).qtyHeld).toBe(kept * 2); s.broker.movePrice("AAAA", -4); await s.step(); await s.step(); expect(await s.trade()).toMatchObject({ status: "closed", exitReason: "stop-loss" }); expect(s.broker.violations).toEqual([]);
});
it("a price fall or unexplained shares are not mistaken for a split", async () => {
  expect(splitRatio({ qty: 80, avg: 50 }, { qty: 80, avg: 50 })).toBeNull(); expect(splitRatio({ qty: 80, avg: 50 }, { qty: 160, avg: 50 })).toBeNull(); expect(splitRatio({ qty: 2, avg: 50 }, { qty: 3, avg: 50 })).toBeNull();
  expect(splitRatio({ qty: 63, avg: 10 }, { qty: 15, avg: 40 })).toBeCloseTo(15 / 63); expect(splitRatio({ qty: 80, avg: 50 }, { qty: 320, avg: 12.5 })).toBe(4);
  const s = await holding(); await tick(s.deps); s.broker.plantPosition("AAAA", 160, 50); await s.step(); await s.step(); await s.step(); expect((await s.trade()).splits ?? []).toEqual([]); expect(s.mailbox.sent.some((m) => m.text.includes("no matching trade"))).toBe(true); expect(s.broker.violations).toEqual([]);
});
it("DEC-12 a buy in a halted stock is cancelled after ten minutes and cannot fill later", async () => {
  const s = await holding(); s.broker.halt("AAAA"); await tick(s.deps); expect((await s.trade()).status).toBe("buying"); await s.step(); expect(await s.broker.openOrders()).toHaveLength(1);
  await s.step(6); await s.step(); expect(await s.broker.openOrders()).toEqual([]); expect((await s.trade()).status).toBe("cancelled"); s.broker.movePrice("AAAA", 20); s.broker.resume("AAAA"); await s.step(); expect(s.broker.held("AAAA")).toBe(0); expect(s.broker.violations).toEqual([]);
});

it("RISK-13 skips a thinly traded stock, and waits when its trading value is unknown", async () => {
  const s = await holding(); s.broker.traded.set("AAAA", 400_000); await tick(s.deps); expect(s.broker.submits).toEqual([]); expect((await s.store.all<{ why: string }>("decision")).some((d) => d.why.includes("$0.4 million"))).toBe(true);
  const u = await holding(); u.broker.traded.set("AAAA", null); await tick(u.deps); expect(u.broker.submits).toEqual([]); u.broker.traded.delete("AAAA"); await u.step(); expect(u.broker.held("AAAA")).toBe(80);
});
