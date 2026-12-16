import type { Account, Asset, BrokerOrder, Policy, Position, Quote, Session, Signal, Trade } from "./types";
import { currentSession } from "./window";

/** Absorbs floating point noise so that "exactly at the limit" behaves as written. */
export const EPS = 1e-9;
/** A market order may fill this much worse than the quote and every limit must still hold. */
export const FILL_BUFFER = 1.01;
/** Below this trust a source's calls are only tracked, never bought. */
export const MIN_TRUST = 0.4;

export interface SizeBuyInput {
  signal: Signal; trades: Trade[]; positions: Position[]; account: Account; openOrders: BrokerOrder[];
  quote: Quote | null; asset: Asset | null; policy: Policy; trust: number;
  session: Session; now: Date; isFinalSession: boolean;
}
export type SizeBuyResult =
  | { ok: true; qty: number; notional: number; checks: string[] }
  /** temporary: the same signal may pass later, so it is worth trying again while the news is fresh. */
  | { ok: false; why: string; temporary: boolean; checks: string[] };
export interface CapTrimInput { trades: Trade[]; positions: Position[]; account: Account; policy: Policy; openOrders?: BrokerOrder[] }
export interface CapTrim { ticker: string; qty: number; why: string }

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number) => String(Number(n.toFixed(2)));
const up = (s: string) => s.trim().toUpperCase();

export function trustBand(trust: number): number {
  if (trust >= 0.7 - EPS) return 1;
  if (trust >= 0.5 - EPS) return 0.8;
  if (trust >= MIN_TRUST - EPS) return 0.4;
  return 0;
}

// ---- company identity -------------------------------------------------------

