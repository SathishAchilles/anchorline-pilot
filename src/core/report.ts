import type { Account, Article, CostRow, Decision, EmailRecord, Iso, Policy, Position, RuleChange, Session, SessionDate, Trade } from "./types";
import { sellBy } from "./exits";
import { buildWindow, sessionOf } from "./window";
import { formatWhen, type ScheduledRule } from "./schedule";

export interface ReportData {
  kind: "daily" | "final";
  /** Daily: the session about to open. Final: the session that just ended. */
  session: SessionDate;
  /** The exchange session before it, or the same session for a final report. Ignored when it lies outside the window. */
  previousSession: SessionDate | null;
  now: Date;
  config: { start: SessionDate; end: SessionDate; initialCapital: number; targetTrades: number; dashboardUrl: string };
  /** The exchange calendar, at least covering the window. */
  sessions: Session[];
  trades: Trade[]; articles: Article[]; decisions: Decision[]; positions: Position[];
  account: Account; policy: Policy;
  /** All of them: only those since the last report are shown. */
  rules: RuleChange[]; emails: EmailRecord[];
  /** Changes Karthik dated for later: pending ones are listed until they start. */
  scheduled?: ScheduledRule[];
  /** Every cost row so far. */
  costs: CostRow[];
  /** Outages, failed sales, missed deadlines: one plain sentence each. */
  problems?: string[];
}

const BRIEF_CAP_PCT = 10;
/** Reports go out shortly before the open. Reaching back further may repeat an item but never loses one. */
const REPORT_LEAD_MS = 2 * 3_600_000;
const money = (n: number) => `${n < -0.004 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const gain = (n: number) => (n > 0.004 ? `+${money(n)}` : money(n));
const pct = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
const qtyText = (n: number) => `${Number(n.toFixed(4))} share${n === 1 ? "" : "s"}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const clean = (s: string) => s.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
const sentence = (s: string) => { const t = clean(s); return !t || /[.!?]$/.test(t) ? t : `${t}.`; };
/** Strangers' words: no full addresses, no links, kept short. */
const mask = (s: string) => clean(s).replace(/https?:\/\/\S+/gi, "[link removed]").replace(/([^\s@<>"'(),;:])[^\s@<>"'(),;:]*@([^\s@<>"'(),;]+)/g, "$1***@$2");
const short = (s: string, max = 80) => (s.length > max ? `${s.slice(0, max - 3)}...` : s);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (d: SessionDate) => { const [y, m, n] = d.split("-").map(Number); return `${n} ${MONTHS[(m ?? 1) - 1]} ${y}`; };
const istTime = (iso: Iso) => { const t = new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString(); return `${day(t.slice(0, 10))}, ${t.slice(11, 16)} IST`; };

const RULE_NAMES: Record<keyof Policy, string> = {
  capPct: "Most in one stock (%)", entryPct: "Normal buy size (%)", cashReservePct: "Cash kept back (%)", stopLossPct: "Stop-loss (%)", targetPct: "Profit target (%)",
  maxHoldSessions: "Longest hold (trading days)", finalEntryCutoffMin: "Last buy before the final close (minutes)", exitLeadMin: "Selling starts before the close (minutes)",
  dailyLossPausePct: "Daily loss that pauses buying (%)", maxArticleAgeHours: "Oldest news used (hours)", maxGapPct: "Largest move before buying (%)", minPrice: "Lowest share price ($)", minDailyValue: "Least average daily trading value ($)",
  minConfidence: "Confidence needed", buyingPaused: "Buying paused", closeAll: "Close everything", closeTickers: "Stocks to close", bannedTickers: "Banned stocks", bannedSectors: "Banned sectors", guidance: "Guidance",
};
const EXIT_WORDS: Record<string, string> = {
  "rule-change": "a rule changed", "stop-loss": "it hit the stop-loss", "news-reversed": "the news reversed", target: "it reached the profit target",
  deadline: "it reached the holding limit", "window-end": "the trading window ended", "unexplained-position": "we had no reason on record for holding it",
};
const ruleValue = (v: unknown) => (Array.isArray(v) ? v.join(", ") || "none" : typeof v === "boolean" ? (v ? "yes" : "no") : clean(String(v ?? "")) || "none");

