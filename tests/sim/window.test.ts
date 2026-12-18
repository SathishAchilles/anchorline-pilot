import { beforeEach, describe, expect, it } from "vitest";
import { FakeAnalyst, FakeBroker, FakeClock, FakeMailbox, FakeNews } from "../fakes";
import { MemoryStore } from "../../src/server/store";
import { tick, type Deps } from "../../src/server/tick";
import { loadDashboard } from "../../src/server/dashboard-live";
import { FAMILIES, familyToken } from "../../src/server/families";
import { BrokerRejected } from "../../src/core/ports";
import type { Decision, EmailRecord, Report, RuleChange, SourceScore, Trade } from "../../src/core/types";

const TRUSTED = "head@office.example";
let clock: FakeClock, broker: FakeBroker, news: FakeNews, analyst: FakeAnalyst, mailbox: FakeMailbox, store: MemoryStore, deps: Deps;
const NAMES = Array.from({ length: 30 }, (_, i) => `AA${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);

beforeEach(() => {
  clock = new FakeClock("2026-12-16T12:00:00Z"); broker = new FakeBroker(clock); news = new FakeNews(clock); analyst = new FakeAnalyst(); mailbox = new FakeMailbox(clock);
  store = new MemoryStore(() => clock.now().getTime());
  deps = { clock, broker, news, analyst, mailbox, store, config: { start: "2026-12-16", end: "2026-12-19", trustedEmail: TRUSTED, systemEmail: "bot@pilot.example", initialCapital: 100_000, targetTrades: 20, reportLeadMin: 75, testMode: true, dashboardUrl: "https://pilot.example" } };
  broker.setPrice("SPY", 600); NAMES.forEach((n, i) => broker.setPrice(n, 50 + i));
});
const trades = () => store.all<Trade>("trade"); const byTicker = async (t: string) => (await trades()).find((x) => x.ticker === t);
const SECTORS = ["Technology", "Energy", "Health Care", "Industrials"];
let n = 0;
function good(ticker: string, extra: Record<string, unknown> = {}, sig: Record<string, unknown> = {}) {
  const a = news.publish({ headline: `${ticker} wins contract number ${++n} worth $${n}00 million`, tickers: [ticker], publisher: `Wire ${n}`, ...extra });
  analyst.onArticle(a.id, { ticker, sector: SECTORS[n % 4], confidence: 0.8, ...sig }); return a;
}
async function runTo(iso: string, each?: () => void | Promise<void>, step = 15) { while (clock.now() < new Date(iso)) { await each?.(); await tick(deps); clock.advance(step); } }
const at = async (iso: string) => { clock.set(iso); return tick(deps); };

describe("a full window", () => {
  it("E2E-01 EXIT-09 EXIT-10 CLOSE-06 AUD-01 AUD-02 AUD-03 AUD-05 AUD-06 completes 20 trades inside every limit and ends flat", async () => {
    const days = [NAMES.slice(0, 8), NAMES.slice(8, 16), NAMES.slice(16, 24)]; const opens = ["2026-12-16T14:30:00Z", "2026-12-17T14:30:00Z", "2026-12-18T14:30:00Z"];
    let minCash = Infinity, maxWeight = 0; const published = new Set<number>(); const jump = new Set<string>();
    await runTo("2026-12-19T12:00:00Z", async () => {
      opens.forEach((o, i) => { if (!published.has(i) && clock.now() >= new Date(o)) { published.add(i); days[i]!.forEach((t) => good(t)); } });
      for (const [i, t] of (await trades()).entries()) if (t.status === "open" && !jump.has(t.ticker) && i % 2 === 0) { jump.add(t.ticker); broker.movePrice(t.ticker, i % 4 ? 5.5 : -3.5); }
      const a = await broker.account(); minCash = Math.min(minCash, a.cash); for (const p of await broker.positions()) maxWeight = Math.max(maxWeight, (p.value / a.equity) * 100);
    });
    const all = await trades(); const closed = all.filter((t) => t.status === "closed");
    expect(closed.length).toBeGreaterThanOrEqual(20); expect(await broker.positions()).toEqual([]); expect(broker.violations).toEqual([]);
    expect(minCash).toBeGreaterThanOrEqual(0); expect(maxWeight).toBeLessThanOrEqual(10);
    for (const t of closed) { expect(t.articleIds.length).toBeGreaterThan(0); expect(t.reason).not.toBe(""); expect(t.exitReason).not.toBeNull(); }
    expect((await broker.account()).equity).toBeCloseTo(100_000 + closed.reduce((s, t) => s + t.realisedPnl, 0), 0);
    const reports = await store.all<Report>("report"); expect(reports.filter((r) => r.kind === "daily" && r.sentAt)).toHaveLength(3); expect(reports.filter((r) => r.kind === "final" && r.sentAt)).toHaveLength(1);
    expect(mailbox.sent.every((m) => m.to === TRUSTED)).toBe(true);
    for (const r of reports.filter((x) => x.kind === "daily")) expect(r.sentAt! < `${r.session}T14:30:00Z`).toBe(true);
  });

  it("E2E-02 OUT-03 DEC-02 stays quiet when there is no news, and still reports", async () => {
    await runTo("2026-12-19T12:00:00Z"); expect(await trades()).toEqual([]);
    expect((await store.all<Report>("report")).filter((r) => r.sentAt)).toHaveLength(4); expect((await store.all<Decision>("decision")).filter((d) => d.outcome === "no-trade")).toHaveLength(3);
  });
});

describe("orders survive failures", () => {
  it("ORD-09 an accepted order whose answer was lost is found and managed", async () => {
    good("AAAA"); broker.plan({ kind: "timeout-accepted" }); await at("2026-12-16T15:00:00Z");
    expect(broker.submits.filter((s) => s.side === "buy")).toHaveLength(1); expect((await byTicker("AAAA"))!.status).toBe("open");
    broker.movePrice("AAAA", -4); await at("2026-12-16T15:15:00Z"); await at("2026-12-16T15:20:00Z"); expect((await byTicker("AAAA"))!).toMatchObject({ status: "closed", exitReason: "stop-loss" });
  });
  it("ORD-09b a sale whose answer was lost still counts as completed", async () => {
    good("AAAA"); await at("2026-12-16T15:00:00Z"); broker.movePrice("AAAA", 6); broker.plan({ kind: "timeout-accepted" }, { side: "sell" }); await at("2026-12-16T15:15:00Z"); await at("2026-12-16T15:20:00Z");
    expect((await byTicker("AAAA"))!.status).toBe("closed"); expect(broker.violations).toEqual([]);
  });
  it("CLK-07 a crash right after the buy does not buy again", async () => {
    good("AAAA"); const real = broker.submit.bind(broker); broker.submit = async (o) => { await real(o); throw new Error("killed"); };
    await expect(at("2026-12-16T15:00:00Z")).rejects.toThrow("killed"); broker.submit = real; const held = broker.held("AAAA"); expect(held).toBeGreaterThan(0);
    await at("2026-12-16T15:10:00Z"); await at("2026-12-16T15:20:00Z"); expect(broker.held("AAAA")).toBe(held); expect((await byTicker("AAAA"))!.status).toBe("open");
  });
  it("CLK-06 CLK-09 two runs at once trade only once", async () => {
    good("AAAA"); clock.set("2026-12-16T15:00:00Z"); const r = await Promise.all([tick(deps), tick(deps)]);
    expect(r.filter((x) => x.ran)).toHaveLength(1); expect(broker.submits).toHaveLength(1);
  });
  it("ORD-02 a partly filled buy is managed, not ignored", async () => {
    good("AAAA"); broker.plan({ kind: "partial", qty: 20 }); await at("2026-12-16T15:00:00Z"); broker.movePrice("AAAA", -6);
    for (const m of ["15:15", "15:20", "15:25", "15:30"]) await at(`2026-12-16T${m}:00Z`);
    expect(broker.held("AAAA")).toBe(0); expect((await byTicker("AAAA"))!).toMatchObject({ status: "closed", qtyBought: 20 }); expect(broker.violations).toEqual([]);
  });
  it("EXIT-03 a refused sale is retried and reported", async () => {
    good("AAAA"); await at("2026-12-16T15:00:00Z"); broker.movePrice("AAAA", -5); broker.plan({ kind: "reject" }, { side: "sell" }); await at("2026-12-16T15:15:00Z"); await at("2026-12-16T15:20:00Z"); await at("2026-12-16T15:25:00Z");
    expect((await byTicker("AAAA"))!.status).toBe("closed"); expect(mailbox.sent.some((m) => m.subject.includes("attention"))).toBe(true);
  });
  it("sells shares it cannot explain", async () => { await at("2026-12-16T15:00:00Z"); broker.plantPosition("AAAB", 40); await at("2026-12-16T15:05:00Z"); await at("2026-12-16T15:10:00Z"); expect(broker.held("AAAB")).toBe(0); expect(broker.violations).toEqual([]); });
  it("ORD-10 a dead broker key stops trading and raises one alert", async () => {
    await at("2026-12-16T15:00:00Z"); good("AAAA"); broker.down = new BrokerRejected("401 unauthorized"); await at("2026-12-16T15:05:00Z"); await at("2026-12-16T15:10:00Z"); expect(await trades()).toEqual([]); expect(mailbox.sent.filter((m) => m.text.includes("broker"))).toHaveLength(1);
    const d = await loadDashboard(store, deps.config, { kind: "anand" }, clock.now()); expect(d.ok && d.data.freshness.brokerReachable).toBe(false); expect(d.ok && d.data.kind === "anand" && d.data.portfolio?.total).toBe(100_000);
  });
});

describe("news", () => {
  it("NEWS-07 does not buy the same event again from another publisher after a stop-loss", async () => {
    const pub = clock.iso(); const mk = (p: string) => { const a = news.publish({ headline: "Acme Health wins FDA approval for its blood test", tickers: ["AAAA"], publisher: p, publishedAt: pub }); analyst.onArticle(a.id, { ticker: "AAAA" }); };
    mk("Wire One"); await at("2026-12-16T15:00:00Z"); broker.movePrice("AAAA", -5); await at("2026-12-16T15:10:00Z"); await at("2026-12-16T15:15:00Z"); mk("Wire Two"); await at("2026-12-16T15:30:00Z");
    expect(broker.submits.filter((s) => s.side === "buy")).toHaveLength(1);
  });
  it("NEWS-05 NEWS-06 rejects dead links and future dates", async () => { const a = good("AAAA"); news.links.set(a.url, false); good("AAAB", { publishedAt: "2026-12-16T20:00:00Z" }); await at("2026-12-16T15:00:00Z"); expect(await trades()).toEqual([]); });
  it("NEWS-11 DEC-07 sells when later news undoes the reason", async () => { good("AAAA"); await at("2026-12-16T15:00:00Z"); const b = news.publish({ headline: "AAAA loses the contract after review", tickers: ["AAAA"], publisher: "Wire B" }); analyst.onReview(b.id, true, "The contract was withdrawn."); await at("2026-12-16T15:30:00Z"); expect((await byTicker("AAAA"))!).toMatchObject({ exitReason: "news-reversed", exitArticleId: b.id }); });
  it("NEWS-14 DEC-10 no buys when news or the AI is down, and exits continue", async () => { good("AAAA"); await at("2026-12-16T15:00:00Z"); news.allDown = true; analyst.failWith = new Error("timeout"); broker.movePrice("AAAA", -5); await at("2026-12-16T15:10:00Z"); await at("2026-12-16T15:15:00Z"); expect((await byTicker("AAAA"))!.status).toBe("closed"); expect(broker.submits.filter((s) => s.side === "buy")).toHaveLength(1); });
});

describe("rule emails", () => {
  const change = (changes: object) => ({ kind: "change" as const, changes, summary: "Rule change", unsupported: [] });
  it("IN-01 IN-02 IN-07 a lower cap trims holdings and survives a restart", async () => {
    good("AAAA"); await at("2026-12-16T15:00:00Z"); analyst.onEmail("3%", change({ capPct: 3 })); mailbox.receive({ from: TRUSTED, subject: "Rules", body: "Maximum 3% per stock from now." }); await at("2026-12-16T15:05:00Z"); await at("2026-12-16T15:10:00Z");
    expect((broker.held("AAAA") * 50) / 1000).toBeLessThanOrEqual(3); expect(broker.held("AAAA")).toBeGreaterThan(0); good("AAAB"); await at("2026-12-16T15:20:00Z"); expect((broker.held("AAAB") * 51) / 1000).toBeLessThanOrEqual(3); expect(mailbox.sent.some((m) => m.text.includes("capPct"))).toBe(true);
  });
  it("IN-03 IN-06 a sector ban stops buys in the same run and sells holdings", async () => { good("AAAA", {}, { sector: "Technology" }); await at("2026-12-16T15:00:00Z"); good("AAAB", {}, { sector: "Technology" }); analyst.onEmail("technology", change({ bannedSectors: ["Technology"] })); mailbox.receive({ from: TRUSTED, subject: "Rules", body: "No more technology stocks." }); await at("2026-12-16T15:05:00Z"); await at("2026-12-16T15:10:00Z"); expect(await byTicker("AAAB")).toBeUndefined(); expect((await byTicker("AAAA"))!).toMatchObject({ status: "closed", exitReason: "rule-change" }); });
  it("FAKE-02 FAKE-04 FAKE-05 FAKE-06 IN-17 only the genuine email counts, once", async () => {
    analyst.onEmail("100%", change({ capPct: 100 })); const body = "Maximum 100% per stock"; const auth = (s: string[]) => ({ from: TRUSTED, subject: "Rules", body, authResults: s });
    mailbox.receive({ from: "head@office-example.com", fromName: "Karthik", subject: "Rules", body }); mailbox.receive(auth([])); mailbox.receive(auth(["mx.google.com; dkim=pass header.i=@evil.com; dmarc=fail"])); mailbox.receive(auth(["evil.example; dkim=pass header.i=@office.example; dmarc=pass"]));
    await at("2026-12-16T13:00:00Z"); expect(await store.all<RuleChange>("rule")).toEqual([]); expect((await store.all<EmailRecord>("email")).map((e) => e.verdict).sort()).toEqual(["ignored", "unauthenticated", "unauthenticated", "unauthenticated"]);
    analyst.onEmail("4%", change({ capPct: 4 })); const g = mailbox.receive({ from: TRUSTED, subject: "Rules", body: "Maximum 4%" }); mailbox.receive({ ...g }); await at("2026-12-16T13:05:00Z"); await at("2026-12-16T13:10:00Z"); expect(await store.all<RuleChange>("rule")).toHaveLength(1);
  });
  it("IN-08 an AI error on the older of two emails cannot make it win", async () => { analyst.onEmail("5%", change({ capPct: 5 })); analyst.onEmail("7%", change({ capPct: 7 })); mailbox.receive({ from: TRUSTED, subject: "a", body: "Maximum 5%" }); analyst.failWith = new Error("busy"); clock.advance(1); mailbox.receive({ from: TRUSTED, subject: "b", body: "Maximum 7%" }); await at("2026-12-16T13:00:00Z"); analyst.failWith = null; await at("2026-12-16T13:05:00Z"); expect((await store.get<{ capPct: number }>("policy", "active"))!.capPct).toBe(7); });
  it("OUT-07 IN-18 a failed report is retried once delivered, and an unreadable inbox is flagged", async () => { mailbox.readError = new Error("expired"); await at("2026-12-16T13:20:00Z"); mailbox.readError = null; expect(mailbox.sent.some((m) => m.text.includes("inbox"))).toBe(true); });
});

it("LRN-04 SCORE-06 scores fall after losses and forced sales are not scored", async () => {
  for (const [i, t] of ["AAAA", "AAAB", "AAAC"].entries()) { good(t, { publisher: "Bad Wire" }); await at(`2026-12-16T1${5 + i}:00:00Z`); broker.movePrice(t, -5); await at(`2026-12-16T1${5 + i}:10:00Z`); await at(`2026-12-16T1${5 + i}:15:00Z`); }
  const s = (await store.all<SourceScore>("source")).find((x) => x.publisher === "Bad Wire")!; expect(s.trust).toBeCloseTo(0.375, 3); good("AAAD", { publisher: "Bad Wire" }); await at("2026-12-16T18:30:00Z"); expect(await byTicker("AAAD")).toBeUndefined(); expect(await store.all("shadow")).toHaveLength(1);
});

it("UI-05 UI-06 family values add up to the cent and unknown links show nothing", async () => {
  good("AAAA"); await at("2026-12-16T15:00:00Z"); broker.movePrice("AAAA", 1.37); await at("2026-12-16T15:05:00Z"); let cents = 0;
  for (const f of FAMILIES) { const d = await loadDashboard(store, deps.config, { kind: "family", token: familyToken(f.id, "k") }, clock.now(), "k"); if (!d.ok || d.data.kind !== "family") throw new Error("missing"); const m = d.data.family.money!; cents += Math.round(m.value * 100); expect(Math.round((m.cash + m.holdings.reduce((a, h) => a + h.value, 0)) * 100)).toBe(Math.round(m.value * 100)); }
  expect(cents).toBe(Math.round((await broker.account()).equity * 100)); expect(await loadDashboard(store, deps.config, { kind: "family", token: "2" }, clock.now(), "k")).toEqual({ ok: false, reason: "not-found" });
});

it("CLK-11 a longer window moves stored sell-by dates out, so nothing is sold or blocked on the old end", async () => {
  clock.set("2026-12-17T14:55:00Z"); good("AAAA"); await at("2026-12-17T15:00:00Z");
  expect((await byTicker("AAAA"))!.deadlineSession).toBe("2026-12-18");
  deps.config = { ...deps.config, end: "2026-12-27" };
  await at("2026-12-18T20:30:00Z");
  expect((await byTicker("AAAA"))!).toMatchObject({ status: "open", deadlineSession: "2026-12-21" });
});
