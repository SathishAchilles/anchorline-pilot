import type { Metadata } from "next";
import type { KarthikData } from "@/src/server/dashboard-types";
import Link from "next/link";
import type { EmailRecord } from "@/src/core/types";
import type { TradeView } from "@/src/server/dashboard-types";
import { ResultBars, TrustLine } from "@/src/ui/charts";
import { cost, costTotal, istDateTime, istStamp, money, plural, ruleKeys, RULES, sessionDate, showRule, signedMoney, signedPct, tone } from "@/src/ui/format";
import { guard } from "@/src/ui/load";
import { getDashboard } from "@/src/server/dashboard";
import { AsOf, Outage, Page, PILOT_STATE, since } from "@/src/ui/shell";
import { NewsLink, TradeRow } from "@/src/ui/trade-row";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Karthik" };

const FILTERS: Record<string, { label: string; test: (t: TradeView) => boolean }> = {
  all: { label: "All", test: () => true },
  held: { label: "Held now", test: (t) => t.qtyHeld > 0 },
  gained: { label: "Sold at a gain", test: (t) => t.status === "closed" && t.realisedPnl > 0 },
  lost: { label: "Sold at a loss", test: (t) => t.status === "closed" && t.realisedPnl < 0 },
};
const VERDICT: Record<EmailRecord["verdict"], string> = {
  applied: "Rule changed", scheduled: "Rule change scheduled", answered: "Answered", clarify: "Asked a question back", ignored: "Ignored", unauthenticated: "Rejected, sender not proved",
};
const newest = <T,>(rows: T[], key: (r: T) => string) => [...rows].sort((a, b) => (key(a) < key(b) ? 1 : -1));
function bySession<T>(rows: T[], key: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return [...m].sort((a, b) => (a[0] < b[0] ? 1 : -1));
}

