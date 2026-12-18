import type { Article } from "../core/types";
import type { TradeView } from "../server/dashboard-types";
import { EXIT, istStamp, money, plural, safeUrl, sessionDate, signedMoney, signedPct, STATUS, tone } from "./format";

export function NewsLink({ a, testid }: { a: Pick<Article, "headline" | "url" | "publisher">; testid?: string }) {
  const href = safeUrl(a.url);
  return href
    ? <a href={href} target="_blank" rel="noopener noreferrer" data-testid={testid}>{a.headline}<span className="vh"> (opens the article in a new tab)</span></a>
    : <span className="nolink" data-testid={testid}>{a.headline} <small>(no working link)</small></span>;
}

function Result({ t }: { t: TradeView }) {
  if (t.status === "closed") return <span className={`result ${tone(t.realisedPnl)}`} data-testid="trade-result">{signedMoney(t.realisedPnl)} {t.returnPct !== null && <small>{signedPct(t.returnPct)}</small>}</span>;
  if (t.status === "open" || t.status === "selling") return (
    <span className={`result ${t.unrealisedPnl === null ? "flat" : tone(t.unrealisedPnl)}`} data-testid="trade-result">
      {t.unrealisedPnl === null ? "No price available" : <>{signedMoney(t.unrealisedPnl)} <small>so far</small></>}
    </span>
  );
  return <span className="result flat" data-testid="trade-result">{t.status === "cancelled" || t.status === "rejected" ? "Nothing bought" : "No result yet"}</span>;
}

const points = (n: number) => `${Math.round(n * 100)}%`;

/** One trade as one thread: news, reason, buy, sell, score. The thread is solid as far as the trade has got. */
export function TradeRow({ t }: { t: TradeView }) {
  const main = t.articles[0];
  const bought = t.qtyBought > 0, sold = t.closedAt !== null && bought, scored = t.scoreChange.length > 0;
  const dead = t.status === "cancelled" || t.status === "rejected";
  return (
    <li className="thread" data-testid="trade-row" id={t.id}>
      <div className="stage done news">
        <h4><span className="ticker">{t.ticker}</span> {t.issuer}</h4>
        {main ? <p><NewsLink a={main} testid="trade-link" /> <small>{main.publisher}</small></p> : <p className="muted">The article is not on record.</p>}
      </div>
      <div className="stage done why"><span className="step">Reason</span><p data-testid="trade-reason">{t.reason}</p></div>
      <div className={`stage ${bought ? "done" : dead ? "cut" : ""} buy`}>
        <span className="step">Bought</span>
        {bought && t.avgBuy !== null
          ? <p>{plural(t.qtyBought, "share")} at {money(t.avgBuy)}{t.boughtAt && <small>{istStamp(t.boughtAt)}</small>}</p>
          : <p>{STATUS[t.status]}</p>}
      </div>
      <div className={`stage ${sold ? "done" : dead ? "cut" : ""} sell`}>
        <span className="step">{sold ? "Sold" : "Result"}</span>
        <Result t={t} />
        {sold ? <p>{t.avgSell !== null && <>At {money(t.avgSell)}. </>}{t.exitReason ? EXIT[t.exitReason] : "Reason not recorded"}<small>{istStamp(t.closedAt!)}</small></p>
          : bought ? <p>{STATUS[t.status]}{t.deadlineSession && <small>Sell by the {sessionDate(t.deadlineSession)} US session</small>}</p> : null}
      </div>
      <div className={`stage ${scored ? "done" : dead ? "cut" : ""} score`}>
        <span className="step">Source score</span>
        {scored ? t.scoreChange.map((s) => <p key={s.publisher}>{points(s.before)} to <b>{points(s.after)}</b><small>{s.publisher}</small></p>)
          : <p className="muted">{dead ? "Not scored" : sold ? "No change" : "Scored after the sale"}</p>}
      </div>
      <details>
        <summary>Checks, order numbers and full detail<span className="vh"> for {t.ticker}, {sessionDate(t.entrySession)}</span></summary>
        <div className="full">
          <section>
            <h5>Checks before buying</h5>
            {t.checks.length ? <ul className="checks">{t.checks.map((c) => <li key={c.label}><b className={c.passed ? "pass" : "fail"}>{c.passed ? "Passed" : "Failed"}</b> {c.label}. <span>{c.detail}</span></li>)}</ul> : <p>No checks were recorded.</p>}
          </section>
          <section>
            <h5>Why, and what could go wrong</h5>
            <dl>
              <dt>Expected</dt><dd>{t.expectedEffect}</dd>
              <dt>Main risk</dt><dd>{t.risk}</dd>
              <dt>Confidence</dt><dd>{points(t.confidence)}, with source trust at {points(t.trustAtEntry)}</dd>
              <dt>Size</dt><dd>{t.sizePct}% of the portfolio{t.capAtEntry !== undefined && <>, within the {t.capAtEntry}% limit in force when bought</>}</dd>
              {t.exitNote && <><dt>Why sold</dt><dd>{t.exitNote}</dd></>}
              {t.exitArticle && <><dt>News behind the sale</dt><dd><NewsLink a={t.exitArticle} /></dd></>}
              {t.note && <><dt>Note</dt><dd>{t.note}</dd></>}
            </dl>
          </section>
          <section>
            <h5>Broker record</h5>
            <dl>
              <dt>Decided</dt><dd>{istStamp(t.decidedAt)}, in the {sessionDate(t.entrySession)} US session</dd>
              <dt>Buy order</dt><dd className="id">{t.buyOrderId || "None sent"}</dd>
              <dt>Sell {t.sellOrderIds.length > 1 ? "orders" : "order"}</dt><dd className="id">{t.sellOrderIds.length ? t.sellOrderIds.join(", ") : "None sent"}</dd>
              <dt>Shares</dt><dd>{t.qtyOrdered} ordered, {t.qtyBought} bought, {t.qtyHeld} still held</dd>
              {t.lastPrice !== null && <><dt>Last price</dt><dd>{money(t.lastPrice)}</dd></>}
            </dl>
            {t.articles.length > 1 && <><h5>Also reported by</h5><ul>{t.articles.slice(1).map((a) => <li key={a.id}><NewsLink a={a} /> <small>{a.publisher}</small></li>)}</ul></>}
          </section>
        </div>
      </details>
    </li>
  );
}
