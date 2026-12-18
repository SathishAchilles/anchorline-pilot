/**
 * The contract between the database and the pages.
 *
 * Each view gets its own shape, so a page cannot leak what it was never given:
 * the family and Anand shapes have no field for a trade, an order or another family.
 * All money is US dollars. Percentages are 0-100. Trust and confidence are 0-1.
 * null always means "we do not have this figure". Never send 0 in its place.
 */
import type { ScheduledRule } from "../core/schedule";
import type {
  Article, Decision, EmailRecord, Iso, Policy, Report, RuleChange, Session, SessionDate, SourceScore, Trade,
} from "../core/types";

/** `token` is the unguessable part of a family's link, or "demo" for the representative view. */
export type DashboardView = { kind: "home" } | { kind: "karthik" } | { kind: "anand" } | { kind: "family"; token: string };

export interface Freshness {
  /** When the portfolio figures were last read from the broker. Must be identical on every view. null before the first reading. */
  asOf: Iso | null;
  /** The server's clock when this answer was built. */
  checkedAt: Iso;
  marketOpen: boolean;
  /** The session in progress, or the most recent one if the market is closed. */
  session: Session | null;
  nextOpen: Iso | null;
  /** false when the latest attempt to reach the broker failed. The figures are then the last known ones. */
  brokerReachable: boolean;
}

export interface Pilot {
  state: "not-started" | "running" | "buying-paused" | "closing" | "finished";
  startedAt: Iso | null;
  /** Last US session of the pilot, if one is set. */
  endsOn: SessionDate | null;
  completedTrades: number;
  openTrades: number;
  /** Completed trades the pilot set out to make (20). */
  targetTrades: number;
}

/** From `pilot.startedAt` to `freshness.asOf`. Includes positions still held, at their last price. */
export interface PortfolioTotals {
  total: number;
  startValue: number;
  gain: number;
  returnPct: number;
  cash: number;
}

interface Base { freshness: Freshness; pilot: Pilot }

export interface HomeData extends Base { kind: "home" }

export interface Check { label: string; passed: boolean; detail: string }

export interface TradeView extends Trade {
  /** The articles behind the purchase, main one first. */
  articles: Article[];
  /** The article behind a news-driven exit. */
  exitArticle: Article | null;
  /** What was tested before buying. */
  checks: Check[];
  /** For shares still held. null when no price is available. */
  lastPrice: number | null;
  unrealisedPnl: number | null;
}

export interface DecisionView extends Decision {
  article: Pick<Article, "headline" | "url" | "publisher" | "publishedAt"> | null;
}

export interface RuleChangeView extends RuleChange { requestedBy: string | null }

/** One US/Eastern calendar day. 0 = nothing was spent. null = the cost could not be read. */
export interface DailyCost {
  day: SessionDate;
  ai: number | null; hosting: number | null; data: number | null; email: number | null;
}

export interface KarthikData extends Base {
  kind: "karthik";
  portfolio: PortfolioTotals | null;
  trades: TradeView[];
  /** Only outcomes "skipped" and "no-trade". */
  notTraded: DecisionView[];
  policy: Policy;
  ruleChanges: RuleChangeView[];
  /** Dated changes that have not started yet, soonest first. */
  scheduledRules: ScheduledRule[];
  emails: EmailRecord[];
  sources: SourceScore[];
  reports: Report[];
  costs: DailyCost[];
}

export interface FamilyHolding { issuer: string; ticker: string; sector: string; value: number }

export interface FamilyData extends Base {
  kind: "family";
  /** Whole-pilot total, so a family can check its share. It says nothing about any other family. */
  portfolioTotal: number | null;
  family: {
    name: string;
    isDemo: boolean;
    sharePct: number;
    /** null when the portfolio has not been read yet. */
    money: null | {
      value: number; startValue: number; gain: number; returnPct: number;
      /** This family's share of each holding. holdings + cash = value, to the cent. */
      holdings: FamilyHolding[];
      cash: number;
    };
  };
}

/**
 * Built only from readings taken while the US market was open, where the portfolio and the index
 * were both read at that moment. `from` and `to` are the first and last such readings, and both
 * percentages run between exactly those two moments.
 */
export interface Comparison {
  from: Iso; to: Iso;
  portfolioPct: number; indexPct: number;
  /** Percent change since `from`. First point is 0, 0. Oldest first. */
  points: { at: Iso; portfolioPct: number; indexPct: number }[];
}

export interface AnandData extends Base {
  kind: "anand";
  portfolio: PortfolioTotals | null;
  /** null until there are two market-hours readings. */
  comparison: Comparison | null;
  /** The biggest risk right now, in plain words, without naming individual trades. */
  risk: { title: string; detail: string } | null;
}

export type DashboardData = HomeData | KarthikData | FamilyData | AnandData;
export type DataFor<V extends DashboardView> = Extract<DashboardData, { kind: V["kind"] }>;

/** "not-found": no family has that token. "unavailable": the records could not be read. */
export type DashboardFailure = "not-found" | "unavailable";
export type DashboardResult<D extends DashboardData = DashboardData> = { ok: true; data: D } | { ok: false; reason: DashboardFailure };
export type GetDashboard = <V extends DashboardView>(view: V) => Promise<DashboardResult<DataFor<V>>>;
