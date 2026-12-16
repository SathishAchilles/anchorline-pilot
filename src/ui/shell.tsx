import Link from "next/link";
import type { ReactNode } from "react";
import type { Freshness, Pilot } from "../server/dashboard-types";
import { istDate, istDateTime, istTime, sessionDate } from "./format";
import { StaleWatch } from "./stale-watch";

export function Masthead({ view, home = true }: { view?: string; home?: boolean }) {
  return (
    <header className="masthead">
      {home ? <Link href="/" className="wordmark">Anchorline Capital</Link> : <span className="wordmark">Anchorline Capital</span>}
      {view && <span className="view-name">{view}</span>}
      <span className="paper">Paper money, not real money</span>
    </header>
  );
}

export function AsOf({ f }: { f: Freshness }) {
  return (
    <p className="asof">
      {f.asOf ? <>Figures read on <time dateTime={f.asOf} data-testid="as-of">{istDateTime(f.asOf)}</time>. </> : <span data-testid="as-of">No figures have been read yet. </span>}
      {f.marketOpen && f.session
        ? <>The US market is open for its {sessionDate(f.session.date)} session, until {istTime(f.session.close)}.</>
        : <>The US market is closed.{f.session && <> Its latest session was {sessionDate(f.session.date)}.</>}{f.nextOpen && <> It next opens on {istDateTime(f.nextOpen)}.</>}</>}
    </p>
  );
}

export function Page({ view, home, freshness, children, wide }: { view?: string; home?: boolean; freshness?: Freshness; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "page wide" : "page"}>
      <a className="skip" href="#main">Skip to the content</a>
      <Masthead view={view} home={home} />
      {freshness && <StaleWatch freshness={freshness} />}
      <main id="main" tabIndex={-1}>{children}</main>
    </div>
  );
}

/** The records could not be read at all. Shows no figures, because we have none to stand behind. */
export function Outage({ view, home }: { view?: string; home?: boolean }) {
  return (
    <Page view={view} home={home}>
      <section className="notice" data-testid="outage" role="alert">
        <h1>We cannot read the records right now</h1>
        <p>This page is not showing any figures because it could not load them. It does not mean the portfolio is empty or has lost money.</p>
        <p>Reload the page in a few minutes.</p>
      </section>
    </Page>
  );
}

export const PILOT_STATE: Record<Pilot["state"], string> = {
  "not-started": "has not started yet", running: "is running", "buying-paused": "is running, but new buying is paused",
  closing: "is selling what it holds", finished: "has finished",
};
export const since = (p: Pilot) => (p.startedAt ? `since ${istDate(p.startedAt)}` : "since the start");
