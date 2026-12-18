import { newYorkDate, newYorkToIso } from "../../src/adapters/time";
import { BrokerRejected, BrokerUncertain, type Broker, type Clock } from "../../src/core/ports";
import type { Account, Asset, BrokerOrder, Position, Quote, Session } from "../../src/core/types";

/**
 * What happens to the next order (optionally only for one ticker and side):
 * reject: refused. timeout-accepted: the order is live but the caller gets no answer. timeout-lost: it never arrived.
 * never-fill: accepted, then stays open until it expires or is cancelled. partial: only `qty` shares fill.
 * fill-on-cancel: stays open, but fills completely the moment a cancel is requested.
 */
export type SubmitPlan =
  | { kind: "reject"; message?: string } | { kind: "timeout-accepted" } | { kind: "timeout-lost" }
  | { kind: "never-fill" } | { kind: "partial"; qty: number } | { kind: "fill-on-cancel" };

interface Live extends BrokerOrder { expiresAt: string; fillable: number; fillOnCancel: boolean; cost: number }
interface Lot { qty: number; avg: number }

export interface FakeBrokerOptions { cash?: number; holidays?: string[]; earlyCloses?: string[]; slippagePct?: number }

const DAY = 86_400_000;
const money = (n: number) => Math.round(n * 1e6) / 1e6;

export class FakeBroker implements Broker {
  /** Rule breaks noticed by the broker's own books. A correct system leaves this empty. */
  readonly violations: string[] = [];
  /** Every submit call that reached the broker, duplicates included. */
  readonly submits: { at: string; clientId: string; ticker: string; side: "buy" | "sell"; qty: number }[] = [];
  readonly fills: { at: string; clientId: string; ticker: string; side: "buy" | "sell"; qty: number; price: number }[] = [];
  cash: number;
  lastEquity: number;
  /** Buys fill this much above the quote and sells this much below. */
  slippagePct: number;
  /** Set to make every call fail, for outages and bad keys. */
  down: Error | null = null;

  private orders: Live[] = [];
  private lots = new Map<string, Lot>();
  private prices = new Map<string, { price: number; prevClose: number | null }>();
  private assets = new Map<string, Asset>();
  private halted = new Set<string>();
  private plans: { plan: SubmitPlan; ticker?: string; side?: "buy" | "sell" }[] = [];
  private holidays: Set<string>;
  private earlyCloses: Set<string>;
  private day: string;
  private mark: number;

  constructor(private clock: Clock, o: FakeBrokerOptions = {}) {
    this.cash = this.lastEquity = this.mark = o.cash ?? 100_000;
    this.slippagePct = o.slippagePct ?? 0;
    this.holidays = new Set(o.holidays);
    this.earlyCloses = new Set(o.earlyCloses);
    this.day = newYorkDate(clock.now());
  }

  // ---- controls ----

  /** Sets a price. The first one also becomes the previous close unless given. */
  setPrice(ticker: string, price: number, prevClose?: number) {
    this.settle();
    this.prices.set(ticker, { price, prevClose: prevClose ?? this.prices.get(ticker)?.prevClose ?? price });
    if (!this.assets.has(ticker)) this.assets.set(ticker, { ticker, name: ticker, tradable: true, exchange: "NASDAQ" });
    this.settle();
  }
  movePrice(ticker: string, pct: number) { this.setPrice(ticker, money(this.price(ticker) * (1 + pct / 100))); }
  setAsset(ticker: string, change: Partial<Asset>) {
    this.assets.set(ticker, { ticker, name: ticker, tradable: true, exchange: "NASDAQ", ...this.assets.get(ticker), ...change });
  }
  /** A halted stock accepts orders but fills none. */
  halt(ticker: string) { this.settle(); this.halted.add(ticker); }
  resume(ticker: string) { this.halted.delete(ticker); this.settle(); }
  plan(plan: SubmitPlan, only: { ticker?: string; side?: "buy" | "sell" } = {}) { this.plans.push({ plan, ...only }); }
  /** Lets an order held back by "partial" or "never-fill" fill up to `qty` more shares (all, by default). */
  release(clientId: string, qty = Infinity) {
    const o = this.orders.find((x) => x.clientId === clientId);
    if (!o) throw new Error(`No order ${clientId}`);
    o.fillable = Math.min(o.qty, o.filledQty + qty);
    this.settle();
  }
  /** ratio 4 is a 4-for-1 split: four times the shares at a quarter of the price. Open orders are cancelled. */
  split(ticker: string, ratio: number) {
    this.settle();
    const p = this.prices.get(ticker);
    if (p) this.prices.set(ticker, { price: p.price / ratio, prevClose: p.prevClose === null ? null : p.prevClose / ratio });
    const lot = this.lots.get(ticker);
    if (lot) this.lots.set(ticker, { qty: lot.qty * ratio, avg: lot.avg / ratio });
    for (const o of this.orders) if (o.ticker === ticker && this.isOpen(o)) o.status = "canceled";
  }
  /** Puts shares in the account without an order, to test unexplained positions. */
  plantPosition(ticker: string, qty: number, avg = this.price(ticker)) { this.lots.set(ticker, { qty, avg }); }
  held(ticker: string) { this.settle(); return this.lots.get(ticker)?.qty ?? 0; }
  allOrders(): BrokerOrder[] { this.settle(); return this.orders.map((o) => this.view(o)); }

