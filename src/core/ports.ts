import type { Account, Article, Asset, BrokerOrder, InboundEmail, Iso, Policy, Position, Quote, Session, SessionDate, Signal, Trade } from "./types";
import type { When } from "./schedule";

export interface Clock { now(): Date }

export class BrokerUncertain extends Error {}   // the request may or may not have reached the broker
export class BrokerRejected extends Error {}    // the broker definitely refused it

export interface Broker {
  account(): Promise<Account>;
  positions(): Promise<Position[]>;
  sessions(from: SessionDate, to: SessionDate): Promise<Session[]>;
  quotes(tickers: string[]): Promise<Map<string, Quote>>;
  asset(ticker: string): Promise<Asset | null>;
  /** Average dollars traded per day over about two weeks, across all exchanges. null when unknown. */
  dailyValue(ticker: string): Promise<number | null>;
  /** Market day order. Must throw BrokerUncertain on timeout/5xx and never retry a submit itself. */
  submit(o: { clientId: string; ticker: string; side: "buy" | "sell"; qty: number }): Promise<BrokerOrder>;
  /** null means the broker has definitely never seen this id. */
  orderByClientId(clientId: string): Promise<BrokerOrder | null>;
  openOrders(): Promise<BrokerOrder[]>;
  cancel(orderId: string): Promise<void>;
}

export interface NewsResult { articles: Article[]; failures: { feed: string; error: string }[] }
export interface News { fetch(since: Iso): Promise<NewsResult>; checkLink(url: string): Promise<boolean | null> }

export type MailIntent =
  | {
    kind: "change"; changes: Partial<Policy>; summary: string; unsupported: string[];
    /** When the change starts and ends; null for "now" and "until changed again". */
    start?: When | null; end?: When | null;
    /** Pending changes to call off: field names, or "all". */
    cancel?: string[];
  }
  | { kind: "clarify"; question: string } | { kind: "question"; answer: string } | { kind: "other"; summary: string };

export interface Analyst {
  assess(articles: Article[], policy: Policy): Promise<{ signals: Signal[]; usd: number }>;
  reviewHolding(trade: Trade, article: Article): Promise<{ exit: boolean; why: string; usd: number }>;
  readEmail(subject: string, newText: string, policy: Policy, receivedAt: Iso): Promise<{ intent: MailIntent; usd: number }>;
}

export interface Mailbox {
  fetchNew(sinceIso: Iso): Promise<InboundEmail[]>;
  send(m: { to: string; subject: string; text: string; html?: string; inReplyTo?: string; key: string }): Promise<void>;
}