const SHARE_CLASSES: string[][] = [["GOOG", "GOOGL"], ["FOX", "FOXA"], ["NWS", "NWSA"], ["UA", "UAA"], ["LBTYA", "LBTYB", "LBTYK"], ["Z", "ZG"], ["HEI", "HEIA"], ["LEN", "LENB"]];
const LEGAL_WORDS = new Set(["the", "inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "limited", "plc", "common", "capital", "ordinary", "stock", "shares", "share"]);

function tickerKey(ticker: string): string {
  const t = up(ticker);
  const group = SHARE_CLASSES.find((g) => g.includes(t.replace(/[.\-/]/g, "")));
  return `t:${group ? group[0] : t.replace(/[.\-/][A-Z]$/, "")}`;
}
function nameKey(name: string): string | null {
  const words = name.toLowerCase().replace(/\bclass\s+[a-z]\b/g, " ").replace(/[.,']/g, "").split(/[^a-z0-9]+/).filter((w) => w && !LEGAL_WORDS.has(w));
  return words.length ? `n:${words.join(" ")}` : null;
}
function companyKeys(ticker: string, ...names: string[]): string[] {
  return [tickerKey(ticker), ...names.map(nameKey).filter((k): k is string => k !== null)];
}
function keysOfHeld(ticker: string, trades: Trade[]): string[] {
  return companyKeys(ticker, ...trades.filter((t) => up(t.ticker) === up(ticker)).map((t) => t.issuer));
}
const overlaps = (a: string[], b: string[]) => a.some((k) => b.includes(k));

// ---- bans -------------------------------------------------------------------

function sectorWords(sector: string): string[] {
  return sector.toLowerCase().replace(/health\s+care/g, "healthcare").split(/[^a-z0-9]+/)
    .map((w) => (w === "tech" ? "technology" : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w))
    .filter((w) => w && !["stock", "sector", "share", "company", "companie", "and", "the"].includes(w));
}
/** "Technology", "tech stocks" and "Information Technology" are one sector; "Biotechnology" is another. */
export function sameSector(a: string, b: string): boolean {
  const x = sectorWords(a), y = sectorWords(b);
  if (!x.length || !y.length) return false;
  return x.every((w) => y.includes(w)) || y.every((w) => x.includes(w));
}
/** Plain reason the current rules forbid holding this stock, or null. */
export function bannedWhy(policy: Policy, ticker: string, sector: string): string | null {
  if (policy.bannedTickers.some((t) => up(t) === up(ticker))) return `${up(ticker)} is on the banned list.`;
  const banned = policy.bannedSectors.find((s) => sameSector(s, sector));
  return banned ? `${up(ticker)} is in ${sector}, and ${banned} is a banned sector.` : null;
}

// ---- money already promised to unfilled buys ----------------------------------

interface Pending { ticker: string; qty: number; price: number | null }

function pendingBuys(i: Pick<SizeBuyInput, "trades" | "positions" | "openOrders" | "quote" | "account">): Pending[] {
  const tradeFor = (o: BrokerOrder) => i.trades.find((t) => t.buyOrderId !== "" && (t.buyOrderId === o.clientId || t.buyOrderId === o.id));
  const priceOf = (ticker: string, known: (number | null)[], trade?: Trade): number | null => {
    const planned = trade && trade.qtyOrdered > 0 && trade.sizePct > 0 ? ((trade.sizePct / 100) * i.account.equity) / trade.qtyOrdered : null;
    const prices = [...known, planned, i.positions.find((p) => up(p.ticker) === up(ticker))?.price, i.quote && up(i.quote.ticker) === up(ticker) ? i.quote.price : null];
    const usable = prices.filter((p): p is number => typeof p === "number" && Number.isFinite(p) && p > 0);
    return usable.length ? Math.max(...usable) : null;
  };
  const buys = i.openOrders.filter((o) => o.side === "buy" && o.qty > o.filledQty);
  const out: Pending[] = buys.map((o) => {
    const trade = tradeFor(o);
    return { ticker: o.ticker, qty: o.qty - o.filledQty, price: priceOf(o.ticker, [o.avgPrice], trade) };
  });
  // Buys recorded by us but not listed by the broker: about to be sent, uncertain, or filled a moment ago.
  const listed = new Set(i.openOrders.map(tradeFor).filter(Boolean).map((t) => t!.id));
  const unsynced = new Map<string, number>();
  for (const p of i.positions) {
    const known = i.trades.filter((t) => up(t.ticker) === up(p.ticker)).reduce((n, t) => n + t.qtyHeld, 0);
    unsynced.set(up(p.ticker), Math.max(0, p.qty - known));
  }
  for (const t of i.trades) {
    if ((t.status !== "planned" && t.status !== "buying") || listed.has(t.id)) continue;
    const missing = Math.max(0, t.qtyOrdered - t.qtyBought);
    const arrived = Math.min(missing, unsynced.get(up(t.ticker)) ?? 0);
    unsynced.set(up(t.ticker), (unsynced.get(up(t.ticker)) ?? 0) - arrived);
    if (missing > arrived) out.push({ ticker: t.ticker, qty: missing - arrived, price: priceOf(t.ticker, [t.avgBuy], t) });
  }
  return out;
}

// ---- sizing -------------------------------------------------------------------

export function sizeBuy(i: SizeBuyInput): SizeBuyResult {
  const { signal, policy, account, quote, asset, session } = i;
  const ticker = up(signal.ticker);
  const checks: string[] = [];
  const no = (why: string, temporary: boolean): SizeBuyResult => ({ ok: false, why, temporary, checks });

  if (signal.direction !== "up") return no("The news is not positive, and the pilot never sells short.", false);
  if (policy.closeAll) return no("The current rules say to close everything, so nothing new is bought.", true);
  if (policy.buyingPaused) return no("Buying is paused by the current rules.", true);
  if (policy.closeTickers.some((t) => up(t) === ticker)) return no(`The current rules say to close ${ticker}.`, false);
  const banned = bannedWhy(policy, ticker, signal.sector);
  if (banned) return no(banned, false);
  if (policy.bannedSectors.length && !sectorWords(signal.sector).length) return no(`The sector of ${ticker} is unknown while some sectors are banned.`, false);
  checks.push("Allowed by the current rules");

  const { state, minutesToClose: left } = currentSession([session], i.now);
  if (state !== "open") return no("The market is not open.", !i.isFinalSession || i.now.getTime() < Date.parse(session.open));
  if (i.isFinalSession && left <= policy.finalEntryCutoffMin) return no(`It is the last session and only ${left} minutes remain; the last buy is ${policy.finalEntryCutoffMin} minutes before the close.`, false);
  if (policy.maxHoldSessions <= 1 && left <= policy.finalEntryCutoffMin) return no(`Positions must be sold the same day and only ${left} minutes remain.`, true);
  if (left <= policy.exitLeadMin) return no(`Only ${left} minutes remain before the close.`, true);
  checks.push(`${left} minutes to the close`);

  if (!asset || up(asset.ticker) !== ticker) return no(`The broker does not list ${ticker}.`, false);
  if (!asset.tradable) return no(`${ticker} cannot be traded at the broker right now.`, false);
  if (!quote || up(quote.ticker) !== ticker || !Number.isFinite(quote.price) || quote.price <= 0) return no(`There is no usable price for ${ticker}.`, true);
  const price = quote.price;
  if (price < policy.minPrice - EPS) return no(`${ticker} costs ${usd(price)}, below the ${usd(policy.minPrice)} minimum.`, false);
  if (quote.prevClose === null || !(quote.prevClose > 0)) return no(`The last close of ${ticker} is unknown, so today's move cannot be checked.`, true);
  const gap = (price / quote.prevClose - 1) * 100;
  if (!(Math.abs(gap) <= policy.maxGapPct + EPS)) return no(`${ticker} has already moved ${gap.toFixed(1)}% since the last close, more than the ${num(policy.maxGapPct)}% limit.`, false);
  checks.push(`Tradable at ${usd(price)}, ${gap.toFixed(1)}% from the last close`);

  if (!Number.isFinite(account.equity) || account.equity <= 0 || !Number.isFinite(account.cash)) return no("The account value could not be read.", true);
  if (account.lastEquity > 0) {
    const day = (account.equity / account.lastEquity - 1) * 100;
    if (day <= -policy.dailyLossPausePct + EPS) return no(`The account is down ${Math.abs(day).toFixed(1)}% today, so buying is paused.`, true);
    checks.push(`Account is ${day.toFixed(1)}% on the day`);
  }

  const band = trustBand(i.trust);
  if (!(band > 0)) return no(`Source trust is ${i.trust.toFixed(2)}, below the ${MIN_TRUST.toFixed(2)} needed to buy.`, false);
  checks.push(`Source trust ${i.trust.toFixed(2)} allows ${band * 100}% of the normal size`);

  if (i.openOrders.some((o) => o.side === "sell" && up(o.ticker) === ticker)) return no(`A sale of ${ticker} is still open.`, true);
  const today = session.date;
  // Added shares share the first buy's deadline, so adding on that day would only buy to sell again.
  if (i.trades.some((t) => up(t.ticker) === ticker && t.qtyHeld > 0 && t.deadlineSession !== null && t.deadlineSession <= today)) return no(`The existing ${ticker} holding must be sold today.`, true);

  const pending = pendingBuys(i);
  const unpriced = pending.find((p) => p.price === null);
  if (unpriced) return no(`The cost of the waiting ${unpriced.ticker} buy is unknown, so free cash cannot be worked out.`, true);
  const cost = (list: Pending[]) => list.reduce((n, p) => n + p.qty * p.price! * FILL_BUFFER, 0);

  const mine = companyKeys(ticker, signal.issuer, asset.name);
  const same = (t: string) => overlaps(mine, keysOfHeld(t, i.trades));
  const held = i.positions.filter((p) => same(p.ticker)).reduce((n, p) => n + Math.max(0, p.value, p.qty * p.price), 0);
  const waiting = cost(pending.filter((p) => same(p.ticker)));
  const capRoom = (policy.capPct / 100) * account.equity - held - waiting;
  const cashRoom = account.cash - cost(pending) - (policy.cashReservePct / 100) * account.equity;
  const target = (policy.entryPct / 100) * band * account.equity;
  if (capRoom <= 0) return no(`${signal.issuer || ticker} is already at the ${num(policy.capPct)}% limit for one company, counting waiting orders.`, true);
  if (cashRoom <= 0) return no("No cash is free after waiting orders and the cash reserve.", true);

  const perShare = price * FILL_BUFFER;
  const bySize = Math.floor(target / price + EPS);
  const qty = Math.min(bySize, Math.floor(capRoom / perShare + EPS), Math.floor(cashRoom / perShare + EPS));
  if (qty < 1) {
    return bySize < 1
      ? no(`One share of ${ticker} costs ${usd(price)}, more than the ${usd(target)} planned.`, false)
      : no(`The room left (${usd(Math.min(capRoom, cashRoom))}) does not cover one share of ${ticker}.`, true);
  }
  checks.push(`Company total stays within ${num(policy.capPct)}% even if the fill is 1% worse`, `Paid from cash, keeping ${num(policy.cashReservePct)}% in reserve`);
  return { ok: true, qty, notional: qty * price, checks };
}

/** Sales that bring every company back to or below the cap. Shares already being sold are not counted again. */
export function capTrims({ trades, positions, account, policy, openOrders = [] }: CapTrimInput): CapTrim[] {
  if (!Number.isFinite(account.equity) || account.equity <= 0) return [];
  const cap = (policy.capPct / 100) * account.equity;
  const rows = positions.map((p) => {
    const selling = openOrders.filter((o) => o.side === "sell" && up(o.ticker) === up(p.ticker)).reduce((n, o) => n + o.qty - o.filledQty, 0);
    return { ticker: up(p.ticker), price: p.price, qty: Math.max(0, p.qty - selling), keys: keysOfHeld(p.ticker, trades) };
  }).filter((r) => r.qty > 0 && r.price > 0);

  const groups: (typeof rows)[] = [];
  for (const row of rows) {
    const linked = groups.filter((g) => g.some((r) => overlaps(r.keys, row.keys)));
    for (const g of linked) groups.splice(groups.indexOf(g), 1);
    groups.push([...linked.flat(), row]);
  }
  const out: CapTrim[] = [];
  for (const group of groups) {
    const total = group.reduce((n, r) => n + r.qty * r.price, 0);
    let over = total - cap;
    for (const r of [...group].sort((a, b) => b.qty * b.price - a.qty * a.price || a.ticker.localeCompare(b.ticker))) {
      if (over <= 1e-6) break;
      const qty = Math.min(r.qty, Math.ceil(over / r.price - EPS));
      over -= qty * r.price;
      out.push({ ticker: r.ticker, qty, why: `${group.map((g) => g.ticker).join(" and ")} reached ${((total / account.equity) * 100).toFixed(2)}% of the account, above the ${num(policy.capPct)}% limit.` });
    }
  }
  return out;
}
