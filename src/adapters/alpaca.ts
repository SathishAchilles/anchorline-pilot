import { z } from "zod";
import { BrokerRejected, BrokerUncertain, type Broker } from "../core/ports";
import type { BrokerOrder, Quote } from "../core/types";
import { messageOf, sleep, type Fetch } from "./http";
import { newYorkDate, newYorkToIso } from "./time";

/** Alpaca refused the request. `status` and `code` let callers tell a 429 or a wash trade from other refusals. */
export class AlpacaRejected extends BrokerRejected {
  constructor(message: string, readonly status: number, readonly code: number | null) { super(message); }
}
/** The key or secret is wrong, so nothing will work until it is fixed. */
export class AlpacaAuthError extends AlpacaRejected {}
export class AlpacaUncertain extends BrokerUncertain {
  constructor(message: string, readonly status: number | null) { super(message); }
}

export interface AlpacaOptions {
  tradingUrl: string; dataUrl: string; key: string; secret: string;
  fetch?: Fetch; timeoutMs?: number; retryDelayMs?: number; readRetries?: number;
}

const LOCAL = ["localhost", "127.0.0.1"];

/** Keys are only ever sent to these hosts, and the live trading host is not one of them. */
function checkedBase(raw: string, allowed: string[], what: string): string {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error(`${what} is not a valid URL`); }
  const local = LOCAL.includes(url.hostname);
  const remote = allowed.includes(url.hostname) && url.protocol === "https:" && url.port === "";
  if (!(remote || (local && /^https?:$/.test(url.protocol))) || url.username || url.password) {
    throw new Error(`${what} must be ${allowed.join(" or ")} over https, or a local fake. Refusing to use ${url.host}`);
  }
  return url.origin + url.pathname.replace(/\/+$/, "").replace(/\/v2$/, "");
}

const num = z.union([z.number(), z.string().trim().min(1)]).transform(Number).refine(Number.isFinite, "not a number");
const numOrNull = num.nullish().transform((v) => v ?? null);

const OrderShape = z.object({
  id: z.string(), client_order_id: z.string(), symbol: z.string(), side: z.enum(["buy", "sell"]),
  qty: num, filled_qty: num, filled_avg_price: numOrNull, status: z.string(),
  submitted_at: z.string().nullish(), created_at: z.string().nullish(), filled_at: z.string().nullish(),
});
const AccountShape = z.object({ equity: num, cash: num, last_equity: num, account_number: z.string() });
const PositionShape = z.object({ symbol: z.string(), qty: num, avg_entry_price: num, current_price: numOrNull, market_value: numOrNull });
const CalendarShape = z.object({ date: z.string(), open: z.string(), close: z.string() });
const AssetShape = z.object({ symbol: z.string(), name: z.string().nullish(), tradable: z.boolean(), status: z.string(), exchange: z.string().nullish(), class: z.string().nullish() });
const Bar = z.object({ c: z.number(), t: z.string() }).nullish();
const SnapshotShape = z.object({ latestTrade: z.object({ p: z.number(), t: z.string() }).nullish(), minuteBar: Bar, dailyBar: Bar, prevDailyBar: Bar });

/**
 * Only states that can never fill again map to a finished status. Everything else (pending_cancel, accepted,
 * held, done_for_day, anything new) stays open, so "canceled" always means the cancel really happened.
 */
function statusOf(raw: string, qty: number, filled: number): BrokerOrder["status"] {
  if (raw === "filled" || raw === "canceled" || raw === "expired" || raw === "rejected") return raw;
  if (raw === "replaced") return "canceled";
  if (raw === "calculated" && filled >= qty) return "filled";
  return filled > 0 ? "partially_filled" : "new";
}

function toOrder(raw: unknown): BrokerOrder {
  const o = OrderShape.parse(raw);
  return {
    id: o.id, clientId: o.client_order_id, ticker: o.symbol, side: o.side, qty: o.qty, filledQty: o.filled_qty,
    avgPrice: o.filled_avg_price, status: statusOf(o.status, o.qty, o.filled_qty),
    submittedAt: o.submitted_at ?? o.created_at ?? "", filledAt: o.filled_at ?? null,
  };
}

const SYMBOL = /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/;
const MAX_OPEN = 500;

