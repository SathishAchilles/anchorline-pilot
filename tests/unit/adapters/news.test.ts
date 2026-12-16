import { describe, expect, it } from "vitest";
import { createNews, eventKeyFor, exchangeTickers, sameEvent, type PressFeed } from "../../../src/adapters/news";
import { parseFeed } from "../../../src/adapters/news-parse";

const NOW = "2026-12-16T15:00:00.000Z", SINCE = "2026-12-15T15:00:00.000Z";
const rss = (items: string) => `﻿<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>x</title>${items}</channel></rss>`;
const item = (o: { title: string; link: string; date?: string; body?: string; lang?: string }) =>
  `<item><title><![CDATA[${o.title}]]></title><link>${o.link}</link><pubDate>${o.date ?? "Wed, 16 Dec 2026 13:00:00 +0000"}</pubDate><description><![CDATA[${o.body ?? ""}]]></description><dc:language>${o.lang ?? "en-US"}</dc:language></item>`;
const press: PressFeed = { feed: "wire", publisher: "PR Newswire", url: "https://wire.test/rss", kind: "company" };
const fed: PressFeed = { feed: "fed", publisher: "Federal Reserve", url: "https://fed.test/rss", kind: "economic" };
const INDEX = "https://www.sec.gov/Archives/edgar/data/1234/000000123426000007/0000001234-26-000007-index.htm";
const edgar = `<?xml version="1.0" encoding="ISO-8859-1" ?><feed xmlns="http://www.w3.org/2005/Atom"><title>Latest Filings</title>${["Filer", "Subject"].map((role) => `<entry>
<title>8-K - ACME ROBOTICS INC (0000001234) (${role})</title><link rel="alternate" type="text/html" href="${INDEX}"/>
<summary type="html"> &lt;b&gt;Filed:&lt;/b&gt; 2026-12-16 &lt;b&gt;AccNo:&lt;/b&gt; 0000001234-26-000007 &lt;b&gt;Size:&lt;/b&gt; 1 MB&lt;br&gt;Item 2.02: Results of Operations and Financial Condition&lt;br&gt;Item 9.01: Financial Statements and Exhibits</summary>
<updated>2026-12-16T08:05:00-05:00</updated><id>urn:tag:sec.gov,2008:accession-number=0000001234-26-000007</id></entry>`).join("")}</feed>`;
const indexPage = `<table class="tableFile"><tr><td>1</td><td>CURRENT REPORT</td><td><a href="/ix?doc=/Archives/edgar/data/1234/000000123426000007/acme-8k.htm">acme-8k.htm</a></td><td>8-K</td></tr>
<tr><td>2</td><td>RELEASE</td><td><a href="/Archives/edgar/data/1234/000000123426000007/ex991.htm">ex991.htm</a></td><td>EX-99.1</td></tr></table>`;

