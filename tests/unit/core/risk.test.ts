import { describe, expect, it } from "vitest";
import { capTrims, sameSector, sizeBuy, type SizeBuyInput } from "../../../src/core/risk";
import { DEFAULT_POLICY } from "../../../src/core/policy";
import type { Account, Asset, BrokerOrder, Policy, Position, Quote, Session, Signal, Trade } from "../../../src/core/types";

const session = (date: string, close = "21:00"): Session => ({ date, open: `${date}T14:30:00Z`, close: `${date}T${close}:00Z` });
const WINDOW = [session("2026-12-16"), session("2026-12-17"), session("2026-12-18")];
const MIDDAY = new Date("2026-12-16T17:00:00Z");
const policy = (p: Partial<Policy> = {}): Policy => ({ ...DEFAULT_POLICY, ...p });
const account = (p: Partial<Account> = {}): Account => ({ equity: 100_000, cash: 100_000, lastEquity: 100_000, number: "PA1", ...p });
const position = (ticker: string, qty: number, price: number, avgPrice = price): Position => ({ ticker, qty, price, avgPrice, value: qty * price });
const quote = (ticker: string, price: number, prevClose: number | null = price): Quote => ({ ticker, price, prevClose });
const asset = (ticker: string, p: Partial<Asset> = {}): Asset => ({ ticker, name: `${ticker} Holdings`, tradable: true, exchange: "NASDAQ", ...p });
const order = (p: Partial<BrokerOrder> = {}): BrokerOrder => ({ id: "o1", clientId: "c1", ticker: "ABC", side: "buy", qty: 60, filledQty: 0, avgPrice: null, status: "new", submittedAt: "2026-12-16T16:00:00Z", filledAt: null, ...p });
const signal = (p: Partial<Signal> = {}): Signal => ({ articleId: "a1", ticker: "ABC", issuer: `${p.ticker ?? "ABC"} Holdings`, sector: "Industrials", direction: "up", confidence: 0.8, reason: "Won a large contract.", risk: "May already be priced in.", eventType: "contract", ...p });
const trade = (p: Partial<Trade> = {}): Trade => ({
  id: "t1", ticker: "ABC", issuer: `${p.ticker ?? "ABC"} Holdings`, sector: "Industrials", status: "open", articleIds: ["a1"], eventKey: "abc-contract", publishers: ["Example Wire"],
  reason: "Won a large contract.", risk: "", expectedEffect: "", confidence: 0.8, trustAtEntry: 0.6, sizePct: 4, decidedAt: "2026-12-16T16:00:00Z",
  entrySession: "2026-12-16", deadlineSession: "2026-12-18", buyOrderId: "c1", sellOrderIds: [], qtyOrdered: 40, qtyBought: 40, qtyHeld: 40,
  avgBuy: 100, avgSell: null, boughtAt: "2026-12-16T16:01:00Z", closedAt: null, exitReason: null, exitNote: null, exitArticleId: null,
  realisedPnl: 0, returnPct: null, spyAtEntry: 600, spyAtExit: null, scoreChange: [], note: null, ...p,
});

const input = (p: Partial<SizeBuyInput> = {}): SizeBuyInput => ({
  signal: signal(), trades: [], positions: [], account: account(), openOrders: [], quote: quote("ABC", 100), asset: asset("ABC"),
  policy: policy(), trust: 0.8, session: WINDOW[0]!, now: MIDDAY, isFinalSession: false, ...p,
});
const qty = (p: Partial<SizeBuyInput>) => { const r = sizeBuy(input(p)); return r.ok ? r.qty : 0; };
const refusal = (p: Partial<SizeBuyInput>) => { const r = sizeBuy(input(p)); if (r.ok) throw new Error("expected a refusal"); return r; };
const big = policy({ entryPct: 100, cashReservePct: 0 });

