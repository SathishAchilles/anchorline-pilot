import { z } from "zod";
import type { News, NewsResult } from "../core/ports";
import type { Article } from "../core/types";
import { getText, HttpError, messageOf, sleep, type Fetch } from "./http";
import { checkLink } from "./link-check";
import { assignEventKeys, eventKeyFor, sameEvent } from "./news-events";
import { articleId, exchangeTickers, filingDocuments, originalDate, parseEdgar, parseFeed, textOf, tidyUrl, type FilingEntry } from "./news-parse";

export { eventKeyFor, exchangeTickers, sameEvent };

/** `ticker` is set for a company's own newsroom, whose items do not repeat their exchange listing. */
export interface PressFeed { feed: string; publisher: string; url: string; kind: "company" | "economic"; ticker?: string }

const prn = (name: string) => `https://www.prnewswire.com/rss/${name}-latest-news/${name}-latest-news-list.rss`;

/** Each of these answered with current items on 2026-12-16. */
export const PRESS_FEEDS: PressFeed[] = [
  { feed: "federal-reserve", publisher: "Federal Reserve", url: "https://www.federalreserve.gov/feeds/press_all.xml", kind: "economic" },
  { feed: "prnewswire", publisher: "PR Newswire", url: "https://www.prnewswire.com/rss/news-releases-list.rss", kind: "company" },
  { feed: "prnewswire-finance", publisher: "PR Newswire", url: prn("financial-services"), kind: "company" },
  { feed: "prnewswire-health", publisher: "PR Newswire", url: prn("health"), kind: "company" },
  { feed: "prnewswire-consumer-tech", publisher: "PR Newswire", url: prn("consumer-technology"), kind: "company" },
  { feed: "nvidia", publisher: "NVIDIA", url: "https://nvidianews.nvidia.com/releases.xml", kind: "company", ticker: "NVDA" },
  { feed: "amd", publisher: "AMD", url: "https://ir.amd.com/news-events/press-releases/rss", kind: "company", ticker: "AMD" },
  { feed: "apple", publisher: "Apple", url: "https://www.apple.com/newsroom/rss-feed.rss", kind: "company", ticker: "AAPL" },
];

const SITES: Record<string, string> = {
  "benzinga.com": "Benzinga", "prnewswire.com": "PR Newswire", "globenewswire.com": "GlobeNewswire", "businesswire.com": "Business Wire", "marketscreener.com": "MarketScreener",
  "accessnewswire.com": "ACCESS Newswire", "reuters.com": "Reuters", "cnbc.com": "CNBC", "sec.gov": "SEC EDGAR", "federalreserve.gov": "Federal Reserve",
};
/** A service that passes stories on is not their source, so the site the story lives on is the one that gets scored. */
export function publisherOf(source: string, url: string): string {
  const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  const site = Object.keys(SITES).find((d) => host === d || host.endsWith(`.${d}`));
  if (site) return SITES[site]!;
  return source.toLowerCase() === "fiscal.ai" ? host : source;
}

export interface NewsOptions {
  alpaca: { key: string; secret: string; dataUrl?: string };
  /** Sent to every site except the SEC. */
  userAgent: string;
  /** The SEC asks automated readers for a contact address. It is sent to sec.gov only. */
  secContact?: string;
  fetch?: Fetch; now?: () => Date; timeoutMs?: number; retryDelayMs?: number; feeds?: PressFeed[];
  /** How many filings per run are opened to find the 8-K document and read its text. */
  maxFilingsOpened?: number; secDelayMs?: number;
}

type Draft = Omit<Article, "id" | "fetchedAt" | "eventKey" | "linkOk"> & { company?: string };
interface SourceResult { drafts: Draft[]; problem?: string }

const AlpacaNews = z.object({
  news: z.array(z.object({
    headline: z.string(), summary: z.string().nullish(), source: z.string(), url: z.string().nullish(), created_at: z.string(), symbols: z.array(z.string()).nullish(),
  })).nullable(),
  next_page_token: z.string().nullish(),
});
const SecTickers = z.object({ fields: z.array(z.string()), data: z.array(z.array(z.union([z.string(), z.number(), z.null()]))) });

const SEC = "https://www.sec.gov";
const DAY = 86_400_000;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

