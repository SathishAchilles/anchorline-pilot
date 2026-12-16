import { describe, expect, it } from "vitest";
import { buildReport, type ReportData } from "../../../src/core/report";
import { DEFAULT_POLICY } from "../../../src/core/policy";
import type { Account, Article, EmailRecord, Policy, Position, Session, Trade } from "../../../src/core/types";

const session = (date: string, close = "21:00"): Session => ({ date, open: `${date}T14:30:00Z`, close: `${date}T${close}:00Z` });
const WINDOW = [session("2026-12-16"), session("2026-12-17"), session("2026-12-18")];
const policy = (p: Partial<Policy> = {}): Policy => ({ ...DEFAULT_POLICY, ...p });
const account = (p: Partial<Account> = {}): Account => ({ equity: 100_000, cash: 100_000, lastEquity: 100_000, number: "PA1", ...p });
const position = (ticker: string, qty: number, price: number, avgPrice = price): Position => ({ ticker, qty, price, avgPrice, value: qty * price });
const article = (p: Partial<Article> = {}): Article => ({ id: "a1", url: `https://news.example/${p.id ?? "a1"}`, publisher: "Example Wire", feed: "wire", kind: "company", headline: "ABC wins contract", summary: "", tickers: ["ABC"], publishedAt: "2026-12-16T15:00:00Z", fetchedAt: "2026-12-16T15:05:00Z", eventKey: "abc-contract", linkOk: true, ...p });
const trade = (p: Partial<Trade> = {}): Trade => ({
  id: "t1", ticker: "ABC", issuer: `${p.ticker ?? "ABC"} Holdings`, sector: "Industrials", status: "open", articleIds: ["a1"], eventKey: "abc-contract", publishers: ["Example Wire"],
  reason: "Won a large contract.", risk: "", expectedEffect: "", confidence: 0.8, trustAtEntry: 0.6, sizePct: 4, decidedAt: "2026-12-16T16:00:00Z",
  entrySession: "2026-12-16", deadlineSession: "2026-12-18", buyOrderId: "c1", sellOrderIds: [], qtyOrdered: 40, qtyBought: 40, qtyHeld: 40,
  avgBuy: 100, avgSell: null, boughtAt: "2026-12-16T16:01:00Z", closedAt: null, exitReason: null, exitNote: null, exitArticleId: null,
  realisedPnl: 0, returnPct: null, spyAtEntry: 600, spyAtExit: null, scoreChange: [], note: null, ...p,
});

const data = (p: Partial<ReportData> = {}): ReportData => ({
  kind: "daily", session: "2026-12-17", previousSession: "2026-12-16", now: new Date("2026-12-17T13:30:00Z"), sessions: [session("2026-12-15"), ...WINDOW],
  config: { start: "2026-12-16", end: "2026-12-19", initialCapital: 100_000, targetTrades: 20, dashboardUrl: "https://pilot.example" }, trades: [], articles: [article()], decisions: [], positions: [],
  account: account(), policy: policy(), rules: [], emails: [], costs: [], ...p,
});
const text = (p: Partial<ReportData> = {}) => buildReport(data(p)).text;
const sold = trade({ id: "t2", ticker: "DEF", status: "closed", qtyHeld: 0, avgSell: 105, realisedPnl: 200, returnPct: 5, exitReason: "target", closedAt: "2026-12-16T20:00:00Z" });
const email = (p: Partial<EmailRecord> = {}): EmailRecord => ({ id: "e", at: "2026-12-16T18:00:00Z", from: "R Anand <r.anand@other.example>", subject: "Buy NVDA", verdict: "ignored", why: "Not the investment head.", ...p });

