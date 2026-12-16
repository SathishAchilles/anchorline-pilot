import { eventKeyFor } from "../../src/adapters/news-events";
import type { Clock, News, NewsResult } from "../../src/core/ports";
import type { Article } from "../../src/core/types";

let made = 0;

/** A realistic article. Give `headline`, `tickers` and whatever else the test cares about. */
export function makeArticle(a: Partial<Article> & { headline: string; publishedAt: string }): Article {
  const id = a.id ?? `art-${++made}`;
  const tickers = a.tickers ?? [];
  return {
    id, url: `https://news.example.com/${id}`, publisher: "Example Wire", feed: "example", kind: "company", summary: a.headline,
    fetchedAt: a.publishedAt, eventKey: eventKeyFor({ headline: a.headline, tickers, publishedAt: a.publishedAt }), linkOk: null, ...a, tickers,
  };
}

export class FakeNews implements News {
  readonly articles: Article[] = [];
  readonly fetches: string[] = [];
  /** feed name to error message. Articles from a failing feed are withheld. */
  readonly failing = new Map<string, string>();
  /** When set, no feed returns anything. */
  allDown = false;
  /** Link results by URL. Anything not listed works. */
  readonly links = new Map<string, boolean | null>();

  constructor(private clock: Clock) {}

  /** Adds an article, published now unless it says otherwise. */
  publish(a: Partial<Article> & { headline: string }): Article {
    const article = makeArticle({ publishedAt: this.clock.now().toISOString(), ...a });
    this.articles.push(article);
    return article;
  }
  fail(feed: string, error = "HTTP 503") { this.failing.set(feed, error); }

  async fetch(since: string): Promise<NewsResult> {
    this.fetches.push(since);
    const now = this.clock.now().toISOString();
    if (this.allDown) {
      const feeds = new Set([...this.articles.map((a) => a.feed), ...this.failing.keys(), "example"]);
      return { articles: [], failures: [...feeds].map((feed) => ({ feed, error: this.failing.get(feed) ?? "HTTP 503" })) };
    }
    const articles = this.articles.filter((a) => a.publishedAt >= since && a.publishedAt <= now && !this.failing.has(a.feed)).map((a) => ({ ...a, fetchedAt: now }));
    return { articles, failures: [...this.failing].map(([feed, error]) => ({ feed, error })) };
  }
  async checkLink(url: string): Promise<boolean | null> {
    return this.links.has(url) ? this.links.get(url)! : true;
  }
}