export function createNews(opts: NewsOptions): News {
  const http = opts.fetch ?? fetch;
  const now = opts.now ?? (() => new Date());
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const dataUrl = (opts.alpaca.dataUrl ?? "https://data.alpaca.markets").replace(/\/+$/, "");
  if (!["data.alpaca.markets", "localhost", "127.0.0.1"].includes(new URL(dataUrl).hostname)) throw new Error("The Alpaca news URL must be on data.alpaca.markets or a local fake");
  if (!opts.userAgent.trim()) throw new Error("A user agent is required for news requests");
  const get = (url: string, headers: Record<string, string> = {}) =>
    getText(url, { fetch: http, timeoutMs, retryDelayMs: opts.retryDelayMs, headers: { "user-agent": opts.userAgent, ...headers } });
  const secAgent = opts.secContact ? `${opts.userAgent} ${opts.secContact}` : opts.userAgent;
  const isSec = (url: string) => { try { const u = new URL(url); return u.protocol === "https:" && (u.hostname === "sec.gov" || u.hostname.endsWith(".sec.gov")); } catch { return false; } };
  const getSec = (url: string) => get(url, isSec(url) ? { "user-agent": secAgent } : {});

  async function fromAlpaca(since: string): Promise<SourceResult> {
    const drafts: Draft[] = [];
    let token = "";
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({ start: since, sort: "desc", limit: "50", ...(token ? { page_token: token } : {}) });
      const body = AlpacaNews.parse(JSON.parse(await get(`${dataUrl}/v1beta1/news?${q}`, { "APCA-API-KEY-ID": opts.alpaca.key, "APCA-API-SECRET-KEY": opts.alpaca.secret })));
      for (const n of body.news ?? []) {
        if (!n.url) continue;
        drafts.push({
          url: n.url, publisher: publisherOf(n.source, n.url), feed: "alpaca", kind: "company",
          headline: textOf(n.headline), summary: clip(textOf(n.summary ?? ""), 2000), tickers: n.symbols ?? [], publishedAt: n.created_at,
        });
      }
      if (!body.next_page_token) return { drafts };
      token = body.next_page_token;
    }
    return { drafts, problem: "More than 500 stories: the oldest were not read" };
  }

  let tickerMap: { at: number; map: Map<string, string> } | null = null;
  async function cikToTicker(): Promise<Map<string, string>> {
    if (tickerMap && now().getTime() - tickerMap.at < DAY) return tickerMap.map;
    const raw = SecTickers.parse(JSON.parse(await getSec(`${SEC}/files/company_tickers_exchange.json`)));
    const [cik, ticker, exchange] = ["cik", "ticker", "exchange"].map((f) => raw.fields.indexOf(f)) as [number, number, number];
    const map = new Map<string, string>();
    for (const row of raw.data) {
      const id = String(row[cik]);
      // The first listing is the company's main share class.
      if (!map.has(id) && /^(nasdaq|nyse|cboe)/i.test(String(row[exchange] ?? ""))) map.set(id, String(row[ticker]).replace("-", "."));
    }
    if (!map.size) throw new Error("The SEC ticker list was empty");
    tickerMap = { at: now().getTime(), map };
    return map;
  }

  /** Finds the filing's own document and some of its text. Falls back to the filing's page on EDGAR. */
  async function openFiling(f: FilingEntry): Promise<{ url: string; text: string }> {
    const pause = () => sleep(opts.secDelayMs ?? 150); // the SEC allows ten requests a second
    try {
      await pause();
      const docs = filingDocuments(await getSec(f.indexUrl), f.indexUrl);
      if (!docs.primary) return { url: f.indexUrl, text: "" };
      await pause();
      const body = await getSec(docs.release ?? docs.primary).catch(() => "");
      return { url: docs.primary, text: clip(textOf(body), 2500) };
    } catch { return { url: f.indexUrl, text: "" }; }
  }

  async function fromEdgar(since: string): Promise<SourceResult> {
    try {
      const rows: FilingEntry[] = [];
      for (let start = 0; start < 300; start += 100) {
        const source = await getSec(`${SEC}/cgi-bin/browse-edgar?action=getcurrent&type=8-K&owner=include&count=100&start=${start}&output=atom`);
        const page = parseEdgar(source);
        if (!page.length && source.includes("<entry")) throw new Error("The SEC feed has filings but none could be read: its format may have changed");
        rows.push(...page);
        if (page.length < 100 || page.some((f) => f.filedAt < new Date(since).toISOString())) break;
      }
      let map = new Map<string, string>(), problem: string | undefined;
      try { map = await cikToTicker(); } catch (e) { problem = `Filings have no tickers: ${messageOf(e)}`; }
      const drafts: Draft[] = [];
      const seen = new Set<string>();
      let opened = 0;
      for (const f of rows) {
        if (!/^8-K(\/A)?$/.test(f.form) || seen.has(f.accession) || Date.parse(f.filedAt) < Date.parse(since)) continue;
        seen.add(f.accession);
        const tickers = [...new Set(rows.filter((r) => r.accession === f.accession).flatMap((r) => map.get(r.cik) ?? []))];
        const doc = tickers.length && opened++ < (opts.maxFilingsOpened ?? 15) ? await openFiling(f) : { url: f.indexUrl, text: "" };
        const topics = f.items.map((i) => i.replace(/^\d+\.\d+ /, "")).filter((i) => !/^Financial Statements and Exhibits/i.test(i));
        drafts.push({
          url: doc.url, publisher: "SEC EDGAR", feed: "sec-edgar", kind: "filing", company: f.company, tickers,
          headline: `${f.company} files ${f.form}${topics.length ? `: ${topics.join("; ")}` : ""}`,
          summary: [f.items.map((i) => `Item ${i}`).join("; "), doc.text].filter(Boolean).join("\n"), publishedAt: f.filedAt,
        });
      }
      return { drafts, problem };
    } catch (e) {
      if (e instanceof HttpError && e.status === 403) throw new Error("The SEC refused the request (403). Its rules need a user agent with a contact address");
      throw e;
    }
  }

  async function fromPress(p: PressFeed): Promise<SourceResult> {
    const drafts: Draft[] = [];
    const items = parseFeed(await get(p.url));
    for (const i of items) {
      if (!i.link || !i.title || !i.publishedAt || (i.language && !i.language.startsWith("en"))) continue;
      const tickers = p.kind === "economic" ? [] : [...new Set([...(p.ticker ? [p.ticker] : []), ...exchangeTickers(`${i.title} ${i.body}`)])];
      drafts.push({
        url: i.link, publisher: p.publisher, feed: p.feed, kind: p.kind, headline: i.title, summary: clip(i.body, 2000), tickers,
        publishedAt: originalDate(i.body, i.publishedAt), company: i.issuer || (p.ticker || p.kind === "economic" ? p.publisher : undefined),
      });
    }
    if (items.length && !items.some((i) => i.publishedAt)) return { drafts, problem: "No item had a readable date" };
    return { drafts };
  }

  async function fetchAll(since: string): Promise<NewsResult> {
    if (Number.isNaN(Date.parse(since))) throw new Error(`Not a time: ${since}`);
    const sources: [string, Promise<SourceResult>][] = [
      ["alpaca", fromAlpaca(since)], ["sec-edgar", fromEdgar(since)],
      ...(opts.feeds ?? PRESS_FEEDS).map((p): [string, Promise<SourceResult>] => [p.feed, fromPress(p)]),
    ];
    const settled = await Promise.allSettled(sources.map(([, work]) => work));
    const failures: NewsResult["failures"] = [];
    const byUrl = new Map<string, Article & { company?: string }>();
    const fetchedAt = now().toISOString();
    settled.forEach((r, n) => {
      const feed = sources[n]![0];
      if (r.status === "rejected") { failures.push({ feed, error: messageOf(r.reason) }); return; }
      if (r.value.problem) failures.push({ feed, error: r.value.problem });
      for (const d of r.value.drafts) {
        const url = tidyUrl(d.url);
        const at = Date.parse(d.publishedAt);
        // A story dated in the future cannot be shown to precede a decision, so it waits for a later run.
        if (!url || Number.isNaN(at) || at < Date.parse(since) || at > Date.parse(fetchedAt) || byUrl.has(url)) continue;
        byUrl.set(url, { ...d, url, id: articleId(url), publishedAt: new Date(at).toISOString(), fetchedAt, eventKey: "", linkOk: null });
      }
    });
    const articles = assignEventKeys([...byUrl.values()]).map(({ company: _company, ...a }): Article => a);
    return { articles: articles.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)), failures };
  }

  return {
    fetch: fetchAll,
    checkLink: (url) => checkLink(url, { fetch: http, userAgent: isSec(url) ? secAgent : opts.userAgent, timeoutMs }),
  };
}
