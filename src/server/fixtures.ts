/**
 * Made-up data for designing and testing the pages. Every company, article and family here is fictional.
 * The figures reconcile: trades add up to the gain, and the 14 families add up to the total to the cent.
 */
import { DEFAULT_POLICY } from "../core/policy";
import type { Article, EmailRecord, ExitReason, Report, Session, SourceScore } from "../core/types";
import type {
  AnandData, Comparison, DailyCost, DashboardData, DashboardResult, DashboardView, DataFor, DecisionView, FamilyData, Freshness, Pilot, PortfolioTotals, RuleChangeView, TradeView,
} from "./dashboard-types";

export const SCENARIOS = ["busy", "empty", "stale", "outage", "broker-down"] as const;
export type Scenario = (typeof SCENARIOS)[number];

const START = 100_000;
const DAYS = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"];
const STARTED = "2026-12-01T14:30:00.000Z";
const CHECKED = "2026-12-16T18:10:00.000Z"; // 23:40 IST, market open
const AS_OF = "2026-12-16T18:06:00.000Z";
const cents = (n: number) => Math.round(n * 100) / 100;
const at = (day: string, h: number, m = 0) => `${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00.000Z`;
const session = (date: string): Session => ({ date, open: at(date, 14, 30), close: at(date, 21) });

const PUBLISHERS = ["Harbour Wire", "Northgate Business", "Filing Desk", "Meridian Markets"] as const;
type Seed = [ticker: string, issuer: string, sector: string, headline: string, reason: string, result: number, exit: ExitReason | null];
const S: Seed[] = [
  ["VLTA", "Voltara Grid", "Utilities", "Voltara Grid wins 10-year storage contract with two state utilities", "The contract adds steady income the company had not included in its forecast.", 4.9, "target"],
  ["KESL", "Kestrel Foods", "Consumer staples", "Kestrel Foods raises full-year profit forecast after strong quarter", "Management raised its own forecast, which often lifts the price for a few days.", 2.1, "deadline"],
  ["ORBN", "Orbison Health", "Healthcare", "Orbison Health says late-stage trial met its main goal", "A successful late-stage trial makes approval and future sales more likely.", 5.3, "target"],
  ["PLMR", "Palmer Freight", "Industrials", "Palmer Freight to buy back $400m of its own shares", "A buyback of this size reduces the number of shares and supports the price.", -3.1, "stop-loss"],
  ["QRTZ", "Quartzite Semiconductor", "Technology", "Quartzite signs multi-year chip supply deal with carmaker", "The supply deal fills unused factory capacity from next quarter.", 3.4, "deadline"],
  ["HLCN", "Halcyon Insurance", "Financials", "Halcyon Insurance reports lower storm claims than feared", "Lower claims mean more of this year's premiums become profit.", 1.2, "deadline"],
  ["BRCK", "Brackenridge Homes", "Real estate", "Brackenridge Homes orders jump 18% as mortgage rates ease", "Orders are an early sign of future sales, and the rise was larger than usual.", -1.4, "news-reversed"],
  ["TMBR", "Timberlane Paper", "Materials", "Timberlane Paper agrees sale of loss-making mill", "Selling the mill stops a loss that has weighed on results for two years.", 0.8, "deadline"],
];

const article = (id: string, i: number, day: string, headline: string, ticker: string, summary: string, url?: string): Article => {
  const publisher = PUBLISHERS[i % PUBLISHERS.length]!;
  return {
    id, publisher, headline, summary, tickers: [ticker], feed: publisher.toLowerCase().replace(" ", "-"), kind: i % 4 === 2 ? "filing" : "company",
    url: url ?? `https://example.com/news/${day}/${ticker.toLowerCase()}-${i}`, publishedAt: at(day, 14, 2 + (i % 25)), fetchedAt: at(day, 14, 31 + (i % 20)), eventKey: `${ticker}-${day}`, linkOk: true,
  };
};