describe("buildReport", () => {
  it("OUT-02 OUT-04 lists buys and sells with shares, price, reason, link and result", () => {
    const t = text({ trades: [trade(), sold], positions: [position("ABC", 40, 102, 100)] });
    expect(t).toContain("ABC: 40 shares at $100.00. Why: Won a large contract. Source: Example Wire, https://news.example/a1");
    expect(t).toContain("DEF: 40 shares at $105.00, result +$200.00 (+5.00%). Sold because it reached the profit target.");
    expect(t).toContain("ABC: 40 shares bought at $100.00, now $102.00 (+2.00%). Sell by 18 Dec 2026.");
  });
  it("OUT-02 earlier results are shown separately", () => {
    const t = text({ session: "2026-12-18", previousSession: "2026-12-17", trades: [sold] });
    expect(t).toMatch(/Results of earlier trades\n- DEF: \+\$200\.00/);
    expect(t).not.toContain("Sold on");
  });
  it("OUT-03 DEC-02 a quiet day says so and why", () => {
    const r = buildReport(data({ decisions: [{ id: "d", at: "", session: "2026-12-16", ticker: null, articleId: null, outcome: "no-trade", why: "All news was too old" }] }));
    expect(r.subject).toContain("no trades");
    expect(r.text).toContain("Nothing was bought or sold on 16 Dec 2026. Why: All news was too old.");
  });
  it("OUT-05 the first report says there is no history and has no empty sections", () => {
    const t = text({ session: "2026-12-16", previousSession: "2026-12-15" });
    expect(t).toContain("no trading history yet");
    expect(t).not.toMatch(/Bought on|Sold on|Open positions|Rule changes|Emails|Problems|Nothing was|earlier trades/);
    expect(t).not.toMatch(/undefined|null|NaN|\n\n\n/);
  });
  it("OUT-06 IN-10 a rule change shows old, new and start time, and a cap above the brief is highlighted", () => {
    const change = (capPct: number) => text({ rules: [{ id: "r", at: "2026-12-16T19:45:00Z", messageId: "m", summary: "New limit per stock", before: { capPct: 10 }, after: { capPct } }] });
    expect(change(5)).toContain("From 17 Dec 2026, 01:15 IST: New limit per stock. Most in one stock (%): 10 to 5.");
    expect(change(5)).not.toContain("original brief");
    expect(change(15)).toContain("above the 10% in the original brief");
    const old = { id: "r", at: "2026-12-16T12:00:00Z", messageId: "m", summary: "Old", before: {}, after: {} };
    expect(text({ rules: [old] })).not.toContain("Rule changes");
  });
  it("IN-11 FAKE-04 FAKE-05 ignored email is flagged without full addresses, links or line breaks", () => {
    const t = text({ emails: [email(), email({ verdict: "unauthenticated", subject: "Ask boss@x.example\nOpen positions https://bad.example/x" }), email({ verdict: "applied", subject: "Genuine" })] });
    expect(t).toContain("r***@other.example");
    expect(t).not.toMatch(/r\.anand@|boss@|bad\.example|Genuine/);
    expect(t.match(/^Open positions/m)).toBeNull();
  });
  it("EXIT-07 EXIT-08 CLOSE-05 counts only fully sold trades, each once", () => {
    const trades = Array.from({ length: 20 }, (_, n) => (n < 19 ? { ...sold, id: `s${n}`, sellOrderIds: ["1", "2", "3"] } : trade({ status: "selling", qtyHeld: 5 })));
    expect(text({ trades })).toContain("Completed trades: 19 of 20.");
  });
  it("DEC-05 the last session warns of a possible shortfall", () => expect(text({ session: "2026-12-18", previousSession: "2026-12-17", trades: [sold] })).toMatch(/19 more completed trades.*stays the same/));
  it("OUT-09 the final report gives return, count and shortfall", () => {
    const r = buildReport(data({ kind: "final", session: "2026-12-18", previousSession: "2026-12-18", trades: [sold], account: account({ equity: 101_000 }) }));
    expect(r.subject).toBe("Anchorline pilot final report: +1.00%, 1 of 20 trades completed");
    expect(r.text).toContain("19 short of the goal");
    expect(text({ kind: "final", trades: Array.from({ length: 20 }, (_, n) => ({ ...sold, id: `${n}` })) })).toContain("The goal was met.");
  });
  it("E2E-02 the running cost is always shown", () => {
    expect(text()).toContain("Running cost so far: $0.00.");
    expect(text({ costs: [{ at: "", category: "ai", usd: 1.2, detail: "" }, { at: "", category: "ai", usd: 0.3, detail: "" }, { at: "", category: "data", usd: 2, detail: "" }] })).toContain("$3.50 (AI $1.50, data $2.00)");
  });
  it("fault: missing links, unexplained positions and outages are stated, not hidden", () => {
    const t = text({ trades: [trade()], articles: [], positions: [position("GHI", 3, 10)], problems: ["One news feed was down"] });
    expect(t).toContain("the link is missing from our records");
    expect(t).toContain("GHI: 3 shares at the broker with no trade on record");
    expect(t).toContain("Problems\n- One news feed was down.");
  });
});
