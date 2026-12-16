import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { istDateTime, money, pct, signedMoney, signedPct, tone } from "@/src/ui/format";
import { guard } from "@/src/ui/load";
import { getDashboard } from "@/src/server/dashboard";
import { AsOf, Outage, Page, since } from "@/src/ui/shell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your share" };

export default async function Family({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await guard(getDashboard({ kind: "family", token: id }));
  if (!r.ok) { if (r.reason === "not-found") notFound(); return <Outage view="Your share" home={false} />; }
  const { family, freshness, pilot, portfolioTotal } = r.data;
  const m = family.money;
  const share = `${Number(family.sharePct.toFixed(4))}%`;
  const items = m ? [...m.holdings.map((h) => ({ key: h.ticker, name: h.issuer, note: h.sector, value: h.value })), { key: "cash", name: "Cash", note: "Waiting to be used", value: m.cash }] : [];
  const largest = Math.max(1, ...items.map((i) => i.value));
  return (
    <Page view={family.name} home={false} freshness={freshness}>
      <div className="family">
        <section aria-labelledby="value">
          <h1 id="value">Your share is worth</h1>
          {m ? <>
            <p className="figure">{money(m.value)}</p>
            <p className="lead">
              {tone(m.gain) === "flat" ? `The same as at the start, ${since(pilot)}.` : <>You are {m.gain > 0 ? "up" : "down"} <b className={tone(m.gain)}>{signedMoney(m.gain)}</b> ({signedPct(m.returnPct)}) {since(pilot)}, when it was {money(m.startValue)}.</>}
            </p>
          </> : <p className="lead">The first reading has not been taken yet.</p>}
          <AsOf f={freshness} />
        </section>

        <section aria-labelledby="share">
          <h2 id="share">You own <span data-testid="family-share">{share}</span> of the pilot</h2>
          <svg className="share" viewBox="0 0 100 4" preserveAspectRatio="none" role="img" aria-label={`Your share is ${share} of the whole pilot`}><rect width="100" height="4" className="rest" /><rect width={family.sharePct} height="4" className="mine" /></svg>
          {portfolioTotal !== null && <p>The whole pilot is worth <span data-testid="portfolio-total">{money(portfolioTotal)}</span>. You gain or lose in step with it.</p>}
        </section>

        {m && <section aria-labelledby="where">
          <h2 id="where">Where your money is</h2>
          {m.holdings.length === 0 && <p data-testid="empty-state">All of it is in cash. No shares are held right now. When the pilot buys some, your part will be listed here.</p>}
          <ul className="holdings">
            {items.map((i) => (
              <li key={i.key}>
                <span><b>{i.name}</b> <small>{i.note}</small></span><span className="amount">{money(i.value)} <small>{pct(m.value ? (i.value / m.value) * 100 : 0, 0)}</small></span>
                <i aria-hidden="true" className={i.key === "cash" ? "cash" : ""} style={{ width: `${(i.value / largest) * 100}%` }} />
              </li>
            ))}
          </ul>
        </section>}

        <section aria-labelledby="means">
          <h2 id="means">What this means</h2>
          <p>The pilot buys shares in US companies after good news about them, and sells within a few days. The value can go down as well as up.</p>
          <p>It uses paper money. No real money has been put in, made or lost. {pilot.endsOn ? "" : "No end date has been set. "}{freshness.asOf && `Every amount here is in US dollars, as read on ${istDateTime(freshness.asOf)}.`}</p>
          {family.isDemo && <p className="note">This is a sample page for a representative family. Each real family has its own private link.</p>}
        </section>
      </div>
    </Page>
  );
}
