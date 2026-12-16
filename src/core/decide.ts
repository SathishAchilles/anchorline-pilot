import type { Article, Decision, Policy, Signal, SourceScore, Trade } from "./types";
import { EPS, MIN_TRUST, bannedWhy } from "./risk";
import { isShadow, trustIn } from "./scoring";

export interface SelectSignalsInput {
  signals: Signal[]; articles: Article[]; trades: Trade[]; decisions: Decision[];
  sources: SourceScore[]; policy: Policy; now: Date;
}
export interface Candidate {
  signal: Signal;
  /** Main evidence: names the stock, and its link is not known to be dead. Check the link first if linkOk is null. May differ from signal.articleId. */
  article: Article;
  /** Every usable article on the same event, main one first. Store these ids and publishers on the trade. */
  articles: Article[]; publishers: string[];
  eventKey: string; trust: number; score: number;
}
export interface Skipped {
  signal: Signal; why: string;
  /** Set when low source trust is the only objection: follow the call on paper, without money. */
  shadow: Candidate | null;
}

const HOUR = 3_600_000;
const up = (s: string) => s.trim().toUpperCase();
const names = (a: Article, ticker: string) => a.tickers.some((t) => up(t) === up(ticker));
const trusted = (trust: number) => trust >= MIN_TRUST - EPS;
const rank = (a: Candidate, b: Candidate) =>
  b.score - a.score || Date.parse(b.article.publishedAt) - Date.parse(a.article.publishedAt) ||
  a.signal.ticker.localeCompare(b.signal.ticker) || a.article.id.localeCompare(b.article.id);

export function selectSignals(i: SelectSignalsInput): { candidates: Candidate[]; skipped: Skipped[] } {
  const byId = new Map(i.articles.map((a) => [a.id, a]));
  const sameEvent = (key: string) => i.articles.filter((a) => a.eventKey.trim() === key);
  const skipped: Skipped[] = [];
  const passed: Candidate[] = [];
  const lowTrust: Candidate[] = [];

  for (const signal of i.signals) {
    const result = check(signal);
    if (typeof result === "string") skipped.push({ signal, why: result, shadow: null });
    else (trusted(result.trust) ? passed : lowTrust).push(result);
  }

  const candidates: Candidate[] = [];
  const taken = new Map<string, Candidate>();
  for (const c of passed.sort(rank)) {
    const first = taken.get(c.eventKey);
    if (first) skipped.push({ signal: c.signal, why: `Same event as the ${up(first.signal.ticker)} signal already chosen; one event gives one trade.`, shadow: null });
    else { taken.set(c.eventKey, c); candidates.push(c); }
  }
  for (const c of lowTrust.sort(rank)) {
    const repeat = taken.has(c.eventKey);
    taken.set(c.eventKey, taken.get(c.eventKey) ?? c);
    skipped.push({
      signal: c.signal, shadow: repeat ? null : c,
      why: `Trust in ${c.publishers.join(" and ")} is ${c.trust.toFixed(2)}, below ${MIN_TRUST.toFixed(2)}, so no money is used.`,
    });
  }
  return { candidates, skipped };

  /** Problems with the evidence itself, whichever way the signal points. */
  function evidenceProblem(s: Signal): string | null {
    const a = byId.get(s.articleId);
    if (!a) return "The signal cites an article that was never collected.";
    if (!a.tickers.length) return a.kind === "economic" ? "Economic news that names no company is background, not a reason to trade." : "The article is not linked to any listed company.";
    if (!names(a, s.ticker)) return `The article does not name ${up(s.ticker)}.`;
    if (!a.eventKey.trim()) return "The article has not been matched to an event, so repeats cannot be ruled out.";
    // A republished story keeps the date of its first appearance.
    const dates = sameEvent(a.eventKey.trim()).map((x) => Date.parse(x.publishedAt));
    if (dates.some((d) => !Number.isFinite(d))) return "The publication time is missing.";
    if (Date.parse(a.publishedAt) > i.now.getTime()) return "The article's publication time is in the future.";
    const age = (i.now.getTime() - Math.min(...dates)) / HOUR;
    if (age > i.policy.maxArticleAgeHours + EPS) return `The news is ${Math.floor(age)} hours old; the limit is ${i.policy.maxArticleAgeHours}.`;
    if (!(s.confidence >= i.policy.minConfidence - EPS && s.confidence <= 1)) return `Confidence is ${s.confidence}, and at least ${i.policy.minConfidence} is needed.`;
    return null;
  }

  function check(s: Signal): string | Candidate {
    const problem = evidenceProblem(s);
    if (problem) return problem;
    if (s.direction === "down") return "The news is negative, and the pilot never sells short.";
    if (s.direction !== "up") return "The news gives no clear direction.";
    if (!s.reason.trim()) return "No written reason was given.";
    const banned = bannedWhy(i.policy, s.ticker, s.sector);
    if (banned) return banned;

    const article = byId.get(s.articleId)!;
    const eventKey = article.eventKey.trim();
    const event = sameEvent(eventKey);
    const working = event.filter((a) => a.linkOk !== false && names(a, s.ticker) && Date.parse(a.publishedAt) <= i.now.getTime());
    if (!working.length) return "The article link does not work, and no other working link covers the event.";

    const ids = new Set(event.map((a) => a.id));
    // A source we no longer trust does not drag down, or get credit for, a story that trusted sources also carry.
    const good = working.filter((a) => trusted(trustIn(i.sources, a.publisher)));
    const used = good.length ? good : working;
    const main = used.find((a) => a.id === article.id) ?? [...used].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt) || a.id.localeCompare(b.id))[0]!;
    const publishers = [...new Set([main, ...used].map((a) => a.publisher.trim()))];
    const trust = publishers.reduce((n, p) => n + trustIn(i.sources, p), 0) / publishers.length;

    const repeats = (t: Trade) => t.eventKey.trim() === eventKey || t.articleIds.some((id) => ids.has(id));
    const earlier = i.trades.filter(repeats);
    // A paper-only call does not use up the event if a trusted publisher has since confirmed it.
    const confirmed = trusted(trust) && earlier.every((t) => isShadow(t) && publishers.some((p) => !t.publishers.includes(p)));
    if (earlier.length && !confirmed) return "This event was already used for a trade; one event gives one trade, ever.";
    if (i.decisions.some((d) => d.outcome === "bought" && d.articleId !== null && ids.has(d.articleId))) return "This event was already used for a trade; one event gives one trade, ever.";

    const opposing = i.signals.find((o) => {
      const sameCompany = up(o.ticker) === up(s.ticker) || (o.issuer.trim() !== "" && up(o.issuer) === up(s.issuer));
      return o.direction === "down" && sameCompany && !evidenceProblem(o) && trusted(trustIn(i.sources, byId.get(o.articleId)!.publisher));
    });
    if (opposing && trusted(trust)) {
      const other = byId.get(opposing.articleId)!;
      return `Trusted sources disagree: ${main.publisher} (${main.url}) is positive and ${other.publisher} (${other.url}) is negative.`;
    }
    return { signal: s, article: main, articles: [main, ...used.filter((a) => a.id !== main.id)], publishers, eventKey, trust, score: trust * s.confidence };
  }
}
