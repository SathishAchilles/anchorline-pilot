import type { Policy } from "./types";

export interface AppliedChange {
  policy: Policy;
  /** Only the fields that really changed. */
  before: Partial<Policy>; after: Partial<Policy>;
  /** Plain sentences for the confirmation email: everything not followed exactly as asked. */
  refused: string[];
}
interface NumberRule { label: string; min: number; max: number; whole?: boolean; minWhy: string; maxWhy: string }

const NUMBERS: Record<string, NumberRule> = {
  capPct: { label: "The limit for one stock", min: 0, max: 100, minWhy: "it cannot be negative", maxWhy: "more would need borrowed money, which is never allowed" },
  entryPct: { label: "The normal buy size", min: 0.1, max: 100, minWhy: "smaller buys are not useful; to stop buying, ask to pause buying", maxWhy: "more would need borrowed money, which is never allowed" },
  cashReservePct: { label: "The cash reserve", min: 0, max: 100, minWhy: "cash can never go below zero", maxWhy: "it is a share of the account" },
  stopLossPct: { label: "The stop-loss", min: 0.1, max: 100, minWhy: "a tighter stop would sell on ordinary price noise", maxWhy: "a stock cannot fall further than that" },
  targetPct: { label: "The profit target", min: 0.1, max: 1000, minWhy: "a tighter target would sell on ordinary price noise", maxWhy: "it is the highest value supported" },
  maxHoldSessions: { label: "The holding limit in trading days", min: 1, max: 250, whole: true, minWhy: "the buy day itself is day 1", maxWhy: "it is the highest value supported" },
  finalEntryCutoffMin: { label: "The last-session buying cutoff in minutes", min: 0, max: 390, minWhy: "it cannot be negative", maxWhy: "a session is 390 minutes long" },
  exitLeadMin: { label: "The selling lead time in minutes", min: 5, max: 390, minWhy: "sales need time to fill before the close", maxWhy: "a session is 390 minutes long" },
  dailyLossPausePct: { label: "The daily loss that pauses buying", min: 0.1, max: 100, minWhy: "a tighter limit would pause buying on ordinary price noise", maxWhy: "the account cannot lose more than that" },
  maxArticleAgeHours: { label: "The news age limit in hours", min: 1, max: 168, minWhy: "news is collected at intervals", maxWhy: "older news is not a fresh event" },
  maxGapPct: { label: "The largest price move before buying", min: 0.1, max: 100, minWhy: "almost every stock moves more than that", maxWhy: "it is the highest value supported" },
  minDailyValue: { label: "The least average daily trading value", min: 0, max: 1_000_000_000_000, minWhy: "it cannot be negative", maxWhy: "it is the highest value supported" },
  minPrice: { label: "The lowest share price", min: 0, max: 1_000_000, minWhy: "it cannot be negative", maxWhy: "it is the highest value supported" },
};
const FLAGS: Record<string, string> = { buyingPaused: "Pausing buying", closeAll: "Closing everything" };
const LISTS: Record<string, string> = { closeTickers: "The list of stocks to close", bannedTickers: "The list of banned stocks", bannedSectors: "The list of banned sectors" };
const MAX_GUIDANCE = 2000;

/** Never a policy field, so there is nothing to switch on; these only make the refusal readable. */
function unsupported(key: string): string {
  if (/margin|leverage|borrow/i.test(key)) return "Borrowing money to trade is never allowed in this pilot.";
  if (/short/i.test(key)) return "Short selling is never allowed in this pilot.";
  if (/live|real/i.test(key)) return "Trading with real money is never allowed in this pilot.";
  return `"${key.slice(0, 40)}" is not a rule this pilot can change.`;
}

/** Applies a verified change from the investment head. Lists replace the old list. `now` is accepted for callers' uniformity; no rule depends on it. */
export function applyChange(policy: Policy, changes: Partial<Policy>, _now: Date): AppliedChange {
  const refused: string[] = [];
  const next: Record<string, unknown> = { ...policy };

  for (const [key, value] of Object.entries(changes as Record<string, unknown>)) {
    if (value === undefined) continue;
    const number = Object.hasOwn(NUMBERS, key) ? NUMBERS[key] : undefined;
    if (number) {
      if (typeof value !== "number" || !Number.isFinite(value)) { refused.push(`${number.label} was not changed because the new value is not a number.`); continue; }
      let v = value;
      if (number.whole && !Number.isInteger(v)) { v = Math.floor(v); if (v >= number.min) refused.push(`${number.label} must be a whole number, so ${value} was set to ${v}.`); }
      if (v < number.min) { refused.push(`${number.label} was set to ${number.min}, not ${value}: ${number.minWhy}.`); v = number.min; }
      if (v > number.max) { refused.push(`${number.label} was set to ${number.max}, not ${value}: ${number.maxWhy}.`); v = number.max; }
      next[key] = v;
    } else if (key === "minConfidence") {
      if (typeof value === "number" && value >= 0 && value <= 1) next[key] = value;
      else refused.push("The confidence needed to buy was not changed: it must be between 0 and 1.");
    } else if (Object.hasOwn(FLAGS, key)) {
      if (typeof value === "boolean") next[key] = value;
      else refused.push(`${FLAGS[key]} was not changed because the request was not a clear yes or no.`);
    } else if (Object.hasOwn(LISTS, key)) {
      if (!Array.isArray(value)) { refused.push(`${LISTS[key]} was not changed because no list was given.`); continue; }
      const items = new Set<string>();
      for (const raw of value as unknown[]) {
        const text = typeof raw === "string" ? raw.trim() : "";
        const item = key === "bannedSectors" ? text : text.toUpperCase();
        const valid = key === "bannedSectors" ? /[a-z]/i.test(item) && item.length <= 60 : /^[A-Z]{1,6}([.\-/][A-Z]{1,2})?$/.test(item);
        if (valid) items.add(item);
        else refused.push(`"${String(raw).slice(0, 40)}" was left out of ${LISTS[key]!.toLowerCase()} because it is not a ${key === "bannedSectors" ? "sector name" : "stock symbol"}.`);
      }
      // A list made only of mistakes must not wipe out the existing one.
      if (items.size || value.length === 0) next[key] = [...items];
    } else if (key === "guidance") {
      if (typeof value !== "string") { refused.push("The guidance was not changed because it is not text."); continue; }
      if (value.trim().length > MAX_GUIDANCE) refused.push(`Only the first ${MAX_GUIDANCE} characters of the guidance were kept.`);
      next[key] = value.trim().slice(0, MAX_GUIDANCE);
    } else refused.push(unsupported(key));
  }

  const result = next as unknown as Policy;
  if (changes.entryPct !== undefined && result.entryPct !== policy.entryPct && result.entryPct > result.capPct) {
    refused.push(`The normal buy size was set to ${result.capPct}%, not ${result.entryPct}%: it cannot be above the limit for one stock.`);
    result.entryPct = result.capPct;
  }
  const changed = (Object.keys(policy) as (keyof Policy)[]).filter((k) => JSON.stringify(policy[k]) !== JSON.stringify(result[k]));
  const pick = (p: Policy) => Object.fromEntries(changed.map((k) => [k, p[k]])) as Partial<Policy>;
  return { policy: result, before: pick(policy), after: pick(result), refused };
}
