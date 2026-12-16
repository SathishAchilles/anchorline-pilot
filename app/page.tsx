import Link from "next/link";
import { plural } from "@/src/ui/format";
import { guard } from "@/src/ui/load";
import { getDashboard } from "@/src/server/dashboard";
import { AsOf, Outage, Page, PILOT_STATE } from "@/src/ui/shell";

export const dynamic = "force-dynamic";

export default async function Home() {
  const r = await guard(getDashboard({ kind: "home" }));
  if (!r.ok) return <Outage />;
  const { pilot, freshness } = r.data;
  return (
    <Page freshness={freshness}>
      <div className="entry">
        <h1>This pilot reads business news, buys US shares with paper money when the news is good, and sells them within days.</h1>
        <p>It {PILOT_STATE[pilot.state]}. {pilot.completedTrades ? plural(pilot.completedTrades, "trade") : "No trades"} completed so far, against a goal of {pilot.targetTrades}. {pilot.openTrades ? `${pilot.openTrades} still held.` : "Nothing is held right now."}</p>
        <AsOf f={freshness} />
        <nav aria-label="Views">
          <Link href="/karthik"><b>Karthik</b><span>Every trade from news to result, with rules, emails and costs</span></Link>
          <Link href="/family/demo"><b>A family</b><span>One representative family&rsquo;s share, value and gain</span></Link>
          <Link href="/anand"><b>Mr Anand</b><span>The overall position in under a minute</span></Link>
        </nav>
      </div>
    </Page>
  );
}