type Pages = Record<string, string | number | ((u: URL) => string | number)>;
function news(pages: Pages, feeds: PressFeed[] = [press, fed]) {
  const seen: { url: URL; agent: string }[] = [];
  const http = (async (raw: string, init: RequestInit = {}) => {
    const url = new URL(raw);
    seen.push({ url, agent: new Headers(init.headers).get("user-agent") ?? "" });
    const hit = Object.entries(pages).find(([k]) => raw.startsWith(k))?.[1] ?? 503;
    const v = typeof hit === "function" ? hit(url) : hit;
    return typeof v === "number" ? new Response("no", { status: v }) : new Response(v);
  }) as typeof fetch;
  return { seen, api: createNews({ alpaca: { key: "k", secret: "s" }, userAgent: "TestAgent/1.0", fetch: http, now: () => new Date(NOW), retryDelayMs: 0, secDelayMs: 0, feeds }) };
}
const story = (o: object = {}) => ({ headline: "Acme Robotics Q4 Earnings Beat Estimates", summary: "", source: "benzinga", url: "https://www.benzinga.com/a/1?utm_source=x", created_at: "2026-12-16T13:10:00Z", updated_at: "2026-12-16T14:00:00Z", symbols: ["ACME"], ...o });
const all: Pages = {
  "https://data.alpaca.markets/v1beta1/news": JSON.stringify({ news: [story()], next_page_token: null }),
  "https://www.sec.gov/cgi-bin/browse-edgar": edgar,
  "https://www.sec.gov/files/company_tickers_exchange.json": JSON.stringify({ fields: ["cik", "name", "ticker", "exchange"], data: [[1234, "Acme Robotics Inc", "ACME", "Nasdaq"], [1234, "Acme Robotics Inc", "ACMEW", "Nasdaq"], [9, "Otc Co", "OTCC", "OTC"]] }),
  [INDEX]: indexPage,
  "https://www.sec.gov/Archives/edgar/data/1234/000000123426000007/ex991.htm": "<html><body><p>Revenue rose 40%.</p></body></html>",
  "https://wire.test/rss": rss(item({ title: "Acme Robotics Reports Record Fourth Quarter 2026 Results", link: "https://wire.test/acme.html", body: "AUSTIN, Texas, Dec. 16, 2026 /PRNewswire/ -- Acme Robotics (NASDAQ: ACME) today..." })),
  "https://fed.test/rss": rss(item({ title: "Federal Reserve issues FOMC statement", link: "https://fed.test/fomc.htm" })),
};

