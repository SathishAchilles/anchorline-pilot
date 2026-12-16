import { describe, expect, it } from "vitest";
import { dueExits, type DueExitsInput } from "../../../src/core/exits";
import { DEFAULT_POLICY } from "../../../src/core/policy";
import type { Policy, Position, Session, Trade } from "../../../src/core/types";

const session = (date: string, close = "21:00"): Session => ({ date, open: `${date}T14:30:00Z`, close: `${date}T${close}:00Z` });
const WINDOW = [session("2026-12-16"), session("2026-12-17"), session("2026-12-18")];
const MIDDAY = new Date("2026-12-16T17:00:00Z");
const policy = (p: Partial<Policy> = {}): Policy => ({ ...DEFAULT_POLICY, ...p });
const position = (ticker: string, qty: number, price: number, avgPrice = price): Position => ({ ticker, qty, price, avgPrice, value: qty * price });
const trade = (p: Partial<Trade> = {}): Trade => ({
  id: "t1", ticker: "ABC", issuer: `${p.ticker ?? "ABC"} Holdings`, sector: "Industrials", status: "open", articleIds: ["a1"], eventKey: "abc-contract", publishers: ["Example Wire"],
  reason: "Won a large contract.", risk: "", expectedEffect: "", confidence: 0.8, trustAtEntry: 0.6, sizePct: 4, decidedAt: "2026-12-16T16:00:00Z",
  entrySession: "2026-12-16", deadlineSession: "2026-12-18", buyOrderId: "c1", sellOrderIds: [], qtyOrdered: 40, qtyBought: 40, qtyHeld: 40,
  avgBuy: 100, avgSell: null, boughtAt: "2026-12-16T16:01:00Z", closedAt: null, exitReason: null, exitNote: null, exitArticleId: null,
  realisedPnl: 0, returnPct: null, spyAtEntry: 600, spyAtExit: null, scoreChange: [], note: null, ...p,
});

const run = (p: Partial<Omit<DueExitsInput, "session">> & { price?: number } = {}) => {
  const now = p.now ?? MIDDAY, windowSessions = p.windowSessions ?? WINDOW;
  return dueExits({ trades: [trade()], positions: [position("ABC", 40, p.price ?? 100, 100)], policy: policy(), reversedNews: new Map(), ...p, now, windowSessions, session: windowSessions.find((s) => s.date === now.toISOString().slice(0, 10))! });
};
const reasons = (p: Parameters<typeof run>[0]) => run(p).map((e) => e.reason);
const before = (date: string, minutes: number) => new Date(Date.parse(`${date}T21:00:00Z`) - minutes * 60_000);
const reversed = new Map([["t1", { articleId: "a9", why: "The contract was cancelled." }]]);
const LONG = [session("2026-12-18"), session("2026-12-21"), session("2026-12-22"), session("2026-12-23")];

