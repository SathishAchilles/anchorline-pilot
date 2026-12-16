import { describe, expect, it } from "vitest";
import { selectSignals, type SelectSignalsInput } from "../../../src/core/decide";
import { newSource } from "../../../src/core/scoring";
import { DEFAULT_POLICY } from "../../../src/core/policy";
import type { Article, Policy, Signal, Trade } from "../../../src/core/types";

const MIDDAY = new Date("2026-12-16T17:00:00Z");
const policy = (p: Partial<Policy> = {}): Policy => ({ ...DEFAULT_POLICY, ...p });
const signal = (p: Partial<Signal> = {}): Signal => ({ articleId: "a1", ticker: "ABC", issuer: `${p.ticker ?? "ABC"} Holdings`, sector: "Industrials", direction: "up", confidence: 0.8, reason: "Won a large contract.", risk: "May already be priced in.", eventType: "contract", ...p });
const article = (p: Partial<Article> = {}): Article => ({ id: "a1", url: `https://news.example/${p.id ?? "a1"}`, publisher: "Example Wire", feed: "wire", kind: "company", headline: "ABC wins contract", summary: "", tickers: ["ABC"], publishedAt: "2026-12-16T15:00:00Z", fetchedAt: "2026-12-16T15:05:00Z", eventKey: "abc-contract", linkOk: true, ...p });
const trade = (p: Partial<Trade> = {}): Trade => ({
  id: "t1", ticker: "ABC", issuer: `${p.ticker ?? "ABC"} Holdings`, sector: "Industrials", status: "open", articleIds: ["a1"], eventKey: "abc-contract", publishers: ["Example Wire"],
  reason: "Won a large contract.", risk: "", expectedEffect: "", confidence: 0.8, trustAtEntry: 0.6, sizePct: 4, decidedAt: "2026-12-16T16:00:00Z",
  entrySession: "2026-12-16", deadlineSession: "2026-12-18", buyOrderId: "c1", sellOrderIds: [], qtyOrdered: 40, qtyBought: 40, qtyHeld: 40,
  avgBuy: 100, avgSell: null, boughtAt: "2026-12-16T16:01:00Z", closedAt: null, exitReason: null, exitNote: null, exitArticleId: null,
  realisedPnl: 0, returnPct: null, spyAtEntry: 600, spyAtExit: null, scoreChange: [], note: null, ...p,
});

const run = (p: Partial<SelectSignalsInput> = {}) => selectSignals({ signals: [signal()], articles: [article()], trades: [], decisions: [], sources: [], policy: policy(), now: MIDDAY, ...p });
const why = (p: Partial<SelectSignalsInput>) => { const r = run(p); expect(r.candidates).toEqual([]); return r.skipped.map((s) => s.why).join(" | "); };
const weak = { ...newSource("Example Wire"), trust: 0.38 };