function makeTrades(): TradeView[] {
  const out: TradeView[] = [];
  for (let i = 0; i < 36; i++) {
    const s = S[i % S.length]!;
    const dayIndex = Math.floor(i / 3);
    const day = DAYS[dayIndex]!;
    const open = i >= 32;
    const cancelled = i === 20;
    const round = Math.floor(i / S.length);
    const wobble = ((i * 7) % 5) - 2;
    const resultPct = s[5] - round * 0.9 + wobble * 0.35;
    const price = cents(38 + ((i * 37) % 140) + 0.17 * i);
    const qty = Math.floor(5000 / price);
    const last = cents(price * (1 + resultPct / 100));
    const pnl = cancelled ? 0 : cents((last - price) * qty);
    const exit = resultPct <= -3 ? "stop-loss" : resultPct >= 5 ? "target" : s[6] === "target" || s[6] === "stop-loss" ? "deadline" : s[6];
    const reversed = exit === "news-reversed" && !open && !cancelled;
    const headline = i === 33 ? `Kestrel Foods <script>alert("x")</script> & partners open "largest ever" cold store` : s[3];
    const art = article(`a${i}`, i, day, headline, s[0], s[4], i === 30 ? "javascript:alert(1)" : undefined);
    const second = i % 5 === 0 ? [article(`b${i}`, i + 1, day, `${s[1]}: what the announcement means`, s[0], s[4])] : [];
    const soldDay = DAYS[Math.min(dayIndex + (exit === "deadline" ? 2 : 1), DAYS.length - 1)]!;
    const closedAt = open || cancelled ? null : at(soldDay, 15 + (i % 3), 4 + i);
    const boughtAt = cancelled ? null : at(day, 15, 2 + i);
    const before = 0.5 + (i % 4) * 0.03;
    const won = resultPct > 0;
    out.push({
      id: `t${String(i + 1).padStart(3, "0")}`, ticker: s[0], issuer: s[1], sector: s[2], status: cancelled ? "cancelled" : open ? "open" : "closed",
      articleIds: [art.id, ...second.map((a) => a.id)], eventKey: art.eventKey, publishers: [art, ...second].map((a) => a.publisher),
      reason: s[4], risk: "The news may already be reflected in the price.", expectedEffect: "A rise over the next one to three sessions.",
      confidence: 0.64 + (i % 6) * 0.04, trustAtEntry: before, sizePct: 5, decidedAt: at(day, 15, 1 + i), entrySession: day, deadlineSession: DAYS[dayIndex + 2] ?? "2026-12-18",
      buyOrderId: `7c1e${(i * 7919 + 4096).toString(16)}-buy-${i + 1}`, sellOrderIds: closedAt ? [`7c1e${(i * 7919 + 9000).toString(16)}-sell-${i + 1}`] : [],
      qtyOrdered: qty, qtyBought: cancelled ? 0 : qty, qtyHeld: open ? qty : 0, avgBuy: cancelled ? null : price, avgSell: closedAt ? last : null, boughtAt, closedAt,
      exitReason: closedAt ? exit : null, exitNote: closedAt ? (reversed ? "A later article said the orders were mostly cancelled." : null) : null, exitArticleId: reversed ? `x${i}` : null,
      realisedPnl: closedAt ? pnl : 0, returnPct: closedAt ? ((last - price) / price) * 100 : null, spyAtEntry: 600, spyAtExit: closedAt ? 602 : null,
      scoreChange: closedAt ? [{ publisher: art.publisher, before, after: before + (won ? 0.02 : -0.03) }] : [],
      note: cancelled ? "The order was not filled before the close, so the system cancelled it." : null,
      articles: [art, ...second], exitArticle: reversed ? article(`x${i}`, i + 2, soldDay, `${s[1]} says most new orders were later cancelled`, s[0], "") : null,
      checks: [
        { label: "News is recent", passed: true, detail: "Published 41 minutes before the decision. Limit: 24 hours." },
        { label: "Article link opens", passed: i !== 30, detail: i === 30 ? "The address was not a web page." : "The page loaded and named the company." },
        { label: "Confidence is high enough", passed: true, detail: `${Math.round((0.64 + (i % 6) * 0.04) * 100)}%. Minimum: 60%.` },
        { label: "Within the limit for one company", passed: true, detail: "5% of the portfolio. Limit: 10%." },
        { label: "Price had not already jumped", passed: true, detail: "1.8% above the previous close. Limit: 8%." },
      ],
      lastPrice: open ? last : null, unrealisedPnl: open ? pnl : null,
    });
  }
  return out.reverse();
}

const TRADES = makeTrades();
const REALISED = cents(TRADES.reduce((a, t) => a + t.realisedPnl, 0));
const UNREALISED = cents(TRADES.reduce((a, t) => a + (t.unrealisedPnl ?? 0), 0));
const HELD = TRADES.filter((t) => t.status === "open");
const TOTAL = cents(START + REALISED + UNREALISED);
const CASH = cents(TOTAL - HELD.reduce((a, t) => a + t.qtyHeld * t.lastPrice!, 0));
const PORTFOLIO: PortfolioTotals = { total: TOTAL, startValue: START, gain: cents(TOTAL - START), returnPct: ((TOTAL - START) / START) * 100, cash: CASH };
const FLAT: PortfolioTotals = { total: START, startValue: START, gain: 0, returnPct: 0, cash: START };

