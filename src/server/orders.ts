import { BrokerRejected, BrokerUncertain, type Broker } from "../core/ports";
import type { BrokerOrder, ExitReason, Trade } from "../core/types";
import type { Store } from "./store";

const LIVE = new Set(["new", "partially_filled"]);
const STUCK_MS = 10 * 60_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
export type Alert = (key: string, text: string) => Promise<void>;

/** The intent is stored before the broker is called, so a crash at any point is recoverable from the fixed client id. */
export async function placeBuy(store: Store, broker: Broker, trade: Trade, alert: Alert): Promise<Trade> {
  const t: Trade = { ...trade, status: "buying" };
  await store.put("trade", t.id, t);
  try { await broker.submit({ clientId: t.buyOrderId, ticker: t.ticker, side: "buy", qty: t.qtyOrdered }); }
  catch (e) {
    if (e instanceof BrokerRejected && (e as { status?: number }).status === 429) await alert(`busy-${t.buyOrderId}`, `The broker was too busy to take the ${t.ticker} buy; checking by order id.`);
    else if (e instanceof BrokerRejected) { t.status = "rejected"; t.note = `Broker refused the buy: ${e.message}`; await store.put("trade", t.id, t); }
    else if (e instanceof BrokerUncertain) await alert(`uncertain-${t.buyOrderId}`, `No clear answer from the broker for buying ${t.ticker}; checking by order id.`);
    else throw e;
  }
  return t;
}

export async function placeSell(store: Store, broker: Broker, trade: Trade, qty: number, exit: { reason: ExitReason; note: string; articleId?: string | null } | null, alert: Alert): Promise<Trade> {
  const clientId = `${trade.id}-s${trade.sellOrderIds.length + 1}`;
  const t: Trade = { ...trade, sellOrderIds: [...trade.sellOrderIds, clientId] };
  if (exit) { t.status = "selling"; t.exitReason = exit.reason; t.exitNote = exit.note; t.exitArticleId = exit.articleId ?? null; }
  await store.put("trade", t.id, t);
  try { await broker.submit({ clientId, ticker: t.ticker, side: "sell", qty }); }
  catch (e) {
    if (e instanceof BrokerRejected || e instanceof BrokerUncertain) await alert(`sell-${clientId}`, `Selling ${t.ticker} has not been confirmed (${e.message}). It will be retried.`);
    else throw e;
  }
  return t;
}

/** Rebuilds a trade's quantities and profit from the broker's own order records. Safe to repeat. */
export async function syncTrade(store: Store, broker: Broker, trade: Trade, now: Date, spy: number | null): Promise<Trade> {
  const t: Trade = { ...trade };
  const buy = await broker.orderByClientId(t.buyOrderId);
  if (!buy) {
    if (t.exitReason !== "unexplained-position") { t.status = "cancelled"; t.note = "The buy never reached the broker."; await store.put("trade", t.id, t); return t; }
  } else {
    await store.put("order", buy.clientId, buy);
    if (buy.status === "partially_filled" && now.getTime() - Date.parse(buy.submittedAt) > STUCK_MS) await broker.cancel(buy.id);
    t.qtyBought = buy.filledQty; t.avgBuy = buy.avgPrice; t.boughtAt = buy.filledAt ?? t.boughtAt;
    if (buy.filledQty > 0 && t.spyAtEntry === null) t.spyAtEntry = spy;
    if (buy.filledQty === 0) {
      if (!LIVE.has(buy.status)) { t.status = buy.status === "rejected" ? "rejected" : "cancelled"; t.note = `Buy order ${buy.status} with nothing filled.`; }
      await store.put("trade", t.id, t); return t;
    }
  }
  const sells: BrokerOrder[] = [];
  for (const id of t.sellOrderIds) { const o = await broker.orderByClientId(id); if (o) { sells.push(o); await store.put("order", id, o); } }
  const sold = sells.reduce((n, o) => n + o.filledQty, 0);
  const proceeds = sells.reduce((n, o) => n + o.filledQty * (o.avgPrice ?? 0), 0);
  t.qtyHeld = Math.max(0, t.qtyBought - sold);
  t.avgSell = sold > 0 ? proceeds / sold : null;
  t.realisedPnl = r2(proceeds - sold * (t.avgBuy ?? 0));
  const buyLive = !!buy && LIVE.has(buy.status);
  if (t.qtyHeld === 0 && sold > 0 && !buyLive) {
    t.status = "closed"; t.closedAt = sells.map((o) => o.filledAt).filter(Boolean).sort().at(-1) ?? now.toISOString();
    t.returnPct = t.avgBuy ? r2((t.realisedPnl / (t.avgBuy * t.qtyBought)) * 100) : null; t.spyAtExit ??= spy;
  } else t.status = sells.some((o) => LIVE.has(o.status)) ? "selling" : "open";
  await store.put("trade", t.id, t);
  return t;
}
