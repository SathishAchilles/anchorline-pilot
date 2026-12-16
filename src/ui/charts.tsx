import type { Comparison, TradeView } from "../server/dashboard-types";
import { istDate, istStamp, signedPct } from "./format";

/** One bar per sold trade, oldest to newest. Direction shows gain or loss, so colour is not needed to read it. */
export function ResultBars({ trades }: { trades: TradeView[] }) {
  const sold = trades.filter((t) => t.returnPct !== null).sort((a, b) => Date.parse(a.closedAt!) - Date.parse(b.closedAt!));
  if (sold.length < 2) return null;
  const max = Math.max(...sold.map((t) => Math.abs(t.returnPct!)), 1);
  const up = sold.filter((t) => t.realisedPnl > 0).length, down = sold.filter((t) => t.realisedPnl < 0).length;
  const W = 12, H = 44;
  const best = Math.max(...sold.map((t) => t.returnPct!)), worst = Math.min(...sold.map((t) => t.returnPct!));
  return (
    <figure className="bars">
      <figcaption>Result of each sold trade, first to latest. Best {signedPct(best)}, worst {signedPct(worst)}.</figcaption>
      <svg viewBox={`0 0 ${sold.length * W} ${H * 2}`} preserveAspectRatio="none" role="img" aria-label={`${sold.length} sold trades: ${up} gained, ${down} lost. Best ${signedPct(best)}, worst ${signedPct(worst)}.`}>
        {sold.map((t, i) => {
          const h = Math.max(1.5, (Math.abs(t.returnPct!) / max) * (H - 2));
          return (
            <g key={t.id}>
              <rect x={i * W + 2} width={W - 4} y={t.returnPct! >= 0 ? H - h : H} height={h} className={t.returnPct! >= 0 ? "bar-up" : "bar-down"} />
              <rect x={i * W} width={W} y={0} height={H * 2} fill="transparent"><title>{`${t.ticker} ${signedPct(t.returnPct!)}, sold ${istStamp(t.closedAt!)}`}</title></rect>
            </g>
          );
        })}
        <line x1="0" x2={sold.length * W} y1={H} y2={H} className="zero" vectorEffect="non-scaling-stroke" />
      </svg>
    </figure>
  );
}

export function ComparisonChart({ c }: { c: Comparison }) {
  const W = 600, H = 200, t0 = Date.parse(c.from), span = Math.max(1, Date.parse(c.to) - t0);
  const all = c.points.flatMap((p) => [p.portfolioPct, p.indexPct]);
  const hi = Math.max(0, ...all), lo = Math.min(0, ...all), range = hi - lo || 1;
  const x = (at: string) => ((Date.parse(at) - t0) / span) * W;
  const y = (v: number) => 8 + ((hi - v) / range) * (H - 30);
  const path = (k: "portfolioPct" | "indexPct") => c.points.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)} ${y(p[k]).toFixed(1)}`).join("");
  const portfolioTop = c.portfolioPct >= c.indexPct;
  // Keep the two end labels at least 24px apart so they never overlap.
  const a = y(Math.max(c.portfolioPct, c.indexPct)), b = Math.max(y(Math.min(c.portfolioPct, c.indexPct)), a + 24);
  const label = (mine: boolean, v: number, top: number) => (
    <span className={mine ? "end mine" : "end bench"} style={{ top }}><i aria-hidden="true" />{mine ? "Portfolio" : "S&P 500"} <b>{signedPct(v)}</b></span>
  );
  return (
    <figure className="compare">
      <div className="plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`From ${istStamp(c.from)} to ${istStamp(c.to)}: portfolio ${signedPct(c.portfolioPct)}, S&P 500 ${signedPct(c.indexPct)}.`}>
          <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="zero" vectorEffect="non-scaling-stroke" />
          <path d={path("indexPct")} className="line-index" vectorEffect="non-scaling-stroke" />
          <path d={path("portfolioPct")} className="line-mine" vectorEffect="non-scaling-stroke" />
          {c.points.map((p, i) => {
            const left = i ? (x(c.points[i - 1]!.at) + x(p.at)) / 2 : 0, right = i < c.points.length - 1 ? (x(p.at) + x(c.points[i + 1]!.at)) / 2 : W;
            return <rect key={p.at} x={left} width={right - left} y="0" height={H} className="hit"><title>{`${istStamp(p.at)}: portfolio ${signedPct(p.portfolioPct)}, S&P 500 ${signedPct(p.indexPct)}`}</title></rect>;
          })}
        </svg>
        <span className="origin" style={{ top: y(0) }}>0%</span>
        <div className="ends">
          {label(portfolioTop, portfolioTop ? c.portfolioPct : c.indexPct, a)}
          {label(!portfolioTop, portfolioTop ? c.indexPct : c.portfolioPct, b)}
        </div>
      </div>
      <figcaption><span>{istDate(c.from)}</span><span>{istDate(c.to)}</span></figcaption>
    </figure>
  );
}

/** Trust over time on a fixed 0-100% scale, so sources can be compared by eye. */
export function TrustLine({ start, points, label }: { start: number; points: number[]; label: string }) {
  const v = [start, ...points], W = 200, H = 44;
  const d = v.map((t, i) => `${i ? "L" : "M"}${((i / Math.max(1, v.length - 1)) * W).toFixed(1)} ${(2 + (1 - t) * (H - 4)).toFixed(1)}`).join("");
  return (
    <svg className="trust" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="zero" vectorEffect="non-scaling-stroke" />
      <path d={v.length > 1 ? d : `M0 ${2 + (1 - start) * (H - 4)}H${W}`} className="line-mine" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Ledger tally: four strokes and a slash. Draws the target, filled up to the number done. */
export function Tally({ done, target }: { done: number; target: number }) {
  return (
    <div className="tally" aria-hidden="true">
      {Array.from({ length: Math.ceil(target / 5) }, (_, g) => (
        <svg key={g} viewBox="0 0 60 44">
          {Array.from({ length: Math.min(5, target - g * 5) }, (_, i) => {
            const on = g * 5 + i < done;
            return i < 4 ? <line key={i} x1={12 + i * 12} x2={11 + i * 12} y1="5" y2="39" className={on ? "on" : ""} /> : <line key={i} x1="3" x2="57" y1="33" y2="11" className={on ? "on" : ""} />;
          })}
        </svg>
      ))}
    </div>
  );
}