describe("fetching", () => {
  it("NEWS-01 NEWS-02 SCORE-05 stores publisher, times, tickers and the filing's own address", async () => {
    const { api, seen } = news(all);
    const { articles, failures } = await api.fetch(SINCE);
    expect(failures).toEqual([]);
    expect(articles).toHaveLength(4);
    expect(articles.find((a) => a.feed === "alpaca")).toMatchObject({ publisher: "Benzinga", url: "https://www.benzinga.com/a/1", publishedAt: "2026-12-16T13:10:00.000Z", fetchedAt: NOW, tickers: ["ACME"], linkOk: null });
    const filing = articles.find((a) => a.kind === "filing")!;
    expect(filing).toMatchObject({ publisher: "SEC EDGAR", tickers: ["ACME"], url: "https://www.sec.gov/Archives/edgar/data/1234/000000123426000007/acme-8k.htm", publishedAt: "2026-12-16T13:05:00.000Z" });
    expect(filing.summary).toContain("Revenue rose 40%");
    expect(filing.headline).toBe("ACME ROBOTICS INC files 8-K: Results of Operations and Financial Condition");
    expect(articles.find((a) => a.feed === "fed")).toMatchObject({ kind: "economic", tickers: [] });
    expect(seen.every((s) => s.agent === "TestAgent/1.0")).toBe(true);
  });
  it("NEWS-07 one results day seen through three publishers is one event", async () => {
    const { articles } = await news(all).api.fetch(SINCE);
    expect(new Set(articles.filter((a) => a.tickers.length).map((a) => a.eventKey)).size).toBe(1);
  });
  it("NEWS-13 a failing source is reported and the rest continue", async () => {
    const { articles, failures } = await news({ ...all, "https://www.sec.gov/cgi-bin/browse-edgar": 403, "https://wire.test/rss": "<html>Access denied</html>" }).api.fetch(SINCE);
    expect(failures.map((f) => f.feed)).toEqual(["sec-edgar", "wire"]);
    expect(failures[0]!.error).toMatch(/contact address/);
    expect(articles.map((a) => a.feed).sort()).toEqual(["alpaca", "fed"]);
  });
  it("NEWS-13 filings still arrive, without tickers, when the SEC ticker list is down", async () => {
    const broken = await news({ ...all, "https://www.sec.gov/files/company_tickers_exchange.json": 404 }).api.fetch(SINCE);
    expect(broken.articles.find((a) => a.kind === "filing")).toMatchObject({ tickers: [], url: INDEX });
    expect(broken.failures[0]).toMatchObject({ feed: "sec-edgar" });
  });
  it("NEWS-13 a changed SEC format is reported, not mistaken for a quiet day", async () => {
    const odd = `<?xml version="1.0"?><feed><entry><title>Acme 8-K</title></entry></feed>`;
    expect((await news({ ...all, "https://www.sec.gov/cgi-bin/browse-edgar": odd }).api.fetch(SINCE)).failures).toMatchObject([{ feed: "sec-edgar", error: expect.stringMatching(/format/) }]);
  });
  it("NEWS-14 every source down gives no articles and one failure each", async () => {
    const r = await news({}).api.fetch(SINCE);
    expect(r.articles).toEqual([]);
    expect(r.failures.map((f) => f.feed)).toEqual(["alpaca", "sec-edgar", "wire", "fed"]);
  });
  it("NEWS-08 a republished story keeps its original date and falls outside the window", async () => {
    const old = item({ title: "Acme Wins Contract", link: "https://wire.test/old.html", body: "AUSTIN, Nov. 3, 2026 /PRNewswire/ -- Acme (NYSE: ACME) won..." });
    const { articles } = await news({ ...all, "https://wire.test/rss": rss(old) }).api.fetch(SINCE);
    expect(articles.some((a) => a.feed === "wire")).toBe(false);
    const wide = await news({ ...all, "https://wire.test/rss": rss(old) }).api.fetch("2026-11-01T00:00:00Z");
    expect(wide.articles.find((a) => a.feed === "wire")!.publishedAt.slice(0, 10)).toBe("2026-11-03");
  });
  it("NEWS-06 leaves out items dated in the future, undated or not in English", async () => {
    const items = [item({ title: "A", link: "https://wire.test/1", date: "Thu, 17 Dec 2026 13:00:00 +0000" }), item({ title: "B", link: "https://wire.test/2", date: "soon" }), item({ title: "C", link: "https://wire.test/3", lang: "fr" })].join("");
    expect((await news({ ...all, "https://wire.test/rss": rss(items) }).api.fetch(SINCE)).articles.some((a) => a.feed === "wire")).toBe(false);
  });
  it("NEWS-01 follows Alpaca's pages", async () => {
    const page = (u: URL) => JSON.stringify(u.searchParams.get("page_token") ? { news: [story({ url: "https://b.test/2" })] } : { news: [story()], next_page_token: "t" });
    expect((await news({ ...all, "https://data.alpaca.markets/v1beta1/news": page }).api.fetch(SINCE)).articles.filter((a) => a.feed === "alpaca")).toHaveLength(2);
  });
  it("NEWS-01 gives a company newsroom's items its ticker, in Atom or with two-digit years", async () => {
    const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><updated><![CDATA[2026-12-16T12:00:05.709Z]]></updated><title><![CDATA[Apple begins Mac mini assembly\n]]></title><link href="https://www.apple.com/newsroom/x/"/><link href="https://www.apple.com/i.jpg" rel="enclosure"/><content><![CDATA[Text]]></content></entry></feed>`;
    const { articles } = await news({ ...all, "https://apple.test/": atom }, [{ feed: "apple", publisher: "Apple", url: "https://apple.test/", kind: "company", ticker: "AAPL" }]).api.fetch(SINCE);
    expect(articles.find((a) => a.feed === "apple")).toMatchObject({ tickers: ["AAPL"], url: "https://www.apple.com/newsroom/x/", headline: "Apple begins Mac mini assembly" });
    expect(parseFeed(rss(item({ title: "x", link: "https://a.b/c", date: "Tue, 08 Dec 26 16:05:00 -0500" })))[0]!.publishedAt).toBe("2026-12-08T21:05:00.000Z");
  });
});

describe("tickers", () => {
  it.each<[string, string[]]>([
    ["Acme (NASDAQ: ABCD) said", ["ABCD"]], ["Acme (Nasdaq:ABCD)", ["ABCD"]], ["Alphabet (NASDAQ: GOOG, GOOGL)", ["GOOG", "GOOGL"]], ["Berkshire (NYSE: BRK.A; NYSE: BRK-B)", ["BRK.A", "BRK.B"]],
    ["Royal Bank (TSX: RY) (NYSE: RY)", ["RY"]], ["Agnico (NYSE/TSX: AEM)", ["AEM"]], ["Agnico (NYSE and TSX: AEM)", ["AEM"]], ["Shop (TSX: SHPA, NASDAQ: SHPB)", ["SHPB"]], ["Acme (NASDAQ: ACMA and NYSE: ACMB)", ["ACMA", "ACMB"]], ["Acme (NYSE American: UEC)", ["UEC"]],
    ["Cogeco (TSX:RY)", []], ["District (TSXV: DMX) (Nasdaq First North: DMXSE SDB) (OTCQX: DMXCF)", []],
  ])("NEWS-09 reads %s", (text, want) => { expect(exchangeTickers(text)).toEqual(want); });
  it("NEWS-09 never turns a name into a ticker", () => {
    expect(exchangeTickers("Apple harvest is up, says the growers' association (APPLE) at 9:30 (time: EST)")).toEqual([]);
  });
});

describe("same event", () => {
  const e = (headline: string, tickers = ["ACME"], publishedAt = "2026-12-16T13:00:00Z") => ({ headline, tickers, publishedAt });
  it.each<[string, string, string]>([
    ["results", "Acme Robotics Reports Record Fourth Quarter 2026 Results", "Acme Q4 EPS $1.20 Beats $1.05 Estimate, Sales $2.1B"],
    ["takeover", "Acme to buy Beta for $2B", "Beta agrees to $2 billion takeover by Acme"],
    ["approval", "FDA Approves Acme's Zentrova for Migraine", "Acme wins FDA nod for migraine pill Zentrova"],
    ["chief executive", "Acme Robotics Announces CEO Transition as Jane Roe Retires", "Acme names new chief executive officer after Roe steps down"],
    ["buyback", "Acme Board Authorizes $5 Billion Share Repurchase Program", "Acme unveils $5B buyback"],
    ["correction", "Acme to buy Beta for $2B", "CORRECTION: Acme to buy Beta for $2B"],
  ])("NEWS-07 %s: two retellings share one key", (_n, a, b) => {
    expect(eventKeyFor(e(a))).toBe(eventKeyFor(e(b)));
    expect(sameEvent(e(a), e(b))).toBe(true);
  });
  it("NEWS-07 matches looser retellings and different ticker lists", () => {
    expect(sameEvent(e("Acme wins $450 million Navy radar contract"), e("Navy awards Acme $450M deal for radar systems"))).toBe(true);
    expect(sameEvent(e("Acme Robotics opens giant battery plant in Nevada desert"), e("Acme's Nevada battery plant opens its doors"))).toBe(true);
    expect(sameEvent(e("Acme to acquire Beta Robotics", ["ACME"]), e("Beta Robotics to be acquired by Acme", ["BETA", "ACME"]))).toBe(true);
    expect(sameEvent(e("Acme to buy Beta for $2B", ["ACME"], "2026-12-17T03:00:00Z"), e("Acme snaps up Beta: acquisition valued at $2 billion", ["ACME"], "2026-12-17T13:00:00Z"))).toBe(true);
  });
  it.each<[string, string, string]>([
    ["results and a resignation", "Acme Reports Fourth Quarter 2026 Results", "Acme CFO John Doe Resigns"],
    ["results and their date", "Acme Reports Fourth Quarter 2026 Results", "Acme to Report First Quarter 2027 Results on April 20"],
    ["approval and failed trial", "FDA Approves Acme's Zentrova for Migraine", "Acme's asthma drug fails Phase 3 trial"],
    ["two contracts", "Acme wins $450 million Navy radar contract", "Acme awarded $90 million NASA lander contract"],
    ["two products", "Acme unveils Orbit warehouse robot", "Acme launches Pixie home vacuum"],
    ["two analysts", "Goldman Sachs upgrades Acme to Buy", "Morgan Stanley downgrades Acme to Underweight"],
    ["lawsuit and takeover", "Shareholders sue Acme over disclosures", "Acme to buy Beta for $2B"],
    ["a product upgrade and a broker upgrade", "Acme Releases MoTA 3.1 with Upgrades to the Investor Platform", "Goldman Sachs upgrades Acme to Buy"],
    ["two unrelated stories", "Acme opens battery plant in Nevada", "Acme moves headquarters to Dublin"],
  ])("NEWS-07 NEWS-11 %s stay separate", (_n, a, b) => {
    expect(eventKeyFor(e(a))).not.toBe(eventKeyFor(e(b)));
    expect(sameEvent(e(a), e(b))).toBe(false);
  });
  it("NEWS-07 separates two Federal Reserve releases two days apart", () => {
    const fedItem = (headline: string, day: string) => ({ headline, tickers: [], company: "Federal Reserve", publishedAt: `2026-12-${day}T19:00:00Z` });
    expect(sameEvent(fedItem("Federal Reserve issues FOMC statement", "09"), fedItem("Federal Reserve Board issues enforcement actions with former employee of BancFirst", "11"))).toBe(false);
  });
  it("NEWS-07 separates other companies and other weeks", () => {
    expect(sameEvent(e("Acme Q4 results"), e("Beta Q4 results", ["BETA"]))).toBe(false);
    expect(sameEvent(e("Acme Q4 results"), e("Acme Q4 results", ["ACME"], "2026-12-30T13:00:00Z"))).toBe(false);
  });
});

describe("links", () => {
  const check = (answers: Record<string, () => Response>, url: string) =>
    createNews({ alpaca: { key: "k", secret: "s" }, userAgent: "T", fetch: (async (u: string) => { const a = answers[u]; if (!a) throw new TypeError("fetch failed"); return a(); }) as typeof fetch }).checkLink(url);
  const page = (title: string, status = 200) => () => new Response(`<html><title>${title}</title></html>`, { status });
  const to = (location: string) => () => new Response(null, { status: 302, headers: { location } });
  const U = "https://n.test/story/acme";
  it("NEWS-04 NEWS-05 accepts a page that loads, directly or after a redirect", async () => {
    expect(await check({ [U]: page("Acme wins") }, U)).toBe(true);
    expect(await check({ [U]: to("/story/acme-2"), "https://n.test/story/acme-2": page("Acme") }, U)).toBe(true);
  });
  it("NEWS-05 rejects dead pages and homepage redirects", async () => {
    expect(await check({ [U]: page("x", 404) }, U)).toBe(false);
    expect(await check({ [U]: page("x", 410) }, U)).toBe(false);
    expect(await check({ [U]: page("Page Not Found") }, U)).toBe(false);
    expect(await check({ [U]: to("https://n.test/"), "https://n.test/": page("Home") }, U)).toBe(false);
    expect(await check({ [U]: to("/en-us/"), "https://n.test/en-us/": page("Home") }, U)).toBe(false);
  });
  it("NEWS-05 cannot tell when a site blocks automation or is faulty", async () => {
    for (const s of [401, 402, 403, 429, 503]) expect(await check({ [U]: page("x", s) }, U)).toBeNull();
    expect(await check({}, U)).toBeNull();
    expect(await check({ [U]: page("Just a moment...") }, U)).toBeNull();
  });
  it("NEWS-05 never opens private addresses, even through a redirect", async () => {
    for (const u of ["http://localhost/a", "http://169.254.169.254/latest/meta-data", "http://10.0.0.1/x", "file:///etc/passwd", "nonsense"]) expect(await check({}, u)).toBe(false);
    expect(await check({ [U]: to("http://127.0.0.1/admin") }, U)).toBe(false);
  });
});