  // ---- Broker ----

  async account(): Promise<Account> {
    this.ready();
    return { equity: this.equity(), cash: money(this.cash), lastEquity: this.lastEquity, number: "PA-FAKE" };
  }
  async positions(): Promise<Position[]> {
    this.ready();
    return [...this.lots].map(([ticker, l]) => ({ ticker, qty: l.qty, avgPrice: l.avg, price: this.price(ticker), value: money(l.qty * this.price(ticker)) }));
  }
  /** Set to make the calendar unreadable on its own, as a timeout on that one call would. */
  failSessions: Error | null = null;
  async sessions(from: string, to: string): Promise<Session[]> {
    this.ready();
    if (this.failSessions) throw this.failSessions;
    return this.calendar(from, to);
  }
  async quotes(tickers: string[]): Promise<Map<string, Quote>> {
    this.ready();
    return new Map(tickers.flatMap((t) => { const p = this.prices.get(t); return p ? [[t, { ticker: t, ...p }] as const] : []; }));
  }
  /** Average dollars traded per day, by ticker. Anything not listed is heavily traded. */
  readonly traded = new Map<string, number | null>();
  async dailyValue(ticker: string): Promise<number | null> { this.ready(); return this.traded.has(ticker) ? this.traded.get(ticker)! : 500_000_000; }
  async asset(ticker: string): Promise<Asset | null> {
    this.ready();
    const a = this.assets.get(ticker);
    return a ? { ...a } : null;
  }

  async submit(o: { clientId: string; ticker: string; side: "buy" | "sell"; qty: number }): Promise<BrokerOrder> {
    this.ready();
    const n = this.plans.findIndex((p) => (!p.ticker || p.ticker === o.ticker) && (!p.side || p.side === o.side));
    const plan = n < 0 ? null : this.plans.splice(n, 1)[0]!.plan;
    if (plan?.kind === "timeout-lost") throw new BrokerUncertain("timed out");

    const at = this.clock.now().toISOString();
    this.submits.push({ at, ...o });
    const same = this.orders.find((x) => x.clientId === o.clientId);
    if (same) return this.view(same);
    if (plan?.kind === "reject") throw new BrokerRejected(plan.message ?? "rejected by the fake broker");
    if (!Number.isInteger(o.qty) || o.qty <= 0) { this.violations.push(`bad quantity ${o.qty} ${o.ticker}`); throw new BrokerRejected("qty must be a positive whole number"); }
    if (!this.assets.get(o.ticker)?.tradable || !this.prices.has(o.ticker)) throw new BrokerRejected(`${o.ticker} is not tradable`);
    const open = this.orders.filter((x) => x.ticker === o.ticker && this.isOpen(x));
    if (open.some((x) => x.side !== o.side)) throw new BrokerRejected("potential wash trade detected. use complex orders");
    if (o.side === "sell") {
      const free = (this.lots.get(o.ticker)?.qty ?? 0) - open.reduce((s, x) => s + x.qty - x.filledQty, 0);
      if (o.qty > free) { this.violations.push(`oversell ${o.ticker}: ${o.qty} wanted, ${free} free`); throw new BrokerRejected("insufficient qty available for order"); }
    }
    const held = plan?.kind === "never-fill" || plan?.kind === "fill-on-cancel";
    const order: Live = {
      clientId: o.clientId, ticker: o.ticker, side: o.side, qty: o.qty,
      id: `ord-${this.orders.length + 1}`, filledQty: 0, avgPrice: null, status: "new", submittedAt: at, filledAt: null,
      expiresAt: this.sessionFor(at).close, cost: 0, fillOnCancel: plan?.kind === "fill-on-cancel",
      fillable: held ? 0 : plan?.kind === "partial" ? Math.min(plan.qty, o.qty) : o.qty,
    };
    this.orders.push(order);
    this.settle();
    if (plan?.kind === "timeout-accepted") throw new BrokerUncertain("timed out");
    return this.view(order);
  }

