import type { ExitReason, Policy, Position, Session, SessionDate, Trade } from "./types";
import { EPS, bannedWhy } from "./risk";
import { currentSession, deadlineFor, holdLimit, sessionOf } from "./window";

export interface DueExitsInput {
  trades: Trade[]; positions: Position[]; policy: Policy; session: Session; now: Date;
  /** Worked out from session and now when left out. */
  minutesToClose?: number;
  windowSessions: Session[];
  /** The wider calendar, so a holding limit is also right for shares held from outside the window. */
  allSessions?: Session[]; reversedNews: Map<string, { articleId: string; why: string }>;
}
export interface DueExit { tradeId: string; reason: ExitReason; note: string }

const up = (s: string) => s.trim().toUpperCase();
const entryOf = (t: Trade, sessions: Session[]): SessionDate => (t.boughtAt && sessionOf(t.boughtAt, sessions)) || t.entrySession;

/** Shares added later keep the first buy's clock, so the earliest lot still held sets the entry day. */
function firstEntry(trade: Trade, trades: Trade[], sessions: Session[]): SessionDate {
  return trades.filter((t) => t.qtyHeld > 0 && up(t.ticker) === up(trade.ticker)).map((t) => entryOf(t, sessions))
    .reduce((a, b) => (b < a ? b : a), entryOf(trade, sessions));
}
/** The session by whose close this trade must be sold, under the current rules. */
export function sellBy(trade: Trade, trades: Trade[], policy: Policy, windowSessions: Session[], allSessions = windowSessions): SessionDate {
  return deadlineFor(firstEntry(trade, trades, allSessions), policy, allSessions, windowSessions);
}

/**
 * At most one exit per trade, highest priority first. Empty unless the market is open.
 * Trades being sold are left out. One that is "open" with an exit reason is an unfinished or failed sale, or
 * unexplained shares: it is due again at once with the same reason.
 */
export function dueExits(i: DueExitsInput): DueExit[] {
  const { policy, session, windowSessions } = i;
  const allSessions = i.allSessions ?? windowSessions;
  const today = session.date;
  const clock = currentSession([session], i.now);
  if (clock.state !== "open") return [];
  const closing = (i.minutesToClose ?? clock.minutesToClose) <= policy.exitLeadMin;
  const out: DueExit[] = [];
  for (const t of i.trades) {
    if (t.qtyHeld <= 0 || (t.status !== "open" && t.status !== "buying")) continue;
    const due = reasonFor(t);
    if (due) out.push({ tradeId: t.id, ...due });
  }
  return out;

  function reasonFor(t: Trade): Omit<DueExit, "tradeId"> | null {
    if (t.exitReason) return { reason: t.exitReason, note: t.exitNote ?? t.note ?? "The earlier sale did not finish." };
    if (policy.closeAll) return { reason: "rule-change", note: "The current rules say to close everything." };
    if (policy.closeTickers.some((x) => up(x) === up(t.ticker))) return { reason: "rule-change", note: `The current rules say to close ${t.ticker}.` };
    const banned = bannedWhy(policy, t.ticker, t.sector);
    if (banned) return { reason: "rule-change", note: banned };

    const position = i.positions.find((p) => up(p.ticker) === up(t.ticker));
    const paid = t.avgBuy ?? position?.avgPrice ?? null;
    const move = position && position.price > 0 && paid !== null && paid > 0 ? (position.price / paid - 1) * 100 : null;
    if (move !== null && move <= -policy.stopLossPct + EPS) return { reason: "stop-loss", note: `Down ${Math.abs(move).toFixed(2)}% from the buy price; the limit is ${policy.stopLossPct}%.` };
    const reversed = i.reversedNews.get(t.id);
    if (reversed) return { reason: "news-reversed", note: `${reversed.why} (article ${reversed.articleId})` };
    if (move !== null && move >= policy.targetPct - EPS) return { reason: "target", note: `Up ${move.toFixed(2)}% from the buy price; the target is ${policy.targetPct}%.` };

    const deadline = sellBy(t, i.trades, policy, windowSessions, allSessions);
    if (today < deadline || (today === deadline && !closing)) return null;
    const late = today > deadline ? " That day has passed, so it is sold now." : "";
    const limit = holdLimit(firstEntry(t, i.trades, allSessions), policy.maxHoldSessions, allSessions);
    return limit === deadline
      ? { reason: "deadline", note: `Must be sold by ${deadline}, trading day ${policy.maxHoldSessions} with the buy day as day 1.${late}` }
      : { reason: "window-end", note: `The trading window ends on ${deadline}.${late}` };
  }
}