describe("selectSignals", () => {
  it("DEC-01 a strong fresh event is chosen", () => expect(run().candidates).toMatchObject([{ eventKey: "abc-contract", trust: 0.6, publishers: ["Example Wire"] }]));
  it("DEC-02 DEC-03 no signals means nothing to buy", () => expect(run({ signals: [] })).toEqual({ candidates: [], skipped: [] }));
  it("DEC-11 DEC-10 unknown articles and invented tickers are refused", () => {
    expect(why({ signals: [signal({ articleId: "made-up" })] })).toMatch(/never collected/);
    expect(why({ signals: [signal({ ticker: "ZZZ" })] })).toMatch(/does not name ZZZ/);
    expect(why({ signals: [signal({ confidence: NaN })] })).toMatch(/Confidence/);
  });
  it("NEWS-03 NEWS-09 news that names no company is never a trade", () => {
    expect(why({ articles: [article({ kind: "economic", tickers: [] })] })).toMatch(/Economic news/);
    expect(why({ articles: [article({ tickers: [] })] })).toMatch(/not linked/);
  });
  it("NEWS-05 a dead link needs another working one for the same event", () => {
    const dead = article({ linkOk: false });
    expect(why({ articles: [dead] })).toMatch(/does not work/);
    expect(run({ articles: [article({ linkOk: null })] }).candidates).toHaveLength(1); // unknown is left for the caller to check
    const other = article({ id: "a2", publisher: "Second Wire" });
    expect(run({ articles: [dead, other] }).candidates[0]).toMatchObject({ article: { id: "a2" }, publishers: ["Second Wire"] });
    expect(why({ articles: [dead, { ...other, tickers: ["ZZZ"] }] })).toMatch(/does not work/);
  });
  it("NEWS-06 NEWS-08 fresh up to the limit, stale by first publication, never from the future", () => {
    expect(run({ articles: [article({ publishedAt: "2026-12-15T17:00:00Z" })] }).candidates).toHaveLength(1);
    expect(why({ articles: [article({ publishedAt: "2026-12-15T16:59:00Z" })] })).toMatch(/hours old/);
    expect(why({ articles: [article(), article({ id: "old", publishedAt: "2026-12-01T10:00:00Z" })] })).toMatch(/hours old/);
    expect(why({ articles: [article({ publishedAt: "2026-12-16T17:01:00Z" })] })).toMatch(/future/);
    expect(why({ articles: [article({ publishedAt: "" })] })).toMatch(/missing/);
  });
  it("NEWS-07 five publishers, one event, one trade citing all of them", () => {
    const ids = [1, 2, 3, 4, 5];
    const r = run({ articles: ids.map((n) => article({ id: `a${n}`, publisher: `P${n}` })), signals: ids.map((n) => signal({ articleId: `a${n}` })) });
    expect([r.candidates.length, r.skipped.length, r.candidates[0]!.publishers.length]).toEqual([1, 4, 5]);
  });
  it("NEWS-10 one event naming several companies gives only the strongest signal", () => {
    const r = run({ articles: [article({ tickers: ["ABC", "DEF"] })], signals: [signal({ confidence: 0.7 }), signal({ ticker: "DEF", confidence: 0.9 })] });
    expect(r.candidates.map((c) => c.signal.ticker)).toEqual(["DEF"]);
  });
  it("NEWS-07 an event is used up for good, after closing and across publishers", () => {
    for (const status of ["open", "closed", "rejected"] as const) expect(why({ trades: [trade({ status, publishers: ["Other"], articleIds: ["zz"] })] })).toMatch(/already used/);
    expect(why({ trades: [trade({ eventKey: "renamed" })] })).toMatch(/already used/);
    expect(why({ decisions: [{ id: "d", at: "", session: "2026-12-16", ticker: "ABC", articleId: "a1", outcome: "bought", why: "" }] })).toMatch(/already used/);
    expect(run({ decisions: [{ id: "d", at: "", session: "2026-12-16", ticker: "ABC", articleId: "a1", outcome: "skipped", why: "" }] }).candidates).toHaveLength(1);
  });
  it("DEC-06 negative and unclear news is never bought", () => {
    expect(why({ signals: [signal({ direction: "down" })] })).toMatch(/never sells short/);
    expect(why({ signals: [signal({ direction: "none" })] })).toMatch(/no clear direction/);
  });
  it("DEC-05 the confidence bar is exact", () => {
    expect(run({ signals: [signal({ confidence: 0.6 })] }).candidates).toHaveLength(1);
    expect(why({ signals: [signal({ confidence: 0.59 })] })).toMatch(/at least 0.6/);
  });
  it("DEC-08 trusted sources that disagree block the trade and both are cited; an untrusted one does not", () => {
    const set = { articles: [article(), article({ id: "a2", publisher: "Second Wire", eventKey: "denial" })], signals: [signal(), signal({ articleId: "a2", direction: "down" })] };
    expect(why(set)).toMatch(/Example Wire .*a1.*Second Wire .*a2/);
    expect(run({ ...set, sources: [{ ...newSource("Second Wire"), trust: 0.3 }] }).candidates).toHaveLength(1);
  });
  it("SCORE-02 SCORE-07 LRN-04 a low-trust source is followed on paper only", () => {
    const r = run({ sources: [weak] });
    expect(r.candidates).toEqual([]);
    expect(r.skipped[0]).toMatchObject({ why: expect.stringContaining("0.38"), shadow: { eventKey: "abc-contract" } });
  });
  it("SCORE-07 a paper-only record is not repeated, but a trusted publisher may still use the event", () => {
    const shadow = trade({ qtyOrdered: 0, qtyBought: 0, qtyHeld: 0 });
    expect(run({ sources: [weak], trades: [shadow] }).skipped[0]).toMatchObject({ shadow: null });
    expect(why({ trades: [shadow] })).toMatch(/already used/);
    expect(run({ sources: [weak], trades: [shadow], articles: [article(), article({ id: "a2", publisher: "Second Wire" })] }).candidates[0]).toMatchObject({ publishers: ["Second Wire"] });
  });
  it("RISK-08 ranks by trust and confidence, the same whatever the input order", () => {
    const articles = ["A", "B", "C"].map((t) => article({ id: t, tickers: [t], eventKey: t, publisher: t === "C" ? "SEC EDGAR" : "Wire" }));
    const signals = [signal({ articleId: "A", ticker: "A", confidence: 0.7 }), signal({ articleId: "B", ticker: "B", confidence: 0.9 }), signal({ articleId: "C", ticker: "C", confidence: 0.75 })];
    for (const list of [signals, [...signals].reverse()]) expect(run({ articles, signals: list }).candidates.map((c) => c.signal.ticker)).toEqual(["C", "B", "A"]);
  });
  it("LRN-01 fault: a signal with no written reason is refused", () => expect(why({ signals: [signal({ reason: "  " })] })).toMatch(/No written reason/));
  it("IN-03 banned stocks are skipped", () => expect(why({ policy: policy({ bannedTickers: ["ABC"] }) })).toMatch(/banned/));
});
