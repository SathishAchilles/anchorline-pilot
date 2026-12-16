import type { Freshness } from "../server/dashboard-types";
import type { ExitReason, Policy, TradeStatus } from "../core/types";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const MINUS = "−";

export const money = (n: number) => (Math.round(n * 100) < 0 ? MINUS : "") + usd.format(Math.abs(n));
/** +$12.30, −$4.00, $0.00. The sign is always text, so colour is never the only cue. */
export const signedMoney = (n: number) => (Math.round(n * 100) > 0 ? "+" : "") + money(n);
export const pct = (n: number, digits = 2) => (Number(n.toFixed(digits)) < 0 ? MINUS : "") + Math.abs(n).toFixed(digits) + "%";
export const signedPct = (n: number, digits = 2) => (Number(n.toFixed(digits)) > 0 ? "+" : "") + pct(n, digits);
export const tone = (n: number): "up" | "down" | "flat" => (Math.round(n * 100) > 0 ? "up" : Math.round(n * 100) < 0 ? "down" : "flat");
export const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

const ist = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", ...o });
const IST_DATE = ist({ day: "numeric", month: "short", year: "numeric" });
const IST_SHORT = ist({ day: "numeric", month: "short" });
const IST_TIME = ist({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const istDate = (iso: string) => IST_DATE.format(new Date(iso));
export const istTime = (iso: string) => `${IST_TIME.format(new Date(iso))} IST`;
export const istDateTime = (iso: string) => `${IST_DATE.format(new Date(iso))}, ${istTime(iso)}`;
export const istStamp = (iso: string) => `${IST_SHORT.format(new Date(iso))}, ${istTime(iso)}`;

/** A session date is a calendar date in New York. Format it without moving it through any time zone. */
const SESSION = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
export const sessionDate = (d: string) => SESSION.format(new Date(`${d}T12:00:00Z`)).replace(",", "");

/** Only plain web addresses become links. Anything else is shown as text. */
export function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

export const STALE_AFTER_MIN = 30;
export const ageMinutes = (f: Freshness, elapsedMs = 0) =>
  f.asOf === null ? null : Math.max(0, (Date.parse(f.checkedAt) + elapsedMs - Date.parse(f.asOf)) / 60_000);

export type Warning = "broker" | "old" | null;
/** `elapsedMs` lets a tab that was left open notice its figures have aged. */
export function staleness(f: Freshness, elapsedMs = 0): Warning {
  if (!f.brokerReachable) return "broker";
  const now = Date.parse(f.checkedAt) + elapsedMs;
  const open = elapsedMs === 0 ? f.marketOpen
    : (f.marketOpen && (!f.session || now < Date.parse(f.session.close))) || (!f.marketOpen && f.nextOpen !== null && now >= Date.parse(f.nextOpen));
  const age = ageMinutes(f, elapsedMs);
  return open && (age === null || age > STALE_AFTER_MIN) ? "old" : null;
}
export function duration(min: number) {
  const m = Math.floor(min);
  if (m < 60) return plural(m, "minute");
  const h = Math.floor(m / 60);
  return h < 48 ? `${plural(h, "hour")}${m % 60 ? ` ${m % 60} min` : ""}` : plural(Math.floor(h / 24), "day");
}

export const STATUS: Record<TradeStatus, string> = {
  planned: "Planned, not sent yet", buying: "Buying now", open: "Still held", selling: "Selling now",
  closed: "Sold", cancelled: "Cancelled, nothing bought", rejected: "Refused by the broker",
};
export const EXIT: Record<ExitReason, string> = {
  "rule-change": "A rule changed", "stop-loss": "Fell to the stop-loss", "news-reversed": "Later news reversed the reason",
  target: "Reached the target", deadline: "Reached the holding limit", "window-end": "The pilot window ended",
  "unexplained-position": "The position could not be matched to a trade",
};

const yesNo = (b: boolean) => (b ? "Yes" : "No");
const list = (a: string[]) => (a.length ? a.join(", ") : "None");
export const RULES: { [K in keyof Policy]: { label: string; show: (v: Policy[K]) => string } } = {
  buyingPaused: { label: "New buying paused", show: yesNo },
  closeAll: { label: "Sell everything", show: yesNo },
  closeTickers: { label: "Told to sell", show: list },
  bannedTickers: { label: "Companies not to buy", show: list },
  bannedSectors: { label: "Sectors not to buy", show: list },
  capPct: { label: "Most in one company", show: (v) => `${v}% of portfolio` },
  entryPct: { label: "Usual size of a purchase", show: (v) => `${v}% of portfolio` },
  cashReservePct: { label: "Cash always kept back", show: (v) => `${v}% of portfolio` },
  stopLossPct: { label: "Sell if it falls by", show: (v) => `${v}%` },
  targetPct: { label: "Sell if it rises by", show: (v) => `${v}%` },
  maxHoldSessions: { label: "Longest holding time", show: (v) => plural(v, "US session") },
  finalEntryCutoffMin: { label: "Last time to buy", show: (v) => `${v} min before the close` },
  exitLeadMin: { label: "Deadline sales start", show: (v) => `${v} min before the close` },
  dailyLossPausePct: { label: "Stop buying for the day after a loss of", show: (v) => `${v}%` },
  maxArticleAgeHours: { label: "Oldest news allowed", show: (v) => `${v} hours` },
  maxGapPct: { label: "Skip if the price already moved", show: (v) => `more than ${v}%` },
  minPrice: { label: "Lowest share price", show: (v) => money(v) },
  minDailyValue: { label: "Least traded per day, on average", show: (v) => money(v) },
  minConfidence: { label: "Lowest confidence to buy", show: (v) => `${Math.round(v * 100)}%` },
  guidance: { label: "Other guidance", show: (v) => v || "None" },
};
export const ruleKeys = Object.keys(RULES) as (keyof Policy)[];
export function showRule<K extends keyof Policy>(k: K, v: Policy[K] | undefined): string {
  return v === undefined ? "Not recorded" : RULES[k].show(v);
}

export const costTotal = (c: { ai: number | null; hosting: number | null; data: number | null; email: number | null }) => {
  const all = [c.ai, c.hosting, c.data, c.email];
  return all.some((x) => x === null) ? null : (all as number[]).reduce((a, b) => a + b, 0);
};
/** Daily costs can be fractions of a cent. Rounding those to $0.00 would look like nothing was spent. */
export const cost = (n: number | null) => (n === null ? "Not recorded" : n > 0 && n < 0.1 ? `$${n.toFixed(4)}` : usd.format(n));