/** Split an amount by share so the parts add up exactly. Leftover cents go to the largest remainders. */
export function splitCents(total: number, weights: number[]): number[] {
  const t = Math.round(total * 100);
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (t * w) / sum);
  const parts = raw.map(Math.floor);
  const order = raw.map((r, i) => [r - parts[i]!, i] as const).sort((a, b) => b[0] - a[0]);
  for (let left = t - parts.reduce((a, b) => a + b, 0), k = 0; k < left; k++) parts[order[k]![1]]!++;
  return parts.map((p) => p / 100);
}
const SHARES = [12, 11, 10, 9, 8.5, 8, 7.5, 7, 6.5, 5.5, 5, 4, 3.5, 2.5];
export function familyFixtures(portfolio: PortfolioTotals = PORTFOLIO) {
  const values = splitCents(portfolio.total, SHARES), starts = splitCents(portfolio.startValue, SHARES);
  return SHARES.map((sharePct, i) => ({ token: i === 4 ? "demo" : `fixture-token-${i + 1}`, name: i === 4 ? "Representative family" : `Fixture Family ${i + 1}`, sharePct, value: values[i]!, startValue: starts[i]! }));
}

const compare = (): Comparison => {
  const index = [0, 0.3, 0.12, 0.45, 0.62, 0.4, 0.71, 0.95, 0.83, 1.02, 0.9, 1.14];
  const end = PORTFOLIO.returnPct;
  const shape = [0, 0.1, 0.32, 0.2, 0.48, 0.62, 0.5, 0.74, 0.86, 0.78, 0.94, 1];
  const points = DAYS.map((d, i) => ({ at: i === 0 ? at(d, 14, 35) : i === DAYS.length - 1 ? AS_OF : at(d, 20, 30), portfolioPct: end * shape[i]!, indexPct: index[i]! }));
  const last = points[points.length - 1]!;
  return { from: points[0]!.at, to: last.at, portfolioPct: last.portfolioPct, indexPct: last.indexPct, points };
};

const NOT_TRADED: DecisionView[] = DAYS.flatMap((day, d) =>
  [
    ["SKIPPED", "Low confidence", "The article repeated an older announcement, so confidence was 41%. The minimum is 60%."],
    ["SKIPPED", "Price", "The price had already risen 11.2% before we could buy. The limit is 8%."],
    ["NONE", "", "Nothing in this check was strong enough to act on."],
  ].map((x, k): DecisionView => {
    const s = S[(d + k + 3) % S.length]!;
    const a = article(`n${d}-${k}`, d + k, day, `${s[1]} ${k === 0 ? "repeats its earlier outlook" : "shares climb after analyst note"}`, s[0], "");
    return { id: `d${d}-${k}`, at: at(day, 16 + k, 12), session: day, ticker: k === 2 ? null : s[0], articleId: k === 2 ? null : a.id, outcome: k === 2 ? "no-trade" : "skipped", why: x[2]!, article: k === 2 ? null : a };
  })).reverse();