export function buildReport(d: ReportData): { subject: string; text: string } {
  const target = d.config.targetTrades;
  const windowSessions = buildWindow(d.config.start, d.config.end, d.sessions).sessions;
  const lastRun = windowSessions.find((s) => s.date === d.previousSession) ?? null;
  const lastSession = lastRun?.date ?? null;
  const since = lastRun ? Date.parse(lastRun.open) - REPORT_LEAD_MS : -Infinity;
  const recent = (x: { at: Iso }) => Date.parse(x.at) >= since && Date.parse(x.at) <= d.now.getTime();
  const rules = d.rules.filter(recent), emails = d.emails.filter(recent);
  const final = d.kind === "final";
  const real = d.trades.filter((t) => t.qtyBought > 0);
  const completed = real.filter((t) => t.status === "closed" && t.qtyHeld === 0);
  const holding = real.filter((t) => t.qtyHeld > 0);
  const bought = real.filter((t) => ((t.boughtAt && sessionOf(t.boughtAt, windowSessions)) || t.entrySession) === lastSession);
  const closedIn = (t: Trade) => (t.closedAt ? sessionOf(t.closedAt, windowSessions) : null);
  const sold = completed.filter((t) => lastSession !== null && closedIn(t) === lastSession);
  const earlier = completed.filter((t) => !sold.includes(t));
  const change = d.account.equity - d.config.initialCapital;
  const changePct = d.config.initialCapital > 0 ? (change / d.config.initialCapital) * 100 : 0;
  const shortfall = Math.max(0, target - completed.length);
  const sections: string[] = [];
  const add = (title: string, lines: string[]) => { if (lines.length) sections.push([title, ...lines.map((l) => `- ${l}`)].join("\n")); };

  const source = (ids: string[]) => {
    const found = ids.map((id) => d.articles.find((a) => a.id === id)).filter((a): a is Article => !!a);
    return found.length ? `Source: ${found.map((a) => `${clean(a.publisher)}, ${a.url}`).join("; ")}` : "Source: the link is missing from our records.";
  };
  const result = (t: Trade) => `${gain(t.realisedPnl)}${t.returnPct === null ? "" : ` (${pct(t.returnPct)})`}`;

  const intro = [
    final ? `The pilot has ended. This is the final report, covering trading up to ${day(d.session)}.` : `Report before the US market opens on ${day(d.session)}.`,
    `Paper account: ${money(d.account.equity)}, ${gain(change)} (${pct(changePct)}) since the start. Cash: ${money(d.account.cash)}.`,
  ];
  if (lastSession === null) intro.push("This is the first report, so there is no trading history yet.");
  sections.push(intro.join("\n"));

  const last = windowSessions.map((s) => s.date).sort().at(-1);
  const progress = [`Completed trades: ${completed.length} of ${target}.`];
  if (final && shortfall) progress.push(`That is ${shortfall} short of the goal. We did not buy without a good reason to reach it.`);
  else if (final) progress.push("The goal was met.");
  else if (d.session === last && shortfall) progress.push(`This is the last session, and ${plural(shortfall, "more completed trade")} would be needed. The standard for buying stays the same, so we may finish short.`);
  sections.push(progress.join(" "));

  add("Problems", (d.problems ?? []).map(sentence).filter(Boolean));

  if (lastSession !== null) {
    add(`Bought on ${day(lastSession)}`, bought.map((t) => `${t.ticker}: ${qtyText(t.qtyBought)}${t.avgBuy === null ? "" : ` at ${money(t.avgBuy)}`}. Why: ${sentence(t.reason)} ${source(t.articleIds)}`));
    add(`Sold on ${day(lastSession)}`, sold.map((t) => {
      const why = t.exitReason ? ` Sold because ${EXIT_WORDS[t.exitReason]}.` : "";
      const note = t.exitNote ? ` ${sentence(t.exitNote)}` : "";
      return `${t.ticker}: ${qtyText(t.qtyBought)}${t.avgSell === null ? "" : ` at ${money(t.avgSell)}`}, result ${result(t)}.${why}${note} ${source(t.exitArticleId ? [t.exitArticleId] : t.articleIds)}`;
    }));
    if (!bought.length && !sold.length) {
      const today = d.decisions.filter((x) => x.session === lastSession && x.outcome !== "bought");
      const own = today.filter((x) => x.outcome === "no-trade");
      const counts = new Map<string, number>();
      for (const x of own.length ? own : today) { const why = sentence(x.why); if (why) counts.set(why, (counts.get(why) ?? 0) + 1); }
      const reasons = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([why]) => why);
      sections.push(`Nothing was bought or sold on ${day(lastSession)}. Why: ${reasons.join(" ") || "no decision was recorded for that session."}`);
    }
  }

  add("Results of earlier trades", earlier.map((t) => `${t.ticker}: ${result(t)}${t.exitReason ? `, sold because ${EXIT_WORDS[t.exitReason]}` : ""}.`));

  const unexplained = d.positions.filter((p) => p.qty !== 0 && !holding.some((t) => t.ticker === p.ticker));
  add(final ? "Still open, which should not happen" : "Open positions", [
    ...holding.map((t) => {
      const price = d.positions.find((p) => p.ticker === t.ticker)?.price;
      const now = price !== undefined && t.avgBuy ? `, now ${money(price)} (${pct((price / t.avgBuy - 1) * 100)})` : "";
      return `${t.ticker}: ${qtyText(t.qtyHeld)}${t.avgBuy === null ? "" : ` bought at ${money(t.avgBuy)}`}${now}. Sell by ${day(sellBy(t, d.trades, d.policy, windowSessions))}.`;
    }),
    ...unexplained.map((p) => `${p.ticker}: ${qtyText(p.qty)} at the broker with no trade on record. This needs checking.`),
  ]);
  add("Waiting to fill", d.trades.filter((t) => t.status === "buying" && t.qtyOrdered > t.qtyBought).map((t) => `${t.ticker}: ${qtyText(t.qtyOrdered - t.qtyBought)} ordered.`));

  add("Rule changes", rules.map((r) => {
    const keys = Object.keys(r.after) as (keyof Policy)[];
    const detail = keys.map((k) => `${RULE_NAMES[k] ?? k}: ${ruleValue(r.before[k])} to ${ruleValue(r.after[k])}`).join("; ");
    const high = (r.after.capPct ?? 0) > BRIEF_CAP_PCT ? ` Please note: this is above the ${BRIEF_CAP_PCT}% in the original brief.` : "";
    return `From ${istTime(r.effectiveAt ?? r.at)}: ${sentence(r.summary)}${detail ? ` ${detail}.` : ""}${high}`;
  }));
  add("Rule changes waiting to start", (d.scheduled ?? []).filter((r) => r.status === "pending").sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map((r) => {
    const detail = (Object.keys(r.changes) as (keyof Policy)[]).map((k) => `${RULE_NAMES[k] ?? k}: ${ruleValue(d.policy[k])} to ${ruleValue(r.changes[k])}`).join("; ");
    return `From ${formatWhen(r.startsAt)}${r.endsAt ? ` until ${formatWhen(r.endsAt)}` : ""}: ${sentence(r.summary)}${detail ? ` ${detail}.` : ""} The current rules apply until then.`;
  }));
  const email = (e: EmailRecord) => `From ${mask(e.from)}, subject "${short(mask(e.subject))}": ${sentence(mask(e.why))}`;
  add("Emails we did not act on", emails.filter((e) => e.verdict === "ignored" || e.verdict === "unauthenticated").map(email));
  add("Emails waiting for a clear answer", emails.filter((e) => e.verdict === "clarify").map(email));

  const byCategory = new Map<string, number>();
  for (const c of d.costs) byCategory.set(c.category, (byCategory.get(c.category) ?? 0) + c.usd);
  const total = [...byCategory.values()].reduce((a, b) => a + b, 0);
  const split = [...byCategory].filter(([, v]) => v > 0).map(([k, v]) => `${k === "ai" ? "AI" : k} ${money(v)}`).join(", ");
  sections.push(`Running cost so far: ${money(total)}${split ? ` (${split})` : ""}.`);

  if (d.config.dashboardUrl) sections.push(`Dashboard: ${d.config.dashboardUrl}`);

  const subject = final
    ? `Anchorline pilot final report: ${pct(changePct)}, ${completed.length} of ${target} trades completed`
    : `Anchorline pilot, ${day(d.session)}: ${lastSession === null ? "first report" : bought.length || sold.length ? `${bought.length} bought, ${sold.length} sold` : "no trades"}`;
  return { subject, text: sections.join("\n\n") + "\n" };
}
