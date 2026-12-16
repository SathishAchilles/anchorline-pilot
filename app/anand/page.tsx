import type { Metadata } from "next";
import { istDateTime, istStamp, money, pct, signedMoney, signedPct, tone } from "@/src/ui/format";
import { ComparisonChart, Tally } from "@/src/ui/charts";
import { guard } from "@/src/ui/load";
import { getDashboard } from "@/src/server/dashboard";
import { AsOf, Outage, Page, PILOT_STATE, since } from "@/src/ui/shell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mr Anand" };

export default async function Anand() {
  const r = await guard(getDashboard({ kind: "anand" }));
  if (!r.ok) return <Outage view="Mr Anand" />;
  const { pilot, portfolio, comparison: c, risk, freshness } = r.data;
  const left = pilot.targetTrades - pilot.completedTrades;
  const gap = c ? c.portfolioPct - c.indexPct : 0;
  return (
    <Page view="Mr Anand" freshness={freshness}>
      <div className="brief">
        <section aria-labelledby="value">
          <h1 id="value">The portfolio is worth</h1>
          {portfolio ? <>
            <p className="figure" data-testid="portfolio-total">{money(portfolio.total)}</p>
            <p className="lead"><b className={tone(portfolio.gain)} data-testid="portfolio-return">{signedPct(portfolio.returnPct)}</b> {since(pilot)}, {tone(portfolio.gain) === "flat" ? "with no gain or loss" : <>or {signedMoney(portfolio.gain)}</>} on {money(portfolio.startValue)}. This includes shares still held.</p>
          </> : <p className="lead">The broker&rsquo;s figures have not been read yet.</p>}
          <AsOf f={freshness} />
        </section>

        <section aria-labelledby="index">
          <h2 id="index">{!c ? "Compared with the S&P 500" : Math.abs(gap) < 0.005 ? "Level with the S&P 500" : `${pct(Math.abs(gap))} points ${gap > 0 ? "ahead of" : "behind"} the S&P 500`.replace("% points", " points")}</h2>
          {c ? <>
            <ComparisonChart c={c} />
            <p className="note">Both run from {istStamp(c.from)} to {istStamp(c.to)}. Each point reads the two at the same moment, while the US market was open. Dividends are not counted in the index.</p>
            <details><summary>Show the readings</summary>
              <table><thead><tr><th scope="col">Read at</th><th scope="col">Portfolio</th><th scope="col">S&amp;P 500</th></tr></thead>
                <tbody>{[...c.points].reverse().map((p) => <tr key={p.at}><th scope="row">{istStamp(p.at)}</th><td>{signedPct(p.portfolioPct)}</td><td>{signedPct(p.indexPct)}</td></tr>)}</tbody></table>
            </details>
          </> : <p>This needs two readings taken while the US market is open. It will appear after the second one.</p>}
        </section>

        <section aria-labelledby="progress">
          <h2 id="progress"><span data-testid="completed-trades">{pilot.completedTrades}</span> completed trades, goal {pilot.targetTrades}</h2>
          <Tally done={pilot.completedTrades} target={pilot.targetTrades} />
          <p>{left > 0 ? `${left} more to reach the goal.` : "The goal has been reached."} The pilot {PILOT_STATE[pilot.state]}{pilot.openTrades ? `, with ${pilot.openTrades} still held` : ""}.</p>
        </section>

        <section aria-labelledby="risk" className="risk">
          <h2 id="risk">Biggest risk right now</h2>
          {risk ? <><p className="lead">{risk.title}</p><p>{risk.detail}</p></> : pilot.openTrades === 0
            ? <p>No shares are held, so the portfolio cannot fall with the market. That changes with the first purchase.</p>
            : <p>The risk has not been worked out for the reading on {freshness.asOf ? istDateTime(freshness.asOf) : "record"}.</p>}
        </section>
      </div>
    </Page>
  );
}
