/** Shared vocabulary. Times are ISO-8601 UTC strings; session dates are US/Eastern YYYY-MM-DD. Percentages are 0-100. Trust and confidence are 0-1. */
export type Iso = string;
export type SessionDate = string;

export interface Session { date: SessionDate; open: Iso; close: Iso }

export interface Policy {
  capPct: number; entryPct: number; cashReservePct: number;
  stopLossPct: number; targetPct: number; maxHoldSessions: number;
  finalEntryCutoffMin: number; exitLeadMin: number; dailyLossPausePct: number;
  maxArticleAgeHours: number; maxGapPct: number; minPrice: number; minDailyValue: number; minConfidence: number;
  buyingPaused: boolean; closeAll: boolean; closeTickers: string[];
  bannedTickers: string[]; bannedSectors: string[]; guidance: string;
}

export interface Article {
  id: string; url: string; publisher: string; feed: string; kind: "company" | "filing" | "economic";
  headline: string; summary: string; tickers: string[]; publishedAt: Iso; fetchedAt: Iso;
  /** Same value for the same real-world event, whichever publisher carried it. */
  eventKey: string; linkOk: boolean | null;
}

export interface Signal {
  articleId: string; ticker: string; issuer: string; sector: string; direction: "up" | "down" | "none";
  confidence: number; reason: string; risk: string; eventType: string;
}

export type TradeStatus = "planned" | "buying" | "open" | "selling" | "closed" | "cancelled" | "rejected";
export type ExitReason = "rule-change" | "stop-loss" | "news-reversed" | "target" | "deadline" | "window-end" | "unexplained-position";

export interface Trade {
  id: string; ticker: string; issuer: string; sector: string; status: TradeStatus;
  articleIds: string[]; eventKey: string; publishers: string[];
  reason: string; risk: string; expectedEffect: string; confidence: number; trustAtEntry: number; sizePct: number;
  /** The one-stock limit in force when it was bought, so later rule changes never make it look like a breach. */
  capAtEntry?: number;
  decidedAt: Iso; entrySession: SessionDate; deadlineSession: SessionDate | null;
  buyOrderId: string; sellOrderIds: string[];
  qtyOrdered: number; qtyBought: number; qtyHeld: number; avgBuy: number | null; avgSell: number | null; boughtAt: Iso | null; closedAt: Iso | null;
  exitReason: ExitReason | null; exitNote: string | null; exitArticleId: string | null;
  realisedPnl: number; returnPct: number | null; spyAtEntry: number | null; spyAtExit: number | null;
  scoreChange: { publisher: string; before: number; after: number }[]; note: string | null;
  /** Stock splits while held. ratio 4 means four new shares for each old one. Quantities and prices above are always in today's shares. */
  splits?: { at: Iso; ratio: number }[];
}

export interface Decision { id: string; at: Iso; session: SessionDate; ticker: string | null; articleId: string | null; outcome: "bought" | "skipped" | "no-trade"; why: string }
export interface SourceScore { publisher: string; startGood: number; startTotal: number; wins: number; scored: number; trust: number; shadow: number; history: { at: Iso; tradeId: string; outcome: "win" | "loss" | "neutral"; weight: number; trust: number }[] }

export interface RuleChange {
  id: string; at: Iso; messageId: string; summary: string; before: Partial<Policy>; after: Partial<Policy>;
  /** When the email arrived, and when the change took effect if that was later (a scheduled start or end). */
  receivedAt?: Iso; effectiveAt?: Iso; phase?: "start" | "end";
}
export interface InboundEmail { id: string; messageId: string; from: string; fromName: string; subject: string; receivedAt: Iso; folder: string; body: string; authResults: string[] }
export interface EmailRecord { id: string; at: Iso; from: string; subject: string; verdict: "applied" | "scheduled" | "answered" | "clarify" | "ignored" | "unauthenticated"; why: string }
export interface Report { session: SessionDate; kind: "daily" | "final"; sentAt: Iso | null; subject: string; text: string; attempts: number }

export interface Account { equity: number; cash: number; lastEquity: number; number: string }
export interface Position { ticker: string; qty: number; avgPrice: number; price: number; value: number }
export interface BrokerOrder { id: string; clientId: string; ticker: string; side: "buy" | "sell"; qty: number; filledQty: number; avgPrice: number | null; status: "new" | "partially_filled" | "filled" | "canceled" | "expired" | "rejected"; submittedAt: Iso; filledAt: Iso | null }
export interface Quote { ticker: string; price: number; prevClose: number | null }
export interface Asset { ticker: string; name: string; tradable: boolean; exchange: string }
export interface Snapshot { at: Iso; equity: number; cash: number; spy: number | null }
export interface CostRow { at: Iso; category: "ai" | "hosting" | "data" | "email"; usd: number; detail: string }
export interface Family { id: number; name: string; sharePct: number }
