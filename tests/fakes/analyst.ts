import type { Analyst, MailIntent } from "../../src/core/ports";
import type { Article, Policy, Signal, Trade } from "../../src/core/types";

type SignalPlan = Partial<Signal> | ((a: Article, p: Policy) => Partial<Signal>[]);

/** Says nothing about an article until told to. Signals are returned as planned, even when they are nonsense. */
export class FakeAnalyst implements Analyst {
  /** Cost reported for each call. */
  usdPerCall = 0.01;
  /** Set to make every call throw, as a timeout or invalid JSON would. */
  failWith: Error | null = null;
  readonly assessed: Article[][] = [];
  readonly reviewed: { trade: Trade; article: Article }[] = [];
  readonly emailsRead: { subject: string; text: string }[] = [];
  private signals = new Map<string, SignalPlan>();
  private reviews = new Map<string, { exit: boolean; why: string }>();
  private intents: { match: string | RegExp; intent: MailIntent }[] = [];

  /** Plans the signal for an article: a good buy on its first ticker unless changed. */
  onArticle(articleId: string, signal: SignalPlan = {}) { this.signals.set(articleId, signal); }
  onReview(articleId: string, exit: boolean, why = exit ? "The news undoes the reason for buying." : "The news does not change the reason.") { this.reviews.set(articleId, { exit, why }); }
  /** Plans the reading of any email whose subject or text contains `match`. */
  onEmail(match: string | RegExp, intent: MailIntent) { this.intents.push({ match, intent }); }

  async assess(articles: Article[], policy: Policy): Promise<{ signals: Signal[]; usd: number }> {
    this.assessed.push(articles);
    if (this.failWith) throw this.failWith;
    const signals = articles.flatMap((a) => {
      const plan = this.signals.get(a.id);
      if (!plan) return [];
      return (typeof plan === "function" ? plan(a, policy) : [plan]).map((s): Signal => ({
        articleId: a.id, ticker: a.tickers[0] ?? "", issuer: `${a.tickers[0] ?? "Unknown"} Inc`, sector: "Technology", direction: "up", confidence: 0.75,
        reason: `${a.headline}. This should lift the shares over the next sessions.`, risk: "The market may already expect this.", eventType: "earnings", ...s,
      }));
    });
    return { signals, usd: this.usdPerCall };
  }
  async reviewHolding(trade: Trade, article: Article) {
    this.reviewed.push({ trade, article });
    if (this.failWith) throw this.failWith;
    return { ...(this.reviews.get(article.id) ?? { exit: false, why: "Nothing material." }), usd: this.usdPerCall };
  }
  async readEmail(subject: string, newText: string, _policy: Policy): Promise<{ intent: MailIntent; usd: number }> {
    this.emailsRead.push({ subject, text: newText });
    if (this.failWith) throw this.failWith;
    const whole = `${subject}\n${newText}`;
    const hit = this.intents.find(({ match }) => (typeof match === "string" ? whole.includes(match) : match.test(whole)));
    return { intent: hit?.intent ?? { kind: "other", summary: "No rule change requested." }, usd: this.usdPerCall };
  }
}
