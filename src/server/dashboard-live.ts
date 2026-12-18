import { DEFAULT_POLICY } from "../core/policy";
import type { ScheduledRule } from "../core/schedule";
import type { Account, Article, CostRow, Decision, EmailRecord, Policy, Position, Report, RuleChange, Session, Snapshot, SourceScore, Trade } from "../core/types";
import type { PilotConfig } from "./config";
import type { Comparison, DailyCost, DashboardData, DashboardFailure, DashboardView, PortfolioTotals } from "./dashboard-types";
import { DEMO_INDEX, FAMILIES, familyIndex, splitCents } from "./families";
import type { Store } from "./store";

export interface Live { at: string; account: Account; positions: Position[]; sessions: Session[]; brokerReachable: boolean }
const r2 = (n: number) => Math.round(n * 100) / 100;
const etDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));

export async function loadDashboard(store: Store, config: PilotConfig, view: DashboardView, now: Date, familySecret?: string): Promise<{ ok: true; data: DashboardData } | { ok: false; reason: DashboardFailure }> {
  const famIdx = view.kind === "family" ? familyIndex(view.token, familySecret) : -1;
  if (view.kind === "family" && famIdx < 0) return { ok: false, reason: "not-found" };
  const [live, trades, saved, jobs] = await Promise.all([store.get<Live>("meta", "live"), store.all<Trade>("trade"), store.get<Policy>("policy", "active"), store.get<{ at: string }>("meta", "started")]);
  const policy = { ...DEFAULT_POLICY, ...saved };
  const sessions = live?.sessions ?? []; const t = now.getTime();
  const open = sessions.find((s) => Date.parse(s.open) <= t && t < Date.parse(s.close)) ?? null;
  const past = sessions.filter((s) => Date.parse(s.close) <= t).at(-1) ?? null;
  const inWindow = sessions.filter((s) => s.date >= config.start && s.date <= config.end); const last = inWindow.at(-1) ?? null;
  const bought = trades.filter((x) => x.qtyBought > 0); const held = bought.filter((x) => x.qtyHeld > 0);
  const over = !!last && t >= Date.parse(last.close);
  const freshness = { asOf: live?.at ?? null, checkedAt: now.toISOString(), marketOpen: !!open, session: open ?? past, nextOpen: sessions.find((s) => Date.parse(s.open) > t)?.open ?? null, brokerReachable: live?.brokerReachable ?? true };
  const pilot = { state: over ? (held.length ? "closing" : "finished") : !jobs ? "not-started" : policy.buyingPaused || policy.closeAll ? "buying-paused" : "running", startedAt: jobs?.at ?? null, endsOn: last?.date ?? config.end,
    completedTrades: bought.filter((x) => x.status === "closed").length, openTrades: held.length, targetTrades: config.targetTrades } as const;
  const base = { freshness, pilot };
  const portfolio: PortfolioTotals | null = live ? { total: r2(live.account.equity), startValue: config.initialCapital, gain: r2(live.account.equity - config.initialCapital), returnPct: (live.account.equity / config.initialCapital - 1) * 100, cash: r2(live.account.cash) } : null;

  if (view.kind === "home") return { ok: true, data: { kind: "home", ...base } };
  if (view.kind === "family") {
    const f = FAMILIES[famIdx]!; const shares = FAMILIES.map((x) => x.sharePct);
    let money = null;
    if (live) {
      const cents = splitCents(Math.round(live.account.equity * 100), shares)[famIdx]!; const start = splitCents(config.initialCapital * 100, shares)[famIdx]!;
      const parts = splitCents(cents, [...live.positions.map((p) => Math.max(0, p.value)), Math.max(0, live.account.cash)]);
      money = { value: cents / 100, startValue: start / 100, gain: (cents - start) / 100, returnPct: (cents / start - 1) * 100, cash: parts.at(-1)! / 100,
        holdings: live.positions.map((p, i) => { const tr = held.find((x) => x.ticker === p.ticker); return { issuer: tr?.issuer || p.ticker, ticker: p.ticker, sector: tr?.sector ?? "", value: parts[i]! / 100 }; }) };
    }
    return { ok: true, data: { kind: "family", ...base, portfolioTotal: portfolio?.total ?? null, family: { name: famIdx === DEMO_INDEX && view.token === "demo" ? "Representative family" : f.name, isDemo: view.token === "demo", sharePct: f.sharePct, money } } };
  }
  if (view.kind === "anand") {
    const snaps = (await store.all<Snapshot>("snapshot")).filter((s) => s.spy !== null && s.spy > 0).sort((a, b) => a.at.localeCompare(b.at));
    let comparison: Comparison | null = null; const first = snaps[0], end = snaps.at(-1);
    if (first && end && first !== end) {
      const points = snaps.map((s) => ({ at: s.at, portfolioPct: (s.equity / first.equity - 1) * 100, indexPct: (s.spy! / first.spy! - 1) * 100 }));
      comparison = { from: first.at, to: end.at, portfolioPct: points.at(-1)!.portfolioPct, indexPct: points.at(-1)!.indexPct, points };
    }
    return { ok: true, data: { kind: "anand", ...base, portfolio, comparison, risk: riskNow(live, held, pilot, policy) } };
  }
  const [articles, decisions, rules, emails, sources, reports, costs] = await Promise.all([store.all<Article>("article"), store.all<Decision>("decision"), store.all<RuleChange>("rule"), store.all<EmailRecord>("email"), store.all<SourceScore>("source"), store.all<Report>("report"), store.all<CostRow>("cost")]);
  const scheduledRules = (await store.all<ScheduledRule>("scheduled")).filter((r) => r.status === "pending").sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const byId = new Map(articles.map((a) => [a.id, a])); const price = new Map((live?.positions ?? []).map((p) => [p.ticker, p.price]));
  const views = await Promise.all(trades.map(async (x) => {
    const c = await store.get<{ checks: string[] }>("meta", `checks-${x.id}`); const lastPrice = x.qtyHeld > 0 ? price.get(x.ticker) ?? null : null;
    return { ...x, articles: x.articleIds.flatMap((i) => byId.get(i) ?? []), exitArticle: x.exitArticleId ? byId.get(x.exitArticleId) ?? null : null, checks: (c?.checks ?? []).map((label) => ({ label, passed: true, detail: "" })), lastPrice, unrealisedPnl: lastPrice !== null && x.avgBuy !== null ? r2((lastPrice - x.avgBuy) * x.qtyHeld) : null };
  }));
  const days = new Map<string, DailyCost>();
  for (const s of inWindow) if (Date.parse(s.open) <= t) days.set(s.date, { day: s.date, ai: 0, hosting: 0, data: 0, email: 0 });
  for (const c of costs) { const d = etDay(c.at); const row = days.get(d) ?? { day: d, ai: 0, hosting: 0, data: 0, email: 0 }; row[c.category] = (row[c.category] ?? 0) + c.usd; days.set(d, row); }
  const newest = <T>(xs: T[], k: (x: T) => string) => [...xs].sort((a, b) => k(b).localeCompare(k(a)));
  return { ok: true, data: { kind: "karthik", ...base, portfolio, trades: newest(views, (x) => x.decidedAt), policy,
    notTraded: newest(decisions.filter((d) => d.outcome !== "bought"), (d) => d.at).slice(0, 1500).map((d) => ({ ...d, article: d.articleId ? byId.get(d.articleId) ?? null : null })),
    scheduledRules,
    ruleChanges: newest(rules, (r) => r.effectiveAt ?? r.at).map((r) => ({ ...r, requestedBy: emails.find((e) => e.id === r.messageId)?.from === config.trustedEmail ? "Investment head" : null })),
    emails: newest(emails, (e) => e.at).map((e) => ({ ...e, from: e.from === config.trustedEmail ? "Controlling address" : "Other sender" })), sources: [...sources].sort((a, b) => b.trust - a.trust), reports: newest(reports, (r) => r.session), costs: newest([...days.values()], (d) => d.day) } };
}