describe("sizeBuy", () => {
  it("DEC-01 a clean signal is bought at the normal size with its checks listed", () => {
    expect(sizeBuy(input())).toMatchObject({ ok: true, qty: 50, notional: 5000 });
    expect(sizeBuy(input()).checks.length).toBeGreaterThan(4);
  });
  it("RISK-01 RISK-09 the cap holds even with a 1% worse fill", () => {
    expect(qty({ policy: big })).toBe(99);
    expect(99 * 101).toBeLessThanOrEqual(10_000);
  });
  it("RISK-02 what is already held counts", () => expect(qty({ policy: big, positions: [position("ABC", 60, 100)] })).toBe(39));
  it("RISK-03 a waiting buy counts toward the cap", () => {
    expect(qty({ policy: big, openOrders: [order()] })).toBe(39); // (10,000 - 60 * 101) / 101
    expect(qty({ policy: big, openOrders: [order({ filledQty: 60, status: "filled" })] })).toBe(99);
  });
  it("RISK-03 a buy recorded but not yet visible at the broker counts once, and a fill not yet recorded is not doubled", () => {
    const t = trade({ status: "buying", qtyOrdered: 60, qtyBought: 0, qtyHeld: 0, sizePct: 6 });
    expect(qty({ policy: big, trades: [t] })).toBe(39);
    expect(qty({ policy: big, trades: [t], openOrders: [order()] })).toBe(39);
    expect(qty({ policy: big, trades: [t], positions: [position("ABC", 60, 100)] })).toBe(39);
  });
  it("RISK-04 the cap follows current equity", () => {
    expect(qty({ policy: big, account: account({ equity: 92_000, lastEquity: 92_000 }) })).toBe(91);
  });
  it("RISK-07 only cash counts, after reserve and waiting buys", () => {
    const poor = account({ cash: 3000 });
    expect(refusal({ account: poor })).toMatchObject({ temporary: true });
    expect(qty({ account: poor, policy: policy({ cashReservePct: 0 }) })).toBe(29);
    const other = trade({ id: "x", ticker: "XYZ", status: "buying", buyOrderId: "cx", qtyOrdered: 20, qtyBought: 0, qtyHeld: 0, sizePct: 2 });
    expect(qty({ account: poor, policy: policy({ cashReservePct: 0 }), trades: [other], openOrders: [order({ ticker: "XYZ", clientId: "cx", qty: 20 })] })).toBe(9);
  });
  it("fault: a waiting buy of unknown cost stops buying", () => expect(refusal({ openOrders: [order({ ticker: "XYZ", clientId: "?" })] }).why).toMatch(/unknown/));
  it("RISK-08 twelve signals together never take cash below zero", () => {
    const trades: Trade[] = []; const orders: BrokerOrder[] = []; let spent = 0;
    for (let n = 0; n < 12; n++) {
      const ticker = `AA${String.fromCharCode(65 + n)}`;
      const r = sizeBuy(input({ signal: signal({ ticker }), quote: quote(ticker, 100), asset: asset(ticker), account: account({ cash: 40_000 }), trades, openOrders: orders }));
      if (!r.ok) continue;
      spent += r.notional * 1.01;
      trades.push(trade({ id: ticker, ticker, status: "buying", buyOrderId: ticker, qtyOrdered: r.qty, qtyBought: 0, qtyHeld: 0, sizePct: r.notional / 1000 }));
      orders.push(order({ ticker, clientId: ticker, id: ticker, qty: r.qty }));
    }
    expect(spent).toBeGreaterThan(25_000);
    expect(spent).toBeLessThanOrEqual(30_000);
  });
  it("RISK-10 share classes share one cap, by name or by symbol", () => {
    const goog = { signal: signal({ ticker: "GOOG", issuer: "Alphabet" }), quote: quote("GOOG", 100), asset: asset("GOOG", { name: "Alphabet Inc. Class C Capital Stock" }), policy: big };
    expect(qty({ ...goog, positions: [position("GOOGL", 60, 100)] })).toBe(39);
    const brk = { signal: signal({ ticker: "BRK.B", issuer: "Berkshire Hathaway" }), quote: quote("BRK.B", 100), asset: asset("BRK.B"), policy: big };
    expect(qty({ ...brk, positions: [position("BRK.A", 60, 100)] })).toBe(39);
    const named = trade({ ticker: "QQA", issuer: "Quill Media, Inc." });
    expect(qty({ policy: big, signal: signal({ issuer: "Quill Media" }), trades: [named], positions: [position("QQA", 60, 100)] })).toBe(39);
  });
  it("RISK-11 a 5% daily loss pauses buying, 4.9% does not", () => {
    expect(refusal({ account: account({ equity: 95_000 }) }).why).toMatch(/down 5.0%/);
    expect(qty({ account: account({ equity: 95_100 }) })).toBeGreaterThan(0);
  });
  it("LRN-04 SCORE-02 size follows trust bands", () => {
    expect([0.7, 0.69, 0.6, 0.5, 0.49, 0.4].map((trust) => qty({ trust }))).toEqual([50, 40, 40, 40, 20, 20]);
    for (const trust of [0.399, 0.38, NaN]) expect(refusal({ trust })).toMatchObject({ temporary: false });
  });
  it("CLOSE-07 DEC-05 no late buys in the last session; earlier sessions use the selling lead time", () => {
    const last = (left: number, isFinalSession: boolean) => qty({ isFinalSession, session: WINDOW[2]!, now: new Date(Date.parse("2026-12-18T21:00:00Z") - left * 60_000) });
    expect([61, 60, 45].map((m) => last(m, true))).toEqual([50, 0, 0]);
    expect([46, 45].map((m) => last(m, false))).toEqual([50, 0]);
    expect(refusal({ now: new Date("2026-12-19T15:00:00Z") }).why).toMatch(/not open/);
  });
  it("DEC-09 a jump above the limit is skipped, exactly at the limit is allowed", () => {
    expect(qty({ quote: quote("ABC", 108, 100) })).toBeGreaterThan(0);
    expect(refusal({ quote: quote("ABC", 108.01, 100) }).why).toMatch(/already moved 8.0%/);
    expect(refusal({ quote: quote("ABC", 100, null) }).temporary).toBe(true);
  });
  it("DEC-12 untradable, unlisted, unpriced and cheap stocks are refused", () => {
    expect(refusal({ asset: asset("ABC", { tradable: false }) }).why).toMatch(/cannot be traded/);
    expect(refusal({ asset: null }).why).toMatch(/does not list/);
    expect(refusal({ quote: null }).temporary).toBe(true);
    expect(refusal({ quote: quote("ABC", 4.99) }).why).toMatch(/minimum/);
    expect(qty({ quote: quote("ABC", 5) })).toBe(1000);
  });
  it("DEC-06 never buys or shorts on negative news", () => expect(refusal({ signal: signal({ direction: "down" }) }).why).toMatch(/never sells short/));
  it("IN-03 IN-05 bans and pauses stop buys", () => {
    expect(refusal({ policy: policy({ buyingPaused: true }) }).temporary).toBe(true);
    expect(refusal({ policy: policy({ closeAll: true }) }).why).toMatch(/close everything/);
    expect(refusal({ policy: policy({ closeTickers: ["abc"] }) }).why).toMatch(/close ABC/);
    expect(refusal({ policy: policy({ bannedTickers: ["abc"] }) }).why).toMatch(/banned/);
    const tech = policy({ bannedSectors: ["tech stocks"] });
    expect(refusal({ policy: tech, signal: signal({ sector: "Information Technology" }) }).why).toMatch(/banned sector/);
    expect(refusal({ policy: tech, signal: signal({ sector: "" }) }).why).toMatch(/unknown/);
    expect(qty({ policy: tech })).toBe(50);
    expect(sameSector("Technology", "Biotechnology")).toBe(false);
    expect(sameSector("Health Care", "healthcare")).toBe(true);
  });
  it("IN-01 IN-10 a new cap is used at once", () => {
    expect(qty({ policy: { ...big, capPct: 5 } })).toBe(49);
    expect(qty({ policy: { ...big, capPct: 15 } })).toBe(148);
  });
  it("ORD-05 no buy while a sale of the same stock is open", () => expect(refusal({ openOrders: [order({ side: "sell" })] }).temporary).toBe(true));
  it("EXIT-05 nothing is added to a holding due for sale today", () => {
    expect(refusal({ trades: [trade({ deadlineSession: WINDOW[0]!.date })], positions: [position("ABC", 40, 100)] }).why).toMatch(/sold today/);
  });
  it("ORD-08 whole shares only, and one share above the budget is skipped", () => {
    expect(qty({ quote: quote("ABC", 333) })).toBe(15);
    expect(refusal({ quote: quote("ABC", 5001) }).temporary).toBe(false);
  });
  it("EXIT-09 seven, seven and six trades fit within every limit at starting trust", () => {
    let held = 0, count = 0;
    for (const n of [7, 7, 6]) for (let k = 0; k < n; k++) {
      const r = sizeBuy(input({ trust: 0.6, account: account({ cash: 100_000 - held }) }));
      if (r.ok) { held += r.notional; count++; }
    }
    expect([count, held]).toEqual([20, 80_000]);
  });
});