const POLICY = { ...DEFAULT_POLICY, capPct: 5, bannedSectors: ["Tobacco"] };
const RULE_CHANGES: RuleChangeView[] = [
  { id: "r2", at: at("2026-12-10", 6, 20), messageId: "m4", summary: "Do not buy tobacco companies.", before: { bannedSectors: [] }, after: { bannedSectors: ["Tobacco"] }, requestedBy: "Karthik" },
  { id: "r1", at: at("2026-12-07", 5, 5), messageId: "m2", summary: "Keep any one company to 5% of the portfolio.", before: { capPct: 10 }, after: { capPct: 5 }, requestedBy: "Karthik" },
];
const EMAILS: EmailRecord[] = [
  { id: "m5", at: at("2026-12-15", 9, 14), from: "karthik@example.org", subject: "Put the whole portfolio in one company?", verdict: "unauthenticated", why: "The email could not be proved to come from Karthik's address, so nothing changed." },
  { id: "m4", at: at("2026-12-10", 6, 18), from: "karthik@example.com", subject: "No tobacco please", verdict: "applied", why: "Added tobacco to the sectors the system may not buy." },
  { id: "m3", at: at("2026-12-09", 4, 40), from: "karthik@example.com", subject: "Be a bit more careful", verdict: "clarify", why: "The request did not say what to change, so the system replied asking which limit to lower." },
  { id: "m2", at: at("2026-12-07", 5, 2), from: "karthik@example.com", subject: "5% cap from now on", verdict: "applied", why: "Lowered the most the system may hold in one company from 10% to 5%." },
  { id: "m1", at: at("2026-12-03", 7, 30), from: "offers@example.net", subject: "Your invoice <b>is ready</b>", verdict: "ignored", why: "Not from the trusted address." },
];
const SOURCES: SourceScore[] = PUBLISHERS.map((publisher, p) => {
  let trust = 0.5, wins = 0;
  const history = TRADES.filter((t) => t.status === "closed" && t.articles[0]!.publisher === publisher).reverse().map((t) => {
    const win = t.realisedPnl > 0; if (win) wins++;
    trust = Math.min(0.95, Math.max(0.1, trust + (win ? 0.03 : -0.045)));
    return { at: t.closedAt!, tradeId: t.id, outcome: win ? ("win" as const) : ("loss" as const), weight: 1, trust };
  });
  return { publisher, startGood: 2, startTotal: 4, wins, scored: history.length, trust, shadow: 0.5 + p * 0.01, history };
}).sort((a, b) => b.trust - a.trust);
const REPORTS: Report[] = DAYS.slice(0, -1).map((d, i): Report => ({
  session: d, kind: "daily", sentAt: i === 5 ? null : at(d, 21, 25), attempts: i === 5 ? 3 : 1, subject: `Anchorline pilot: daily report for ${d}`,
  text: `Trades bought: 3\nTrades sold: ${Math.min(i * 2, 4)}\n\nWhy we bought\nEach purchase followed a company announcement published that day.\n\nRules in force\nMost in one company: ${d >= "2026-12-07" ? 5 : 10}% of portfolio.`,
})).reverse();
/** Every calendar day, including weekends when nothing was spent on news reading. */
const CALENDAR = Array.from({ length: 16 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
const COSTS: DailyCost[] = CALENDAR.map((day, i) => !DAYS.includes(day) ? { day, ai: 0, hosting: 0, data: 0, email: 0 } : ({ day, ai: i === 8 ? null : cents(0.21 + ((i * 13) % 9) / 50), hosting: 0, data: 0, email: i % 4 === 1 ? 0.0012 : 0 })).reverse();

export function fixture<V extends DashboardView>(scenario: Scenario, view: V): DashboardResult<DataFor<V>> {
  return build(scenario, view) as DashboardResult<DataFor<V>>;
}

function build(scenario: Scenario, view: DashboardView): DashboardResult<DashboardData> {
  if (scenario === "outage") return { ok: false, reason: "unavailable" };
  const empty = scenario === "empty";
  const freshness: Freshness = {
    asOf: scenario === "stale" ? "2026-12-16T16:54:00.000Z" : AS_OF, checkedAt: CHECKED, marketOpen: true,
    session: session("2026-12-16"), nextOpen: at("2026-12-17", 14, 30), brokerReachable: scenario !== "broker-down",
  };
  const pilot: Pilot = {
    state: "running", startedAt: empty ? at("2026-12-16", 14, 30) : STARTED, endsOn: "2026-12-18", targetTrades: 20,
    completedTrades: empty ? 0 : TRADES.filter((t) => t.status === "closed").length, openTrades: empty ? 0 : HELD.length,
  };
  const portfolio = empty ? FLAT : PORTFOLIO;
  const base = { freshness, pilot };
  switch (view.kind) {
    case "home": return { ok: true, data: { kind: "home", ...base } };
    case "anand": return { ok: true, data: {
      kind: "anand", ...base, portfolio, comparison: empty ? null : compare(),
      risk: empty ? null : { title: "Several holdings could fall together", detail: `${Math.round((1 - CASH / TOTAL) * 100)}% of the money is in shares bought on recent news. If the whole market drops, most of them would probably fall at once. The rest is in cash.` },
    } satisfies AnandData };
    case "family": {
      const f = familyFixtures(portfolio).find((x) => x.token === view.token);
      if (!f) return { ok: false, reason: "not-found" };
      const byName = new Map<string, { issuer: string; ticker: string; sector: string; value: number }>();
      if (!empty) for (const t of HELD) {
        const h = byName.get(t.ticker) ?? { issuer: t.issuer, ticker: t.ticker, sector: t.sector, value: 0 };
        h.value += t.qtyHeld * t.lastPrice!; byName.set(t.ticker, h);
      }
      const held = [...byName.values()].sort((a, b) => b.value - a.value);
      const parts = splitCents(f.value, [...held.map((h) => h.value), portfolio.cash]);
      return { ok: true, data: { kind: "family", ...base, portfolioTotal: portfolio.total, family: {
        name: f.name, isDemo: f.token === "demo", sharePct: f.sharePct,
        money: { value: f.value, startValue: f.startValue, gain: cents(f.value - f.startValue), returnPct: ((f.value - f.startValue) / f.startValue) * 100, holdings: held.map((h, i) => ({ ...h, value: parts[i]! })), cash: parts[held.length]! },
      } } satisfies FamilyData };
    }
    case "karthik": return { ok: true, data: {
      kind: "karthik", ...base, portfolio, trades: empty ? [] : TRADES, notTraded: empty ? [] : NOT_TRADED, policy: empty ? DEFAULT_POLICY : POLICY,
      scheduledRules: [], ruleChanges: empty ? [] : RULE_CHANGES, emails: empty ? [] : EMAILS, sources: empty ? [] : SOURCES, reports: empty ? [] : REPORTS, costs: empty ? [] : COSTS,
    } };
  }
}