function riskNow(live: Live | null, held: Trade[], pilot: { completedTrades: number; targetTrades: number }, policy: Policy) {
  if (!live) return null;
  if (!live.brokerReachable) return { title: "The broker can't be reached", detail: "Trading is stopped and the figures shown are the last known ones." };
  const top = Math.max(0, ...live.positions.map((p) => (p.value / live.account.equity) * 100)); const invested = live.positions.reduce((n, p) => n + p.value, 0) / live.account.equity * 100;
  const bySector = new Map<string, number>(); for (const t of held) { const p = live.positions.find((x) => x.ticker === t.ticker); if (p && t.sector) bySector.set(t.sector, (bySector.get(t.sector) ?? 0) + p.value / live.account.equity * 100); }
  const sector = [...bySector].sort((a, b) => b[1] - a[1])[0];
  if (top > policy.capPct * 0.9) return { title: "One holding is close to its limit", detail: `The largest holding is ${top.toFixed(1)}% of the portfolio. The limit is ${policy.capPct}%.` };
  if (sector && sector[1] > 30) return { title: `A lot rides on ${sector[0]}`, detail: `${sector[1].toFixed(0)}% of the portfolio is in this one sector, so bad news there would hit several holdings together.` };
  if (pilot.completedTrades < pilot.targetTrades) return { title: "There may be too few trades to judge the pilot", detail: `${pilot.completedTrades} of ${pilot.targetTrades} trades are complete. The system will not buy without good news just to reach the number.` };
  return { title: "Prices can jump overnight", detail: `${invested.toFixed(0)}% of the portfolio is invested. News after the close can move prices past the usual safety stop.` };
}