describe("capTrims", () => {
  const trims = (equity: number, positions: ReturnType<typeof position>[], cap = 10, openOrders: BrokerOrder[] = []) =>
    capTrims({ trades: [], positions, account: account({ equity }), policy: policy({ capPct: cap }), openOrders }).map(({ ticker, qty }) => ({ ticker, qty }));
  it("RISK-06 an 8% holding may rise 27% but not 28%", () => {
    expect(trims(102_160, [position("ABC", 80, 127)])).toEqual([]);
    expect(trims(102_240, [position("ABC", 80, 128)])).toEqual([{ ticker: "ABC", qty: 1 }]);
  });
  it("RISK-05 DEC-04 IN-02 trims to or below the cap, and exactly at the cap is fine", () => {
    expect(trims(100_000, [position("ABC", 80, 100)], 5)).toEqual([{ ticker: "ABC", qty: 30 }]);
    expect(trims(100_000, [position("ABC", 100, 100)])).toEqual([]);
    expect(trims(100_000, [position("ABC", 37, 300)])).toEqual([{ ticker: "ABC", qty: 4 }]);
  });
  it("RISK-10 trims share classes together", () => expect(trims(100_000, [position("GOOG", 60, 100), position("GOOGL", 70, 100)])).toEqual([{ ticker: "GOOGL", qty: 30 }]));
  it("does not sell again what is already being sold", () => expect(trims(100_000, [position("ABC", 80, 100)], 5, [order({ side: "sell", qty: 30 })])).toEqual([]));
  it("fault: an unreadable account value trims nothing", () => expect(trims(0, [position("ABC", 80, 100)])).toEqual([]));
});