  async orderByClientId(clientId: string): Promise<BrokerOrder | null> {
    this.ready();
    const o = this.orders.find((x) => x.clientId === clientId);
    return o ? this.view(o) : null;
  }
  async openOrders(): Promise<BrokerOrder[]> {
    this.ready();
    return this.orders.filter((o) => this.isOpen(o)).map((o) => this.view(o));
  }
  async cancel(orderId: string): Promise<void> {
    this.ready();
    const o = this.orders.find((x) => x.id === orderId);
    if (!o) throw new BrokerRejected("order not found");
    if (!this.isOpen(o)) throw new BrokerRejected("order is no longer cancelable");
    if (o.fillOnCancel) { o.fillable = o.qty; this.settle(); }
    if (this.isOpen(o)) o.status = "canceled";
  }

  // ---- books ----

  private ready() { if (this.down) throw this.down; this.settle(); }
  private price(ticker: string) {
    const p = this.prices.get(ticker);
    if (!p) throw new Error(`The fake broker has no price for ${ticker}`);
    return p.price;
  }
  private equity() { return money(this.cash + [...this.lots].reduce((s, [t, l]) => s + l.qty * this.price(t), 0)); }
  private isOpen(o: BrokerOrder) { return o.status === "new" || o.status === "partially_filled"; }
  private view(o: Live): BrokerOrder {
    const { expiresAt: _e, fillable: _f, fillOnCancel: _c, cost: _k, ...plain } = o;
    return { ...plain };
  }
  private calendar(from: string, to: string): Session[] {
    const out: Session[] = [];
    for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += DAY) {
      const d = new Date(t), date = d.toISOString().slice(0, 10);
      if ([0, 6].includes(d.getUTCDay()) || this.holidays.has(date)) continue;
      out.push({ date, open: newYorkToIso(date, "09:30"), close: newYorkToIso(date, this.earlyCloses.has(date) ? "13:00" : "16:00") });
    }
    return out;
  }
  /** The session an order belongs to: the current one, or the next when the market has closed. */
  private sessionFor(at: string): Session {
    const from = newYorkDate(at);
    const to = new Date(Date.parse(`${from}T12:00:00Z`) + 14 * DAY).toISOString().slice(0, 10);
    const s = this.calendar(from, to).find((x) => x.close > at);
    if (!s) throw new Error("No session within two weeks");
    return s;
  }

  /** Brings the books up to the current time: rolls the day, fills what can fill and expires old day orders. */
  private settle() {
    const now = this.clock.now().toISOString(), today = newYorkDate(now);
    if (today !== this.day) { this.day = today; this.lastEquity = this.mark; }
    const session = this.calendar(today, today)[0];
    const marketOpen = !!session && now >= session.open && now < session.close;
    for (const o of this.orders) {
      if (!this.isOpen(o)) continue;
      if (now >= o.expiresAt) { o.status = "expired"; continue; }
      if (marketOpen && !this.halted.has(o.ticker) && o.fillable > o.filledQty) this.fill(o, o.fillable - o.filledQty, now);
    }
    this.mark = this.equity();
  }
  private fill(o: Live, qty: number, at: string) {
    const price = money(this.price(o.ticker) * (1 + (o.side === "buy" ? 1 : -1) * this.slippagePct / 100));
    const lot = this.lots.get(o.ticker) ?? { qty: 0, avg: 0 };
    if (o.side === "buy") {
      this.cash -= qty * price;
      this.lots.set(o.ticker, { qty: lot.qty + qty, avg: (lot.qty * lot.avg + qty * price) / (lot.qty + qty) });
      if (this.cash < -0.005) this.violations.push(`negative cash ${this.cash.toFixed(2)} after buying ${o.ticker}`);
    } else {
      this.cash += qty * price;
      const left = lot.qty - qty;
      if (left < 0) this.violations.push(`short position ${left} ${o.ticker}`);
      if (left === 0) this.lots.delete(o.ticker); else this.lots.set(o.ticker, { ...lot, qty: left });
    }
    o.cost += qty * price;
    o.filledQty += qty;
    o.avgPrice = money(o.cost / o.filledQty);
    o.status = o.filledQty >= o.qty ? "filled" : "partially_filled";
    if (o.status === "filled") o.filledAt = at;
    this.fills.push({ at, clientId: o.clientId, ticker: o.ticker, side: o.side, qty, price });
  }
}
