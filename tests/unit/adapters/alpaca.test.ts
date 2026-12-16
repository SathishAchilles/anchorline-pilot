import { describe, expect, it } from "vitest";
import { AlpacaAuthError, AlpacaRejected, createAlpaca } from "../../../src/adapters/alpaca";
import { newYorkToIso } from "../../../src/adapters/time";
import { BrokerRejected, BrokerUncertain } from "../../../src/core/ports";

type Call = { method: string; url: URL; body: any; redirect?: string };
type Reply = { status?: number; json?: unknown; text?: string } | Error;

function broker(answer: (c: Call, n: number) => Reply) {
  const calls: Call[] = [];
  const http = (async (url: string, init: RequestInit = {}) => {
    const call = { method: init.method ?? "GET", url: new URL(url), body: init.body ? JSON.parse(String(init.body)) : null, redirect: init.redirect };
    calls.push(call);
    const r = answer(call, calls.length);
    if (r instanceof Error) throw r;
    return new Response(r.status === 204 ? null : r.text ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
  }) as typeof fetch;
  const api = createAlpaca({ tradingUrl: "https://paper-api.alpaca.markets", dataUrl: "https://data.alpaca.markets", key: "k", secret: "s", fetch: http, retryDelayMs: 0 });
  return { api, calls };
}
const order = (o: object = {}) => ({
  id: "o1", client_order_id: "c1", symbol: "ACME", side: "buy", qty: "10", filled_qty: "0", filled_avg_price: null, status: "accepted",
  submitted_at: "2026-12-16T15:00:00Z", filled_at: null, ...o,
});
const buy = { clientId: "c1", ticker: "ACME", side: "buy" as const, qty: 10 };

describe("trading host", () => {
  const make = (tradingUrl: string, dataUrl = "https://data.alpaca.markets") => () => createAlpaca({ tradingUrl, dataUrl, key: "k", secret: "s" });
  it.each([
    "https://api.alpaca.markets", "https://paper-api.alpaca.markets.evil.io", "https://paper-api.alpaca.markets@api.alpaca.markets",
    "https://paper-api.alpaca.markets.", "https://x.paper-api.alpaca.markets", "http://paper-api.alpaca.markets", "https://localhost.evil.io", "", "paper-api.alpaca.markets",
  ])("RISK-12 CFG-16 refuses %s", (url) => { expect(make(url)).toThrow(); });
  it.each(["https://paper-api.alpaca.markets", "https://paper-api.alpaca.markets/v2/", "http://localhost:4010", "http://127.0.0.1:4010"])("RISK-12 CFG-16 accepts %s", (url) => { expect(make(url)).not.toThrow(); });
  it("RISK-12 never sends the keys to an unknown data host", () => { expect(make("https://paper-api.alpaca.markets", "https://evil.io")).toThrow(); });
});

describe("submit", () => {
  it("DEC-01 sends a whole-share market day order with the client id and does not follow redirects", async () => {
    const { api, calls } = broker(() => ({ json: order() }));
    await api.submit(buy);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST", redirect: "manual", body: { symbol: "ACME", side: "buy", qty: "10", type: "market", time_in_force: "day", client_order_id: "c1" } });
    expect(calls[0]!.url.href).toBe("https://paper-api.alpaca.markets/v2/orders");
  });
  it.each<[string, Reply]>([
    ["timeout", new DOMException("timed out", "TimeoutError")], ["network error", new TypeError("fetch failed")], ["500", { status: 500 }], ["503", { status: 503 }],
    ["unreadable success", { text: "<html>" }], ["success that is not an order", { json: { ok: true } }], ["redirect", { status: 302 }],
  ])("ORD-09 CLK-07 is uncertain after a %s and sends only once", async (_n, reply) => {
    const { api, calls } = broker(() => reply);
    await expect(api.submit(buy)).rejects.toBeInstanceOf(BrokerUncertain);
    expect(calls).toHaveLength(1);
  });
  it.each([400, 403, 429])("ORD-05 ORD-09 reports a %i as refused, with its status, after one attempt", async (status) => {
    const { api, calls } = broker(() => ({ status, json: { code: 40310000, message: "potential wash trade detected" } }));
    const e = await api.submit(buy).catch((x) => x);
    expect(e).toBeInstanceOf(BrokerRejected);
    expect(e).toMatchObject({ status, code: 40310000 });
    expect(calls).toHaveLength(1);
  });
  it("ORD-10 marks a bad key as an authentication failure", async () => {
    const { api } = broker(() => ({ status: 401, json: { message: "unauthorized." } }));
    await expect(api.submit(buy)).rejects.toBeInstanceOf(AlpacaAuthError);
    await expect(api.account()).rejects.toBeInstanceOf(AlpacaAuthError);
  });
  it("CLK-06 CLK-07 returns the existing order when the client id was already used", async () => {
    const { api, calls } = broker((c) => (c.method === "POST" ? { status: 422, json: { message: "client_order_id must be unique" } } : { json: order({ id: "first", status: "filled", filled_qty: "10", filled_avg_price: "20.5" }) }));
    expect(await api.submit(buy)).toMatchObject({ id: "first", status: "filled", filledQty: 10, avgPrice: 20.5 });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });
  it("ORD-09 keeps a 422 for an unknown id as a rejection, and a failed lookup as uncertain", async () => {
    const refused = broker((c) => (c.method === "POST" ? { status: 422, json: { message: "invalid qty" } } : { status: 404, json: {} }));
    await expect(refused.api.submit(buy)).rejects.toThrow(/invalid qty/);
    const unknown = broker((c) => (c.method === "POST" ? { status: 422, json: {} } : { status: 500 }));
    await expect(unknown.api.submit(buy)).rejects.toBeInstanceOf(BrokerUncertain);
  });
  it("CLK-07 does not pass off a different order under the same id", async () => {
    const { api } = broker((c) => (c.method === "POST" ? { status: 422, json: {} } : { json: order({ side: "sell" }) }));
    await expect(api.submit(buy)).rejects.toBeInstanceOf(BrokerRejected);
  });
  it.each([1.5, 0, -1, NaN])("ORD-08 refuses a quantity of %s before sending", async (qty) => {
    const { api, calls } = broker(() => ({ json: order() }));
    await expect(api.submit({ ...buy, qty })).rejects.toBeInstanceOf(BrokerRejected);
    expect(calls).toHaveLength(0);
  });
});

describe("orders", () => {
  it("CLK-07 orderByClientId is null only for a 404", async () => {
    expect(await broker(() => ({ status: 404, json: {} })).api.orderByClientId("c 1")).toBeNull();
    await expect(broker(() => ({ status: 500 })).api.orderByClientId("c1")).rejects.toBeInstanceOf(BrokerUncertain);
    await expect(broker(() => ({ status: 403 })).api.orderByClientId("c1")).rejects.toBeInstanceOf(BrokerRejected);
    const ok = broker(() => ({ json: order() }));
    await ok.api.orderByClientId("a&b");
    expect(ok.calls[0]!.url.searchParams.get("client_order_id")).toBe("a&b");
    expect(ok.calls[0]!.url.pathname).toBe("/v2/orders:by_client_order_id");
  });
  it.each([["pending_cancel", "0", "new"], ["pending_cancel", "4", "partially_filled"], ["done_for_day", "4", "partially_filled"], ["held", "0", "new"], ["something_new", "0", "new"], ["replaced", "0", "canceled"], ["canceled", "4", "canceled"], ["expired", "0", "expired"]])(
    "ORD-06 ORD-07 reads status %s with %s filled as %s", async (status, filled_qty, want) => {
      expect((await broker(() => ({ json: [order({ status, filled_qty })] })).api.openOrders())[0]!.status).toBe(want);
    });
  it("ORD-07 a cancel that comes too late is an error, not a silent success", async () => {
    await expect(broker(() => ({ status: 422, json: { message: "order is not cancelable" } })).api.cancel("o1")).rejects.toMatchObject({ status: 422 });
    await expect(broker(() => ({ status: 204 })).api.cancel("o1")).resolves.toBeUndefined();
  });
});

describe("reads", () => {
  it("ORD-09 retries a read after 429 and 500", async () => {
    const { api, calls } = broker((_c, n) => (n === 1 ? { status: 429 } : n === 2 ? { status: 500 } : { json: { equity: "100", cash: "-5", last_equity: "99", account_number: "PA1" } }));
    expect(await api.account()).toEqual({ equity: 100, cash: -5, lastEquity: 99, number: "PA1" });
    expect(calls).toHaveLength(3);
  });
  it("CLK-04 CLK-05 turns New York session times into UTC across daylight saving and an early close", async () => {
    const day = (date: string, close = "16:00") => ({ date, open: "09:30", close, session_open: "0400", session_close: "2000" });
    const { api } = broker(() => ({ json: [day("2026-03-06"), day("2026-03-09"), day("2026-11-27", "13:00")] }));
    expect(await api.sessions("2026-03-01", "2026-12-01")).toEqual([
      { date: "2026-03-06", open: "2026-03-06T14:30:00.000Z", close: "2026-03-06T21:00:00.000Z" },
      { date: "2026-03-09", open: "2026-03-09T13:30:00.000Z", close: "2026-03-09T20:00:00.000Z" },
      { date: "2026-11-27", open: "2026-11-27T14:30:00.000Z", close: "2026-11-27T18:00:00.000Z" },
    ]);
    expect(newYorkToIso("2026-07-01", "16:00")).toBe("2026-07-01T20:00:00.000Z");
  });
  const snap = (p: number, t: string, day: string) => ({ latestTrade: { p, t }, dailyBar: { c: 50, t: `${day}T05:00:00Z` }, prevDailyBar: { c: 40, t: "2026-12-14T05:00:00Z" } });
  it("DEC-12 one invalid symbol does not lose the other quotes, and IEX is used", async () => {
    const { api, calls } = broker((c) => {
      const asked = c.url.searchParams.get("symbols")!.split(",");
      if (asked.includes("ZZZZZ")) return { status: 400, json: { message: "invalid symbol: ZZZZZ" } };
      return { json: Object.fromEntries(asked.filter((s) => s !== "GONE").map((s) => [s, snap(51, "2026-12-16T16:00:00Z", "2026-12-16")])) };
    });
    const q = await api.quotes(["ACME", "ZZZZZ", "BRK.B", "GONE", "not a ticker", "BETA"]);
    expect([...q.keys()].sort()).toEqual(["ACME", "BETA", "BRK.B"]);
    expect(q.get("ACME")).toEqual({ ticker: "ACME", price: 51, prevClose: 40 });
    expect(calls.every((c) => c.url.searchParams.get("feed") === "iex")).toBe(true);
  });
  it("DEC-09 uses yesterday's close before today's first regular bar", async () => {
    const { api } = broker(() => ({ json: { ACME: snap(60, "2026-12-16T13:00:00Z", "2026-12-15") } }));
    expect((await api.quotes(["ACME"])).get("ACME")).toMatchObject({ price: 60, prevClose: 50 });
  });
  it("DEC-12 an inactive or unknown asset cannot be traded", async () => {
    const asset = { symbol: "ACME", name: "Acme Inc", tradable: true, status: "inactive", exchange: "NYSE", class: "us_equity" };
    expect((await broker(() => ({ json: asset })).api.asset("ACME"))!.tradable).toBe(false);
    expect((await broker(() => ({ json: { ...asset, status: "active" } })).api.asset("ACME"))!.tradable).toBe(true);
    expect(await broker(() => ({ status: 404, json: {} })).api.asset("ACME")).toBeNull();
  });
  it("AUD-02 reads positions as numbers", async () => {
    const { api } = broker(() => ({ json: [{ symbol: "ACME", qty: "10", avg_entry_price: "20.1", current_price: "21", market_value: "210" }] }));
    expect(await api.positions()).toEqual([{ ticker: "ACME", qty: 10, avgPrice: 20.1, price: 21, value: 210 }]);
    expect(AlpacaRejected.prototype).toBeInstanceOf(BrokerRejected);
  });
});