/** Pulls price and previous close out of a snapshot, or null when there is no price. */
function toQuote(ticker: string, raw: unknown): Quote | null {
  const parsed = SnapshotShape.safeParse(raw);
  if (!parsed.success) return null;
  const { latestTrade, minuteBar, dailyBar, prevDailyBar } = parsed.data;
  const price = latestTrade?.p ?? minuteBar?.c ?? dailyBar?.c;
  if (!price || price <= 0) return null;
  // Before today's first regular trade, dailyBar is still yesterday's bar, so yesterday's close is in dailyBar.
  const pricedAt = latestTrade?.t ?? minuteBar?.t;
  const barIsOld = !!dailyBar && !!pricedAt && newYorkDate(pricedAt) > newYorkDate(dailyBar.t);
  return { ticker, price, prevClose: (barIsOld ? dailyBar.c : prevDailyBar?.c) ?? null };
}

export function createAlpaca(opts: AlpacaOptions): Broker {
  const trading = checkedBase(opts.tradingUrl, ["paper-api.alpaca.markets"], "The trading URL");
  const data = checkedBase(opts.dataUrl, ["data.alpaca.markets"], "The market data URL");
  if (!opts.key || !opts.secret) throw new Error("The Alpaca key and secret are required");
  const http = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const headers = { "APCA-API-KEY-ID": opts.key, "APCA-API-SECRET-KEY": opts.secret, accept: "application/json" };

  /** One request, no retry. Redirects are never followed, so the keys cannot leave the checked host. */
  async function once(method: string, url: string, body?: unknown): Promise<unknown> {
    let status: number, text: string;
    try {
      const res = await http(url, {
        method, redirect: "manual", signal: AbortSignal.timeout(timeoutMs),
        headers: body ? { ...headers, "content-type": "application/json" } : headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      throw new AlpacaUncertain(`No answer from Alpaca: ${messageOf(e)}`, null);
    }
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* handled by status below */ }
    if (status >= 200 && status < 300) {
      if (text && json === null) throw new AlpacaUncertain("Alpaca sent an unreadable answer", status);
      return json;
    }
    const err = z.object({ code: z.number().optional(), message: z.string().optional() }).safeParse(json);
    const said = (err.success && err.data.message) || "no detail given";
    const code = (err.success && err.data.code) || null;
    if (status === 401) throw new AlpacaAuthError(`Alpaca refused the API key (401): ${said}`, status, code);
    if (status >= 400 && status < 500 && status !== 408) throw new AlpacaRejected(`Alpaca refused the request (${status}): ${said}`, status, code);
    throw new AlpacaUncertain(`Alpaca answered ${status}: ${said}`, status);
  }

  async function read(url: string): Promise<unknown> {
    const retries = opts.readRetries ?? 2;
    for (let attempt = 0; ; attempt++) {
      try { return await once("GET", url); } catch (e) {
        const temporary = e instanceof AlpacaUncertain || (e instanceof AlpacaRejected && e.status === 429);
        if (!temporary || attempt >= retries) throw e;
        await sleep((opts.retryDelayMs ?? 400) * 2 ** attempt);
      }
    }
  }

  /** null only for a real 404. */
  async function readOrNull(url: string): Promise<unknown> {
    try { return await read(url); } catch (e) {
      if (e instanceof AlpacaRejected && e.status === 404) return null;
      throw e;
    }
  }

  async function orderByClientId(clientId: string): Promise<BrokerOrder | null> {
    const raw = await readOrNull(`${trading}/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientId)}`);
    if (raw === null) return null;
    return toOrder(raw);
  }

  /** Alpaca fails the whole batch with a 400 for one bad symbol, so a refused batch is halved until it is isolated. */
  async function snapshots(tickers: string[], into: Map<string, Quote>): Promise<void> {
    if (!tickers.length) return;
    let raw: unknown;
    try {
      raw = await read(`${data}/v2/stocks/snapshots?feed=iex&symbols=${encodeURIComponent(tickers.join(","))}`);
    } catch (e) {
      if (!(e instanceof AlpacaRejected) || (e.status !== 400 && e.status !== 404 && e.status !== 422)) throw e;
      if (tickers.length === 1) return;
      const mid = Math.ceil(tickers.length / 2);
      await snapshots(tickers.slice(0, mid), into);
      await snapshots(tickers.slice(mid), into);
      return;
    }
    const bySymbol = z.record(z.string(), z.unknown()).parse(raw ?? {});
    for (const t of tickers) {
      const q = toQuote(t, bySymbol[t]);
      if (q) into.set(t, q);
    }
  }

  return {
    async account() {
      const a = AccountShape.parse(await read(`${trading}/v2/account`));
      return { equity: a.equity, cash: a.cash, lastEquity: a.last_equity, number: a.account_number };
    },

    async positions() {
      return z.array(PositionShape).parse(await read(`${trading}/v2/positions`)).map((p) => {
        const price = p.current_price ?? p.avg_entry_price;
        return { ticker: p.symbol, qty: p.qty, avgPrice: p.avg_entry_price, price, value: p.market_value ?? p.qty * price };
      });
    },

    async dailyValue(ticker) {
      if (!SYMBOL.test(ticker)) return null;
      // The free plan allows all-exchange data once it is 15 minutes old.
      const at = (ms: number) => encodeURIComponent(new Date(Date.now() - ms).toISOString());
      const raw = await readOrNull(`${data}/v2/stocks/${encodeURIComponent(ticker)}/bars?timeframe=1Day&feed=sip&adjustment=raw&limit=20&start=${at(15 * 86_400_000)}&end=${at(20 * 60_000)}`);
      const bars = z.object({ bars: z.array(z.object({ c: z.number(), v: z.number() })).nullish() }).parse(raw ?? {}).bars ?? [];
      return bars.length ? bars.reduce((n, b) => n + b.c * b.v, 0) / bars.length : null;
    },

    async sessions(from, to) {
      const days = z.array(CalendarShape).parse(await read(`${trading}/v2/calendar?start=${from}&end=${to}`));
      return days.filter((d) => d.date >= from && d.date <= to)
        .map((d) => ({ date: d.date, open: newYorkToIso(d.date, d.open), close: newYorkToIso(d.date, d.close) }));
    },

    async quotes(tickers) {
      const wanted = [...new Set(tickers)].filter((t) => SYMBOL.test(t));
      const found = new Map<string, Quote>();
      for (let i = 0; i < wanted.length; i += 100) await snapshots(wanted.slice(i, i + 100), found);
      return found;
    },

    async asset(ticker) {
      if (!SYMBOL.test(ticker)) return null;
      const raw = await readOrNull(`${trading}/v2/assets/${encodeURIComponent(ticker)}`);
      if (raw === null) return null;
      const a = AssetShape.parse(raw);
      const stock = !a.class || a.class === "us_equity";
      return { ticker: a.symbol, name: a.name ?? a.symbol, tradable: a.tradable && a.status === "active" && stock, exchange: a.exchange ?? "" };
    },

    async submit(o) {
      if (!Number.isSafeInteger(o.qty) || o.qty <= 0) throw new BrokerRejected(`Only whole shares can be ordered, not ${o.qty}`);
      if (!o.clientId || o.clientId.length > 128) throw new BrokerRejected("The client order id must have 1 to 128 characters");
      let raw: unknown;
      try {
        raw = await once("POST", `${trading}/v2/orders`, {
          symbol: o.ticker, side: o.side, qty: String(o.qty), type: "market", time_in_force: "day", client_order_id: o.clientId,
        });
      } catch (e) {
        if (!(e instanceof AlpacaRejected) || e.status !== 422) throw e;
        // The docs do not fix the wording for a reused id, so ask the broker instead of reading the message.
        let existing: BrokerOrder | null;
        try { existing = await orderByClientId(o.clientId); } catch (lookup) {
          throw new AlpacaUncertain(`${e.message}; looking up the id also failed: ${messageOf(lookup)}`, 422);
        }
        if (!existing) throw e;
        if (existing.ticker !== o.ticker || existing.side !== o.side || existing.qty !== o.qty) {
          throw new AlpacaRejected(`Order id ${o.clientId} already belongs to a different order`, 422, e.code);
        }
        return existing;
      }
      try { return toOrder(raw); } catch {
        throw new AlpacaUncertain("Alpaca accepted the request but its answer was not a usable order", 200);
      }
    },

    orderByClientId,

    async openOrders() {
      const list = z.array(z.unknown()).parse(await read(`${trading}/v2/orders?status=open&limit=${MAX_OPEN}&nested=false`));
      if (list.length >= MAX_OPEN) throw new Error(`${MAX_OPEN} or more open orders: the list would be incomplete`);
      return list.map(toOrder);
    },

    /** Resolving means the cancel was requested. Read the order again to learn whether it filled first. */
    async cancel(orderId) {
      await once("DELETE", `${trading}/v2/orders/${encodeURIComponent(orderId)}`);
    },
  };
}