describe("dueExits", () => {
  it("CLOSE-01 stop-loss at exactly 3%, not before", () => {
    expect(reasons({ price: 97.01 })).toEqual([]);
    expect(reasons({ price: 97 })).toEqual(["stop-loss"]);
  });
  it("CLOSE-02 target at exactly 5%, not before", () => {
    expect(reasons({ price: 104.99 })).toEqual([]);
    expect(reasons({ price: 105 })).toEqual(["target"]);
  });
  it("CLOSE-03 a 9% gap down is sold at the open", () => expect(run({ price: 91, now: new Date("2026-12-17T14:30:00Z") })[0]).toMatchObject({ reason: "stop-loss", note: expect.stringContaining("9.00%") }));
  it("DEC-07 NEWS-11 reversed news exits and cites the article", () => expect(run({ reversedNews: reversed })).toEqual([{ tradeId: "t1", reason: "news-reversed", note: "The contract was cancelled. (article a9)" }]));
  it("CLOSE-04 one exit, highest priority first", () => {
    const late = before("2026-12-18", 10);
    expect(reasons({ now: late, price: 90, reversedNews: reversed, policy: policy({ closeAll: true }) })).toEqual(["rule-change"]);
    expect(reasons({ now: late, price: 90, reversedNews: reversed })).toEqual(["stop-loss"]);
    expect(reasons({ now: late, price: 110, reversedNews: reversed })).toEqual(["news-reversed"]);
    expect(reasons({ now: late, price: 110 })).toEqual(["target"]);
    expect(reasons({ now: late })).toEqual(["deadline"]);
  });
  it("EXIT-01 EXIT-02 sold on day three inside the lead time, at a loss too", () => {
    expect(reasons({ now: before("2026-12-18", 46) })).toEqual([]);
    expect(reasons({ now: before("2026-12-18", 45), price: 98 })).toEqual(["deadline"]);
  });
  it("EXIT-04 bought Friday, sold Tuesday", () => {
    const t = trade({ entrySession: "2026-12-18", boughtAt: "2026-12-18T16:00:00Z" });
    expect(reasons({ trades: [t], windowSessions: LONG, now: before("2026-12-21", 5) })).toEqual([]);
    expect(reasons({ trades: [t], windowSessions: LONG, now: before("2026-12-22", 45) })).toEqual(["deadline"]);
  });
  it("EXIT-10 CLOSE-06 later buys leave when the window ends", () => {
    const lots = WINDOW.map((s, n) => trade({ id: `t${n}`, ticker: `AB${"CDE"[n]}`, entrySession: s.date, boughtAt: null }));
    expect(reasons({ trades: lots, now: before("2026-12-18", 45) })).toEqual(["deadline", "window-end", "window-end"]);
  });
  it("CLK-05 the lead time counts from an early close", () => {
    const w = [session("2026-12-23"), session("2026-12-24", "18:00")];
    expect(reasons({ trades: [trade({ entrySession: "2026-12-23", boughtAt: null })], windowSessions: w, now: new Date("2026-12-24T17:15:00Z") })).toEqual(["window-end"]);
  });
  it("EXIT-05 shares added on day two keep the first buy's deadline", () => {
    const lots = [trade({ entrySession: "2026-12-18", boughtAt: null }), trade({ id: "t2", entrySession: "2026-12-21", boughtAt: null })];
    expect(reasons({ trades: lots, windowSessions: LONG, now: before("2026-12-22", 45) })).toEqual(["deadline", "deadline"]);
  });
  it("IN-04 CLK-08 EXIT-06 a shorter limit makes older trades overdue at once, and the note says so", () => {
    const [exit] = run({ policy: policy({ maxHoldSessions: 1 }), now: new Date("2026-12-17T14:30:00Z") });
    expect(exit).toMatchObject({ reason: "deadline", note: expect.stringContaining("has passed") });
  });
  it("IN-03 bans and close requests sell what is held", () => {
    for (const p of [{ bannedTickers: ["abc"] }, { closeTickers: ["ABC"] }, { closeAll: true }, { bannedSectors: ["Industrial"] }]) expect(reasons({ policy: policy(p) })).toEqual(["rule-change"]);
    expect(reasons({ policy: policy({ bannedSectors: ["Energy"], buyingPaused: true }) })).toEqual([]);
  });
  it("IN-05 exits continue while buying is paused", () => expect(reasons({ price: 90, policy: policy({ buyingPaused: true }) })).toEqual(["stop-loss"]));
  it("ORD-02 part-filled buys are protected; sold, selling and unfilled trades are left alone", () => {
    expect(reasons({ price: 90, trades: [trade({ status: "buying", qtyBought: 10, qtyHeld: 10 })] })).toEqual(["stop-loss"]);
    for (const p of [{ status: "selling" as const }, { status: "closed" as const, qtyHeld: 0 }, { status: "buying" as const, qtyHeld: 0 }]) expect(reasons({ price: 90, trades: [trade(p)] })).toEqual([]);
  });
  it("EXIT-03 CLOSE-05 an unfinished sale and unexplained shares are due at once with the same reason", () => {
    expect(run({ trades: [trade({ exitReason: "target", exitNote: "Up 5%." })] })).toEqual([{ tradeId: "t1", reason: "target", note: "Up 5%." }]);
    expect(reasons({ trades: [trade({ exitReason: "unexplained-position" })] })).toEqual(["unexplained-position"]);
  });
  it("CLK-04 nothing is sold while the market is closed", () => expect(reasons({ price: 90, now: new Date("2026-12-17T03:00:00Z") })).toEqual([]));
  it("fault: without a price, time limits still apply", () => {
    expect(reasons({ positions: [], now: before("2026-12-18", 45) })).toEqual(["deadline"]);
    expect(reasons({ positions: [position("ABC", 40, 0, 100)] })).toEqual([]);
  });
});
