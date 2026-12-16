import type { Iso, SourceScore, Trade } from "./types";
import { EPS } from "./risk";

export type Outcome = "win" | "loss" | "neutral";
/** Results within this many points of SPY say nothing about the source. */
export const NEUTRAL_BAND_PCT = 0.5;
/** These sales were forced on us, so they say nothing about the source. */
const UNSCORED = new Set<string | null>(["rule-change", "window-end", "unexplained-position"]);

const trustOf = (s: SourceScore) => (s.startGood + s.wins) / (s.startTotal + s.scored);

export function newSource(publisher: string): SourceScore {
  const startGood = /^(SEC|Federal Reserve)/.test(publisher.trim()) ? 4 : 3;
  return { publisher: publisher.trim(), startGood, startTotal: 5, wins: 0, scored: 0, trust: startGood / 5, shadow: 0, history: [] };
}

/** Trust of a publisher, using its starting trust if it has no record yet. */
export function trustIn(sources: SourceScore[], publisher: string): number {
  const name = publisher.trim();
  return (sources.find((s) => s.publisher === name) ?? newSource(name)).trust;
}

/** A call that was followed on paper only, with no order: how a low-trust source earns its way back. */
export const isShadow = (trade: Trade) => trade.qtyOrdered === 0;

function excessReturn(t: Trade): number | null {
  if (t.returnPct === null || t.spyAtEntry === null || t.spyAtExit === null || !(t.spyAtEntry > 0)) return null;
  const excess = t.returnPct - (t.spyAtExit / t.spyAtEntry - 1) * 100;
  return Number.isFinite(excess) ? excess : null;
}

/** Stock return minus SPY return. Missing prices give "neutral"; applyOutcome does not record those. */
export function outcomeOf(trade: Trade): Outcome {
  const excess = excessReturn(trade);
  if (excess === null || Math.abs(excess) <= NEUTRAL_BAND_PCT + EPS) return "neutral";
  return excess > 0 ? "win" : "loss";
}

/**
 * Scores a closed trade once per publisher. Returns every source; calling it again changes nothing.
 * Use scoreChangeOf to get the change to store on the trade: it reads the history, so it is right after a restart too.
 */
export function applyOutcome(sources: SourceScore[], trade: Trade, at: Iso): SourceScore[] {
  const publishers = [...new Set(trade.publishers.map((p) => p.trim()).filter(Boolean))];
  const finished = trade.status === "closed" && trade.qtyHeld === 0 && (isShadow(trade) || trade.qtyBought > 0);
  if (!finished || UNSCORED.has(trade.exitReason) || excessReturn(trade) === null || !publishers.length) return sources;

  const outcome = outcomeOf(trade);
  const next = [...sources];
  for (const publisher of publishers) {
    const found = next.findIndex((s) => s.publisher === publisher);
    const old = next[found] ?? newSource(publisher);
    if (old.history.some((h) => h.tradeId === trade.id)) continue;
    const weight = 1 / publishers.length;
    const updated: SourceScore = {
      ...old,
      wins: old.wins + (outcome === "win" ? weight : 0),
      scored: old.scored + (outcome === "neutral" ? 0 : weight),
      shadow: old.shadow + (isShadow(trade) ? 1 : 0),
    };
    updated.trust = trustOf(updated);
    updated.history = [...old.history, { at, tradeId: trade.id, outcome, weight, trust: updated.trust }];
    if (found >= 0) next[found] = updated; else next.push(updated);
  }
  return next;
}

/** What this trade did to each source's trust, read from the history. */
export function scoreChangeOf(sources: SourceScore[], tradeId: string): Trade["scoreChange"] {
  return sources.flatMap((s) => {
    const n = s.history.findIndex((h) => h.tradeId === tradeId);
    return n < 0 ? [] : [{ publisher: s.publisher, before: s.history[n - 1]?.trust ?? s.startGood / s.startTotal, after: s.history[n]!.trust }];
  });
}
