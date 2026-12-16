import { describe, expect, it } from "vitest";
import { verifySender } from "../../../src/adapters/mail-trust";
import { BrokerRejected, BrokerUncertain } from "../../../src/core/ports";
import { FakeBroker, FakeClock, FakeMailbox, FakeNews } from "../../fakes";

const OPEN = "2026-12-16T15:00:00Z"; // Wednesday, 10:00 in New York
function setup(o: ConstructorParameters<typeof FakeBroker>[1] = {}, start = OPEN) {
  const clock = new FakeClock(start), broker = new FakeBroker(clock, o);
  broker.setPrice("ACME", 100);
  const go = (clientId: string, side: "buy" | "sell", qty: number, ticker = "ACME") => broker.submit({ clientId, ticker, side, qty });
  return { clock, broker, go };
}

describe("FakeBroker", () => {
  it("ORD-01 AUD-05 keeps cash, shares and equity in step through a buy and a sell", async () => {
    const { broker, go } = setup();
    expect(await go("b", "buy", 50)).toMatchObject({ status: "filled", avgPrice: 100 });
    broker.movePrice("ACME", 5);
    expect(await broker.account()).toMatchObject({ cash: 95_000, equity: 100_250 });
    await go("s", "sell", 50);
    expect(await broker.account()).toMatchObject({ cash: 100_250, equity: 100_250 });
    expect(broker.violations).toEqual([]);
  });
  it("CLK-06 CLK-07 returns the first order for a repeated id, also after an accepted timeout", async () => {
    const { broker, go } = setup();
    broker.plan({ kind: "timeout-accepted" });
    await expect(go("b", "buy", 5)).rejects.toBeInstanceOf(BrokerUncertain);
    expect(await broker.orderByClientId("b")).toMatchObject({ status: "filled" });
    await go("b", "buy", 5);
    expect(broker.held("ACME")).toBe(5);
    broker.plan({ kind: "timeout-lost" });
    await expect(go("c", "buy", 5)).rejects.toBeInstanceOf(BrokerUncertain);
    expect(await broker.orderByClientId("c")).toBeNull();
  });
  it("ORD-02 ORD-04 fills in parts and expires the rest at the close", async () => {
    const { broker, clock, go } = setup();
    broker.plan({ kind: "partial", qty: 3 });
    expect(await go("b", "buy", 10)).toMatchObject({ status: "partially_filled", filledQty: 3 });
    broker.release("b", 2);
    expect(broker.held("ACME")).toBe(5);
    clock.set("2026-12-16T21:00:00Z");
    expect(await broker.orderByClientId("b")).toMatchObject({ status: "expired", filledQty: 5 });
    expect(await broker.openOrders()).toEqual([]);
  });
  it("ORD-03 CLK-04 CLK-05 queues orders until the next open and knows holidays and early closes", async () => {
    const { broker, clock, go } = setup({ holidays: ["2026-12-25"], earlyCloses: ["2026-12-24"] }, "2026-12-24T18:30:00Z");
    expect(await go("b", "buy", 1)).toMatchObject({ status: "new" });
    clock.set("2026-12-25T16:00:00Z");
    expect(broker.held("ACME")).toBe(0);
    clock.set("2026-12-28T14:30:00Z");
    expect(broker.held("ACME")).toBe(1);
    expect((await broker.sessions("2026-12-24", "2026-12-28")).map((s) => [s.date, s.close])).toEqual([["2026-12-24", "2026-12-24T18:00:00.000Z"], ["2026-12-28", "2026-12-28T21:00:00.000Z"]]);
  });
  it("EXIT-06 DEC-12 a halted stock fills only after it resumes", async () => {
    const { broker, go } = setup();
    broker.halt("ACME");
    expect((await go("b", "buy", 1)).status).toBe("new");
    broker.resume("ACME");
    expect((await broker.orderByClientId("b"))!.status).toBe("filled");
  });
  it("ORD-11 a split keeps value the same", async () => {
    const { broker, go } = setup();
    await go("b", "buy", 10);
    broker.split("ACME", 4);
    expect(await broker.positions()).toEqual([{ ticker: "ACME", qty: 40, avgPrice: 25, price: 25, value: 1000 }]);
    expect((await broker.account()).equity).toBe(100_000);
  });
  it("RISK-07 RISK-09 AUD-03 ORD-07 records negative cash and overselling", async () => {
    const { broker, go } = setup({ cash: 1000, slippagePct: 1 });
    await go("b", "buy", 10);
    expect(broker.violations[0]).toMatch(/negative cash/);
    await expect(go("s", "sell", 11)).rejects.toBeInstanceOf(BrokerRejected);
    expect(broker.violations[1]).toMatch(/oversell/);
  });
  it("ORD-05 ORD-06 ORD-07 refuses crossing orders, and a cancel can lose the race to a fill", async () => {
    const { broker, go } = setup();
    await go("b", "buy", 10);
    broker.plan({ kind: "fill-on-cancel" }, { side: "sell" });
    const stop = await go("s1", "sell", 10);
    await expect(go("b2", "buy", 1)).rejects.toThrow(/wash trade/);
    await broker.cancel(stop.id);
    expect(await broker.orderByClientId("s1")).toMatchObject({ status: "filled" });
    expect(broker.held("ACME")).toBe(0);
  });
  it("RISK-11 rolls last equity over at the new session", async () => {
    const { broker, clock, go } = setup();
    await go("b", "buy", 100);
    broker.movePrice("ACME", 10);
    clock.set("2026-12-17T15:00:00Z");
    broker.movePrice("ACME", -20);
    const a = await broker.account();
    expect(a.lastEquity).toBe(101_000);
    expect(a.equity).toBe(98_800);
  });
});

describe("other fakes", () => {
  it("NEWS-13 NEWS-14 FakeNews withholds failing feeds and reports them", async () => {
    const clock = new FakeClock(OPEN), news = new FakeNews(clock);
    news.publish({ headline: "Acme Q4 results", tickers: ["ACME"], feed: "a" });
    news.publish({ headline: "Beta Q4 results", tickers: ["BETA"], feed: "b" });
    news.fail("b");
    expect(await news.fetch("2026-12-16T00:00:00Z")).toMatchObject({ articles: [{ feed: "a" }], failures: [{ feed: "b" }] });
    news.allDown = true;
    expect((await news.fetch("2026-12-16T00:00:00Z")).articles).toEqual([]);
  });
  it("OUT-07 FAKE-01 FakeMailbox can lose the answer to a delivered email, and signs genuine mail", async () => {
    const box = new FakeMailbox(new FakeClock(OPEN));
    box.failSends(1, true);
    await expect(box.send({ to: "a@b.co", subject: "s", text: "t", key: "k" })).rejects.toThrow();
    expect(box.sent).toHaveLength(1);
    expect(verifySender(box.receive({ from: "a@b.co", body: "hi" }), "a@b.co").ok).toBe(true);
  });
});