export default async function Karthik({ searchParams }: { searchParams: Promise<{ show?: string | string[] }> }) {
  const [{ show }, r] = await Promise.all([searchParams, guard(getDashboard({ kind: "karthik" }))]);
  if (!r.ok) return <Outage view="Karthik" />;
  const d = r.data, { pilot, portfolio: p } = d;
  const filter = typeof show === "string" && Object.hasOwn(FILTERS, show) ? show : "all";
  const trades = newest(d.trades, (t) => t.decidedAt);
  const latestPassed = newest(d.notTraded, (n) => n.at);
  const shown = trades.filter(FILTERS[filter]!.test);
  const INDEX: [string, string, number | null][] = [
    ["trades", "Trades", trades.length], ["passed", "Not traded", d.notTraded.length], ["rules", "Rules", null], ["emails", "Emails", d.emails.length],
    ["sources", "Sources", d.sources.length], ["reports", "Reports", d.reports.length], ["costs", "Costs", null],
  ];
  return (
    <Page view="Karthik" freshness={d.freshness} wide>
      <div className="ledger">
        <nav className="index" aria-label="On this page"><ul>{INDEX.map(([id, label, n]) => <li key={id}><a href={`#${id}`}>{label}{n !== null && <span>{n}</span>}</a></li>)}</ul></nav>
        <div className="sheets">
          <section className="opening" aria-labelledby="now">
            <div>
              <h1 id="now">{p ? <><span data-testid="portfolio-total">{money(p.total)}</span> <b className={tone(p.gain)} data-testid="portfolio-return">{signedPct(p.returnPct)}</b></> : "The portfolio has not been read yet"}</h1>
              {p && <p>{tone(p.gain) === "flat" ? "No gain or loss" : signedMoney(p.gain)} {since(pilot)}, from {money(p.startValue)}. {money(p.cash)} is in cash.</p>}
              <p>The pilot {PILOT_STATE[pilot.state]}. <span data-testid="completed-trades">{pilot.completedTrades}</span> completed trades against a goal of {pilot.targetTrades}, and {pilot.openTrades} held now.{pilot.endsOn && <> It ends with the {sessionDate(pilot.endsOn)} US session.</>}</p>
              <AsOf f={d.freshness} />
            </div>
            <ResultBars trades={trades} />
          </section>

          <section id="trades" aria-labelledby="h-trades">
            <h2 id="h-trades">Trades</h2>
            {trades.length === 0 ? (
              <div className="empty" data-testid="empty-state"><h3>No trades yet</h3><p>The system checks the news while the US market is open. When it buys something, the trade appears here with the article and the reason.{d.freshness.nextOpen && !d.freshness.marketOpen && ` The market next opens on ${istDateTime(d.freshness.nextOpen)}.`}</p></div>
            ) : <>
              <nav className="filters" aria-label="Filter trades">
                {Object.entries(FILTERS).map(([k, f]) => <Link key={k} href={k === "all" ? "/karthik#trades" : `/karthik?show=${k}#trades`} aria-current={k === filter ? "true" : undefined}>{f.label} <span>{trades.filter(f.test).length}</span></Link>)}
              </nav>
              <div className="stages" aria-hidden="true"><span>News</span><span>Reason</span><span>Bought</span><span>Sold and result</span><span>Source score</span></div>
              {shown.length === 0 && <p>No trades match this filter.</p>}
              {bySession(shown, (t) => t.entrySession).map(([day, rows]) => (
                <section key={day} aria-labelledby={`s-${day}`}>
                  <h3 className="day" id={`s-${day}`}>{sessionDate(day)} <small>US session, {plural(rows.length, "trade")}{rows.some((t) => t.status === "closed") && <>, {signedMoney(rows.reduce((a, t) => a + (t.status === "closed" ? t.realisedPnl : 0), 0))} from those sold</>}</small></h3>
                  <ol className="threads">{rows.map((t) => <TradeRow key={t.id} t={t} />)}</ol>
                </section>
              ))}
            </>}
          </section>

          <section id="passed" aria-labelledby="h-passed">
            <h2 id="h-passed">Considered and not traded</h2>
            {d.notTraded.length === 0 ? <p>Nothing has been turned down yet.</p> : <>
              <NotTraded rows={latestPassed.slice(0, 20)} />
              {bySession(latestPassed.slice(20), (n) => n.session).map(([day, rows]) => (
                <details key={day} className="fold"><summary>Earlier, {sessionDate(day)} <small>US session, {plural(rows.length, "decision")}</small></summary><NotTraded rows={rows} /></details>
              ))}
            </>}
          </section>

          <section id="rules" aria-labelledby="h-rules">
            <h2 id="h-rules">Rules in force</h2>
            <div className="split">
              <dl className="rules">{ruleKeys.map((k) => <div key={k} data-testid="active-rule"><dt>{RULES[k].label}</dt><dd>{showRule(k, d.policy[k])}</dd></div>)}</dl>
              <div>
                {d.scheduledRules.length > 0 && <>
                  <h3>Waiting to start</h3>
                  <ol className="lines stack">{d.scheduledRules.map((r) => (
                    <li key={r.id} data-testid="scheduled-rule"><time dateTime={r.startsAt}>{istStamp(r.startsAt)}</time><div><p>{r.summary}</p>
                      <p className="muted">{ruleKeys.filter((k) => k in r.changes).map((k) => `${RULES[k].label}: ${showRule(k, d.policy[k])} will become ${showRule(k, r.changes[k])}.`).join(" ")}{r.endsAt && ` Until ${istStamp(r.endsAt)}.`} The rules above apply until then.</p></div></li>
                  ))}</ol>
                </>}
                <h3>Changes</h3>
                {d.ruleChanges.length === 0 ? <p>No rule has changed since the start.</p> : <ol className="lines stack">{newest(d.ruleChanges, (c) => c.effectiveAt ?? c.at).map((c) => (
                  <li key={c.id}><time dateTime={c.effectiveAt ?? c.at}>{istStamp(c.effectiveAt ?? c.at)}</time><div><p>{c.summary}</p>
                    <p className="muted">{ruleKeys.filter((k) => k in c.after).map((k) => `${RULES[k].label}: ${showRule(k, c.before[k])} became ${showRule(k, c.after[k])}.`).join(" ")}{c.requestedBy && ` Asked for by ${c.requestedBy}.`}</p></div></li>
                ))}</ol>}
              </div>
            </div>
          </section>

          <section id="emails" aria-labelledby="h-emails">
            <h2 id="h-emails">Emails received</h2>
            {d.emails.length === 0 ? <p>No emails have been received yet.</p> : <ul className="lines">{newest(d.emails, (e) => e.at).map((e) => (
              <li key={e.id} data-testid="inbox-row"><time dateTime={e.at}>{istStamp(e.at)}</time><div><p><b>{e.subject || "(no subject)"}</b> <span className="muted">from {e.from}</span></p><p><b className={`verdict ${e.verdict}`}>{VERDICT[e.verdict]}.</b> {e.why}</p></div></li>
            ))}</ul>}
          </section>

          <section id="sources" aria-labelledby="h-sources">
            <h2 id="h-sources">How far each source is trusted</h2>
            {d.sources.length === 0 ? <p>Sources are scored after their first trade is sold.</p> : <>
              <p>Trust runs from 0% to 100%. It rises when a trade based on that source gains, and falls when it loses. The thin line marks 50%.</p>
              <ul className="sources">{[...d.sources].sort((a, b) => b.trust - a.trust).map((s) => {
                const start = s.startTotal ? s.startGood / s.startTotal : s.history[0]?.trust ?? s.trust;
                const now = `${Math.round(s.trust * 100)}%`;
                return (
                  <li key={s.publisher}>
                    <div><h3>{s.publisher}</h3><p>{s.scored ? `${s.wins} of ${plural(s.scored, "scored trade")} gained` : "No scored trades yet"}</p></div>
                    <TrustLine start={start} points={s.history.map((h) => h.trust)} label={`Trust in ${s.publisher} went from ${Math.round(start * 100)}% to ${now}`} />
                    <p className="now">{now}<small>from {Math.round(start * 100)}%</small></p>
                    {s.history.length > 0 && <details><summary>History<span className="vh"> for {s.publisher}</span></summary><ol>{newest(s.history, (h) => h.at).map((h) => {
                      const t = d.trades.find((x) => x.id === h.tradeId);
                      return <li key={h.tradeId + h.at}>{istStamp(h.at)}: {t ? <a href={`/karthik#${t.id}`}>{t.ticker}</a> : "a trade"} {h.outcome === "win" ? "gained" : h.outcome === "loss" ? "lost" : "ended level"}, trust became {Math.round(h.trust * 100)}%</li>;
                    })}</ol></details>}
                  </li>
                );
              })}</ul>
            </>}
          </section>

          <section id="reports" aria-labelledby="h-reports">
            <h2 id="h-reports">Daily reports</h2>
            {d.reports.length === 0 ? <p>The first report is sent after the first US session closes.</p> : newest(d.reports, (x) => x.session + (x.kind === "final" ? "b" : "a")).map((x) => (
              <details key={x.session + x.kind} className="fold">
                <summary>{sessionDate(x.session)} <small>US session{x.kind === "final" && ", final report"}. {x.sentAt ? `Emailed ${istStamp(x.sentAt)}` : `Not sent yet, ${plural(x.attempts, "attempt")}`}</small></summary>
                <h3>{x.subject}</h3><pre>{x.text}</pre>
              </details>
            ))}
          </section>

          <section id="costs" aria-labelledby="h-costs">
            <h2 id="h-costs">Cost per day</h2>
            {d.costs.length === 0 ? <p>No costs have been recorded yet.</p> : <>
              <p>US dollars, by calendar day in New York. $0.00 means nothing was spent.</p>
              <table className="costs">
                <thead><tr><th scope="col">Day</th><th scope="col">AI</th><th scope="col">Hosting</th><th scope="col">Data</th><th scope="col">Email</th><th scope="col">Total</th></tr></thead>
                <tbody>{newest(d.costs, (c) => c.day).map((c) => <tr key={c.day} data-testid="daily-cost"><th scope="row">{sessionDate(c.day)}</th><td>{cost(c.ai)}</td><td>{cost(c.hosting)}</td><td>{cost(c.data)}</td><td>{cost(c.email)}</td><td><b>{costTotal(c) === null ? "Incomplete" : cost(costTotal(c))}</b></td></tr>)}</tbody>
              </table>
            </>}
          </section>
        </div>
      </div>
    </Page>
  );
}

function NotTraded({ rows }: { rows: KarthikData["notTraded"] }) {
  return <ul className="lines">{rows.map((n) => (
    <li key={n.id}><time dateTime={n.at}>{istStamp(n.at)}</time><div><p>{n.ticker && <b>{n.ticker}. </b>}{n.why}</p>{n.article && <p className="muted"><NewsLink a={n.article} /> <small>{n.article.publisher}</small></p>}</div></li>
  ))}</ul>;
}
