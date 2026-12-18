import type { Analyst, Broker, Clock, Mailbox, News } from "../core/ports";
import type { Article, CostRow, Decision, EmailRecord, Policy, Report, RuleChange, Session, Signal, Snapshot, SourceScore, Trade } from "../core/types";
import { DEFAULT_POLICY } from "../core/policy";
import { buildWindow, currentSession, deadlineFor } from "../core/window";
import { bannedWhy, capTrims, sizeBuy } from "../core/risk";
import { dueExits, sellBy } from "../core/exits";
import { applyOutcome, newSource, scoreChangeOf } from "../core/scoring";
import { selectSignals } from "../core/decide";
import { applyChange } from "../core/rules";
import { buyingPolicy, cancelPending, dueToEnd, dueToStart, formatWhen, resolveEnd, resolveStart, supersede, type Resolved, type ScheduledRule } from "../core/schedule";
import { buildReport } from "../core/report";
import { sameEvent } from "../adapters/news-events";
import { newText, verifySender } from "../adapters/mail-trust";
import type { PilotConfig } from "./config";
import { placeBuy, placeSell, splitRatio, syncTrade } from "./orders";
import type { Store } from "./store";

export interface Deps { clock: Clock; broker: Broker; news: News; analyst: Analyst; mailbox: Mailbox; store: Store; config: PilotConfig }
export interface TickResult { ran: boolean; session: string | null; state: string; bought: number; sold: number; problems: string[] }

const ACTIVE = new Set(["buying", "open", "selling"]);
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export async function tick(deps: Deps): Promise<TickResult> {
  const { store, clock } = deps;
  const owner = `${clock.now().getTime()}-${Math.random().toString(36).slice(2)}`;
  if (!(await store.acquire("tick", owner, 290))) return { ran: false, session: null, state: "locked", bought: 0, sold: 0, problems: [] };
  const id = clock.now().toISOString();
  try {
    await store.put("job", id, { id, startedAt: id, finishedAt: null });
    const result = await run(deps);
    await store.put("job", id, { id, startedAt: id, finishedAt: clock.now().toISOString(), ...result });
    return result;
  } catch (e) {
    await store.put("job", id, { id, startedAt: id, finishedAt: clock.now().toISOString(), failed: errText(e) });
    await raise(deps, "tick-failed", `A run stopped early: ${errText(e)}`);
    throw e;
  } finally { await store.release("tick", owner); }
}

/** One alert row per key and day, emailed once, so an outage is visible without flooding the inbox. */
async function raise({ store, clock, mailbox, config }: Deps, key: string, text: string) {
  const at = clock.now().toISOString(); const id = `${at.slice(0, 10)}-${key}`;
  if (await store.get("alert", id)) return;
  await store.put("alert", id, { id, at, text });
  try { await mailbox.send({ to: config.trustedEmail, subject: "Anchorline pilot: attention needed", text: `${text}\n\nThe system keeps running and will retry. Dashboard: ${config.dashboardUrl}`, key: `alert-${id}` }); } catch { /* the dashboard still shows it */ }
}

async function run(deps: Deps): Promise<TickResult> {
  const { broker, clock, config, store, news, analyst } = deps;
  const problems: string[] = [];
  const alert = async (key: string, text: string) => { problems.push(text); await raise(deps, key, text); };
  const now = clock.now();

  // Email first: a rule change must apply before any further order, even if the broker is down.
  let policy: Policy = { ...DEFAULT_POLICY, ...(await store.get<Policy>("policy", "active")) };
  policy = await readMail(deps, policy, alert);
  policy = await runSchedule(deps, policy);

  let sessions: Session[];
  try { sessions = await broker.sessions(shift(config.start, -7), shift(config.end, 14)); }
  catch (e) {
    const known = await store.get<Record<string, unknown>>("meta", "live"); if (known) await store.put("meta", "live", { ...known, brokerReachable: false });
    await alert("broker", `The broker can't be reached, so trading is stopped: ${errText(e)}`); return { ran: true, session: null, state: "broker-down", bought: 0, sold: 0, problems }; }
  if (!(await store.get("meta", "started"))) await store.put("meta", "started", { at: now.toISOString() });
  const win = buildWindow(config.start, config.end, sessions);
  const cur = currentSession(sessions, now);
  const session = cur.session;
  const inWindow = !!session && win.sessions.some((s) => s.date === session.date);
  const isFinal = !!session && session.date === win.sessions.at(-1)?.date;

  let account = await broker.account();
  let positions = await broker.positions();
  const spyQuote = cur.state === "open" ? (await broker.quotes(["SPY"])).get("SPY")?.price ?? null : null;

  // Rebuild every active trade from the broker's records.
  const trades = new Map((await store.all<Trade>("trade")).map((t) => [t.id, t]));
  const sources = new Map((await store.all<SourceScore>("source")).map((s) => [s.publisher, s]));
  const score = async (t: Trade) => {
    for (const p of t.publishers) if (!sources.has(p)) sources.set(p, newSource(p));
    for (const s of applyOutcome([...sources.values()], t, now.toISOString())) { sources.set(s.publisher, s); await store.put("source", s.publisher, s); }
  };
  const sync = async (t: Trade) => {
    const before = t.status; const next = await syncTrade(store, broker, t, now, spyQuote);
    if (next.status === "closed" && before !== "closed") {
      await score(next);
      next.scoreChange = scoreChangeOf([...sources.values()], next.id);
      await store.put("trade", next.id, next);
    }
    trades.set(next.id, next); return next;
  };
  for (const t of [...trades.values()]) if (ACTIVE.has(t.status)) await sync(t);

  // Stored sell-by dates follow the current rules and window, so the dashboard and re-buy checks never use a stale one.
  if (win.sessions.length) {
    const all = [...trades.values()];
    for (const t of all) {
      if (!ACTIVE.has(t.status) || !t.entrySession || t.exitReason === "unexplained-position") continue;
      const due = sellBy(t, all, policy, win.sessions, sessions);
      if (due !== t.deadlineSession) { const next = { ...t, deadlineSession: due }; trades.set(t.id, next); await store.put("trade", t.id, next); }
    }
    for (const s of await store.all<Trade>("shadow")) {
      if (s.status !== "open" || !s.entrySession) continue;
      const due = deadlineFor(s.entrySession, policy, sessions, win.sessions);
      if (due !== s.deadlineSession) await store.put("shadow", s.id, { ...s, deadlineSession: due });
    }
  }

  const working = positions.length ? new Set((await broker.openOrders()).map((o) => o.ticker)) : new Set<string>();
  for (const p of positions) {
    const mine = [...trades.values()].filter((t) => ACTIVE.has(t.status) && t.ticker === p.ticker); const t = mine[0];
    if (mine.length !== 1 || !t || t.status !== "open" || working.has(p.ticker)) continue;
    const ratio = splitRatio({ qty: t.qtyHeld, avg: t.avgBuy ?? 0 }, { qty: p.qty, avg: p.avgPrice });
    if (ratio === null) continue;
    await sync({ ...t, splits: [...(t.splits ?? []), { at: now.toISOString(), ratio }] });
    await alert(`split-${p.ticker}`, `${p.ticker} appears to have split: ${t.qtyHeld} shares are now ${p.qty}. The records were adjusted and the profit is unchanged.`);
  }

  // Anything the broker holds that we can't explain is adopted and sold, never ignored.
  for (const p of positions) {
    const known = [...trades.values()].filter((t) => ACTIVE.has(t.status) && t.ticker === p.ticker).reduce((n, t) => n + t.qtyHeld, 0);
    if (p.qty - known < 1 || !session) continue;
    const late = [...trades.values()].find((t) => t.ticker === p.ticker && (t.status === "cancelled" || t.status === "rejected"));
    const found = late ? await broker.orderByClientId(late.buyOrderId) : null;
    if (late && found && found.filledQty > 0) { await sync({ ...late, status: "buying", note: "The buy reached the broker late." }); continue; }
    await alert(`unexplained-${p.ticker}`, `The account holds ${p.qty - known} ${p.ticker} shares with no matching trade. They will be sold.`);
    const id = `X-${p.ticker}-${session.date}`;
    if (!trades.has(id)) { const t = unexplained(id, p.ticker, p.qty - known, p.avgPrice, session.date, now); trades.set(id, t); await store.put("trade", id, t); }
  }

  for (const t of trades.values()) {
    if (t.status !== "buying" || !(policy.buyingPaused || policy.closeAll || bannedWhy(policy, t.ticker, t.sector))) continue;
    const o = await broker.orderByClientId(t.buyOrderId); if (o) await broker.cancel(o.id).catch(() => undefined);
  }

  // Buys before a stricter limit starts are sized to it, so they are not bought only to be trimmed when it starts.
  const buyPolicy = buyingPolicy(policy, await store.all<ScheduledRule>("scheduled"), win.sessions.at(-1)?.close ?? null);
  let bought = 0, sold = 0;
  if (cur.state === "open" && session) {
    const fetched = await fetchNews(deps, alert);
    const active = () => [...trades.values()].filter((t) => ACTIVE.has(t.status));

    const reversed = new Map<string, { articleId: string; why: string }>();
    for (const a of fetched.fresh) for (const t of active()) {
      if (!a.tickers.includes(t.ticker) || t.articleIds.includes(a.id)) continue;
      try { const v = await analyst.reviewHolding(t, a); await cost(deps, "ai", v.usd, "holding review"); if (v.exit) reversed.set(t.id, { articleId: a.id, why: v.why }); }
      catch (e) { await alert("analyst", `The AI could not review news on a held stock: ${errText(e)}`); }
    }

    for (const s of await store.all<Trade>("shadow")) {
      if (s.status !== "open" || s.avgBuy === null) continue;
      const px = (await broker.quotes([s.ticker])).get(s.ticker)?.price; if (!px) continue;
      const ret = (px / s.avgBuy - 1) * 100; const due = session.date >= (s.deadlineSession ?? session.date) && (cur.minutesToClose ?? 999) <= policy.exitLeadMin;
      if (ret < -45 || ret > 45) { await store.put("shadow", s.id, { ...s, status: "cancelled", note: "The price moved too far to judge, probably a split." } satisfies Trade); continue; }
      if (ret > -policy.stopLossPct && ret < policy.targetPct && !due) continue;
      const done: Trade = { ...s, status: "closed", closedAt: now.toISOString(), avgSell: px, returnPct: ret, spyAtExit: spyQuote, exitReason: ret <= -policy.stopLossPct ? "stop-loss" : due ? "deadline" : "target" };
      await store.put("shadow", s.id, done); await score(done);
    }

    for (const x of dueExits({ trades: active(), positions, policy, session, minutesToClose: cur.minutesToClose, now, allSessions: sessions, windowSessions: win.sessions, reversedNews: reversed })) {
      const t = trades.get(x.tradeId)!;
      if (t.status === "selling" || t.qtyHeld < 1) continue;
      trades.set(t.id, await placeSell(store, broker, t, Math.floor(t.qtyHeld), { reason: x.reason, note: x.note, articleId: reversed.get(t.id)?.articleId }, alert)); sold++;
    }
    for (const c of capTrims({ trades: active(), positions, account, policy })) {
      const t = active().find((x) => x.ticker === c.ticker && x.status === "open");
      if (t) { trades.set(t.id, await placeSell(store, broker, t, Math.min(c.qty, Math.floor(t.qtyHeld)), null, alert)); await store.put("trade", t.id, { ...trades.get(t.id)!, note: c.why }); }
    }

    if (inWindow) {
      // News is assessed even while buying is paused, so the record shows what was considered.
      const unread = fetched.unassessed;
      if (unread.length) {
        try {
          const r = await analyst.assess(unread, policy); await cost(deps, "ai", r.usd, "news assessment");
          for (const s of r.signals) await store.put("signal", `${s.articleId}-${s.ticker}`, { ...s, id: `${s.articleId}-${s.ticker}`, pending: true, at: now.toISOString() });
          for (const a of unread) await store.put("meta", `assessed-${a.id}`, { at: now.toISOString() });
        } catch (e) { await alert("analyst", `The AI could not assess news, so nothing new was bought: ${errText(e)}`); }
      }
      const pending = (await store.all<Signal & { id: string; pending: boolean }>("signal")).filter((s) => s.pending);
      const articles = await store.all<Article>("article");
      const pick = selectSignals({ signals: pending, articles, trades: [...trades.values(), ...(await store.all<Trade>("shadow"))], decisions: await store.all<Decision>("decision"), sources: [...sources.values()], policy, now });
      const settle = async (s: Signal, outcome: Decision["outcome"], why: string) => {
        const id = `${s.articleId}-${s.ticker}`;
        await store.put("decision", id, { id, at: now.toISOString(), session: session.date, ticker: s.ticker, articleId: s.articleId, outcome, why } satisfies Decision);
        await store.put("signal", id, { ...s, id, pending: false });
      };
      for (const s of pick.skipped) {
        await settle(s.signal, "skipped", s.why);
        const px = s.shadow ? (await broker.quotes([s.signal.ticker])).get(s.signal.ticker)?.price : undefined;
        if (!s.shadow || !px) continue;
        const id = `S-${s.shadow.article.id.slice(-24)}-${s.signal.ticker}`;
        await store.put("shadow", id, { ...blank(id, s.signal.ticker, now), status: "open", issuer: s.signal.issuer, sector: s.signal.sector, articleIds: s.shadow.articles.map((a) => a.id), eventKey: s.shadow.eventKey, publishers: s.shadow.publishers, reason: s.signal.reason, confidence: s.signal.confidence, trustAtEntry: s.shadow.trust, entrySession: session.date, deadlineSession: deadlineFor(session.date, policy, sessions, win.sessions), avgBuy: px, spyAtEntry: spyQuote } satisfies Trade);
      }

      for (const c of pick.candidates) {
        const s = c.signal; const article = c.article;
        if (article.linkOk === null) { article.linkOk = await news.checkLink(article.url).catch(() => null); await store.put("article", article.id, article); }
        if (article.linkOk === false) { await settle(s, "skipped", "The news link does not open."); continue; }
        account = await broker.account(); positions = await broker.positions();
        const quote = (await broker.quotes([s.ticker])).get(s.ticker) ?? null; const asset = await broker.asset(s.ticker);
        const traded = await broker.dailyValue(s.ticker).catch(() => null);
        if (traded === null) continue;   // try again next run rather than guess
        if (traded < policy.minDailyValue) { await settle(s, "skipped", `${s.ticker} trades only about $${(traded / 1e6).toFixed(1)} million a day, below the $${(policy.minDailyValue / 1e6).toFixed(0)} million minimum.`); continue; }
        const size = sizeBuy({ signal: s, trades: [...trades.values()], positions, account, openOrders: await broker.openOrders(), quote, asset, policy: buyPolicy, trust: c.trust, session, now, isFinalSession: isFinal });
        if (!size.ok) { if (!size.temporary) await settle(s, "skipped", size.why); continue; }
        const id = `T-${article.id.replace(/[^a-zA-Z0-9]/g, "").slice(-24)}-${s.ticker}`;
        if (trades.has(id)) { await settle(s, "skipped", "Already traded on this news."); continue; }
        await store.put("meta", `checks-${id}`, { checks: [...size.checks, `Trades about $${(traded / 1e6).toFixed(0)} million a day`, article.linkOk === null ? "The news site blocks automated checks, so the link was not confirmed." : "The news link opens."] });
        const t: Trade = { ...blank(id, s.ticker, now), issuer: s.issuer, sector: s.sector, articleIds: c.articles.map((a) => a.id), eventKey: c.eventKey, publishers: c.publishers, reason: s.reason, risk: s.risk,
          expectedEffect: `${s.ticker} is expected to rise within ${policy.maxHoldSessions} trading days (${s.eventType}).`, confidence: s.confidence, trustAtEntry: c.trust,
          sizePct: Math.round((size.notional / account.equity) * 10000) / 100, capAtEntry: buyPolicy.capPct, entrySession: session.date, deadlineSession: deadlineFor(session.date, policy, sessions, win.sessions), qtyOrdered: size.qty, spyAtEntry: spyQuote };
        trades.set(id, await placeBuy(store, broker, t, alert)); await settle(s, "bought", s.reason); bought++;
        trades.set(id, await sync(trades.get(id)!));
      }
      if (![...trades.values()].some((t) => t.entrySession === session.date && t.qtyBought > 0)) {
        const why = policy.buyingPaused ? "Buying is paused by the current rules." : fetched.allFailed ? "No news source could be reached." : fetched.total === 0 ? "No new company news arrived." : "No news item met the standard for a trade.";
        await store.put("decision", `none-${session.date}`, { id: `none-${session.date}`, at: now.toISOString(), session: session.date, ticker: null, articleId: null, outcome: "no-trade", why } satisfies Decision);
      } else if (await store.get("decision", `none-${session.date}`)) await store.put("decision", `none-${session.date}`, { id: `none-${session.date}`, at: now.toISOString(), session: session.date, ticker: null, articleId: null, outcome: "skipped", why: "An earlier check found nothing; a trade was made later in the session." });
    }
  }

  for (const t of [...trades.values()]) if (t.status === "selling" || t.status === "buying") await sync(t);
  account = await broker.account(); positions = await broker.positions();
  if (cur.state === "open") await store.put("snapshot", now.toISOString(), { at: now.toISOString(), equity: account.equity, cash: account.cash, spy: spyQuote } satisfies Snapshot);
  await store.put("meta", "live", { at: now.toISOString(), account, positions, sessions, brokerReachable: true });
  for (const c of ["hosting", "data", "email"] as const) { const d = session?.date ?? now.toISOString().slice(0, 10); if (!(await store.get("cost", `${d}-${c}`))) await store.put("cost", `${d}-${c}`, { at: now.toISOString(), category: c, usd: 0, detail: "Free or existing plan" } satisfies CostRow); }

  // Reports: one before each session in the window, and a final one after the last close.
  const last = win.sessions.at(-1);
  if (session && inWindow && cur.state === "pre" && cur.minutesToOpen <= config.reportLeadMin) await report(deps, "daily", session.date, policy, sessions, account, positions, alert);
  else if (session && inWindow && cur.state === "open") await report(deps, "daily", session.date, policy, sessions, account, positions, alert);   // catch-up if the pre-open run was missed
  if (last && now.getTime() > Date.parse(last.close) + 5 * 60_000) await report(deps, "final", last.date, policy, sessions, account, positions, alert);
  return { ran: true, session: session?.date ?? null, state: cur.state, bought, sold, problems };
}

async function fetchNews(deps: Deps, alert: (k: string, t: string) => Promise<void>) {
  const { store, news, clock } = deps; const now = clock.now();
  const stored = await store.all<Article>("article"); const known = new Set(stored.map((a) => a.id));
  const r = await news.fetch(new Date(now.getTime() - 24 * 3600_000).toISOString());
  for (const f of r.failures) if (!r.articles.some((x) => x.feed === f.feed)) await alert(`feed-${f.feed}`, `News source "${f.feed}" failed: ${f.error.slice(0, 160)}. Other sources continue.`);
  const usable = r.articles.filter((a) => Date.parse(a.publishedAt) <= now.getTime());   // a future date can't support a trade
  const fresh = usable.filter((a) => !known.has(a.id));
  // A reworded story can arrive in a later run, so each new one is matched against what is already stored.
  const recent = stored.filter((a) => a.tickers.length && now.getTime() - Date.parse(a.publishedAt) < 4 * 86_400_000);
  for (const a of fresh) {
    const twin = a.tickers.length ? recent.find((b) => b.tickers.some((t) => a.tickers.includes(t)) && sameEvent(a, b)) : undefined;
    if (twin) a.eventKey = twin.eventKey;
    await store.put("article", a.id, a);
  }
  const done = new Set<string>(); for (const a of usable) if (await store.get("meta", `assessed-${a.id}`)) done.add(a.id);
  return { fresh, total: usable.length, allFailed: r.articles.length === 0 && r.failures.length > 0, unassessed: usable.filter((a) => a.tickers.length > 0 && !done.has(a.id)).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 60) };
}

/** Loads the exchange calendar once per run, only when an email needs it. */
function calendarOf({ broker, config }: Deps) {
  let cached: Promise<{ sessions: Session[]; window: Session[] }> | null = null;
  return () => (cached ??= broker.sessions(shift(config.start, -7), shift(config.end, 14)).then((sessions) => ({ sessions, window: buildWindow(config.start, config.end, sessions).sessions })));
}

const diffLines = (before: Partial<Policy>, after: Partial<Policy>) => Object.entries(after).map(([k, v]) => `- ${k}: ${JSON.stringify(before[k as keyof Policy])} -> ${JSON.stringify(v)}`);
const TRIMS = "Current holdings and unfilled buys that break the new rule will be sold, trimmed or dropped at the next check while the market is open.";

async function readMail(deps: Deps, policy: Policy, alert: (k: string, t: string) => Promise<void>): Promise<Policy> {
  const { mailbox, store, clock, analyst, config } = deps;
  const calendar = calendarOf(deps);
  let mails;
  try { mails = await mailbox.fetchNew(new Date(clock.now().getTime() - 3 * 86_400_000).toISOString()); }
  catch (e) { await alert("inbox", `The inbox can't be read, so rule changes may be delayed: ${errText(e)}`); return policy; }
  for (const m of mails.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))) {
    if (m.from.toLowerCase() === config.systemEmail || (await store.get("email", m.messageId))) continue;
    const now = clock.now(); const at = now.toISOString();
    const save = (verdict: EmailRecord["verdict"], why: string) => store.put("email", m.messageId, { id: m.messageId, at, from: m.from, subject: m.subject, verdict, why } satisfies EmailRecord);
    const reply = async (text: string) => { try { await mailbox.send({ to: config.trustedEmail, subject: `Re: ${m.subject}`, text, inReplyTo: m.messageId, key: `reply-${m.messageId}` }); } catch (e) { await alert("send", `A reply could not be sent: ${errText(e)}`); } };
    if (m.from.toLowerCase() !== config.trustedEmail) { await save("ignored", "Not from the address that controls the pilot."); continue; }
    const check = verifySender(m, config.trustedEmail);
    if (!check.ok) { await save("unauthenticated", check.why); await alert(`forged-${m.messageId}`, `An email claiming to be from the controlling address was ignored: ${check.why}`); continue; }
    const body = newText(m.body);
    if (body.forwarded) { await save("clarify", "Mainly a forwarded message."); await reply("I received a forwarded message and have not changed anything. Please write the new rule yourself if you want it applied."); continue; }
    let out;
    try { out = await analyst.readEmail(m.subject, body.text, policy, m.receivedAt); await cost(deps, "ai", out.usd, "email"); }
    catch (e) { await alert("analyst-mail", `An email could not be interpreted yet and will be retried: ${errText(e)}`); break; }   // stop here to keep emails in order
    const intent = out.intent;
    if (intent.kind === "clarify") { await save("clarify", intent.question); await reply(`I have not changed anything yet. ${intent.question}`); continue; }
    if (intent.kind === "question") { await save("answered", "Question; no rule changed."); await reply(intent.answer); continue; }
    if (intent.kind === "other") { await save("answered", intent.summary); continue; }

    // A change: when it starts and ends is read from the calendar, so a holiday or the pilot's end is handled.
    let start: Resolved | null = null, end: Resolved | null = null;
    if (intent.start || intent.end) {
      let cal;
      try { cal = await calendar(); }
      catch (e) { await alert("calendar-mail", `A dated rule change is waiting until the exchange calendar can be read: ${errText(e)}`); break; }
      const ctx = { receivedAt: m.receivedAt, now, sessions: cal.sessions, window: cal.window };
      if (intent.start) {
        start = resolveStart(intent.start, ctx);
        if (!start.ok) { await save("clarify", start.why); await reply(start.outside ? `I have not changed anything. ${start.why} If you still want it, please give a start inside the pilot or extend the pilot.` : `I have not changed anything yet. ${start.why}`); continue; }
      }
      if (intent.end) {
        end = resolveEnd(intent.end, start?.ok ? start.at : at, ctx);
        if (!end.ok) { await save("clarify", end.why); await reply(`I have not changed anything yet. ${end.why}`); continue; }
      }
    }
    const startsLater = !!start?.ok && !start.immediate;
    const notes = [...(start?.ok ? start.notes : []), ...(end?.ok ? end.notes : [])];
    let scheduled = await store.all<ScheduledRule>("scheduled");
    const put = async (r: ScheduledRule) => { await store.put("scheduled", r.id, r); scheduled = scheduled.map((x) => (x.id === r.id ? r : x)); };

    if (intent.cancel?.length) {
      const off = cancelPending(scheduled, intent.cancel, at);
      for (const r of off) await put(r);
      notes.push(off.length ? `Cancelled: ${off.map((r) => `the change due ${formatWhen(r.startsAt)} (${Object.keys(r.changes).join(", ")})`).join("; ")}.` : "There was no scheduled change to cancel.");
    }
    const sup = supersede(scheduled, Object.keys(intent.changes) as (keyof Policy)[], { messageId: m.messageId, receivedAt: m.receivedAt }, at);
    // A preview against today's rules: the same limits apply to a change now and to one that starts later.
    const r = applyChange(policy, intent.changes, now); const refused = [...r.refused, ...intent.unsupported];
    const changed = Object.keys(r.after).length > 0;
    if (changed || !Object.keys(intent.changes).length) { for (const u of sup.updated) await put(u); notes.push(...sup.notes); }
    const extra = [...notes.map((n) => `\n${n}`), refused.length ? `\nNot applied: ${refused.join("; ")}` : ""];

    if (!changed) {
      const cancelOnly = !Object.keys(intent.changes).length && intent.cancel?.length;
      await save(cancelOnly ? "applied" : "clarify", intent.summary);
      await reply([cancelOnly ? "Done." : "I did not change anything.", ...extra].filter(Boolean).join("\n"));
      continue;
    }
    const rec = (status: ScheduledRule["status"], changes: Partial<Policy>, startsAt: string): ScheduledRule => ({
      id: m.messageId, messageId: m.messageId, receivedAt: m.receivedAt, subject: m.subject, summary: intent.summary, changes, startsAt, endsAt: end?.ok ? end.at : null,
      startQuote: intent.start?.quote ?? "", endQuote: intent.end?.quote ?? "", status,
    });
    if (startsLater && start?.ok) {
      await store.put("scheduled", m.messageId, rec("pending", r.after, start.at));
      await save("scheduled", `${intent.summary} Starts ${formatWhen(start.at)}.`);
      const stricter = typeof r.after.capPct === "number" && r.after.capPct < policy.capPct;
      await reply([`Scheduled, not applied yet. From ${formatWhen(start.at)}:`, ...diffLines(r.before, r.after),
        end?.ok ? `Until ${formatWhen(end.at)}, after which the values above go back.` : "", "\nUntil then the current rules stay in force.",
        stricter ? "New buys before then are already sized to the lower limit, so they will not need trimming when it starts." : "",
        ...extra, `\nWhen it starts, ${TRIMS.charAt(0).toLowerCase()}${TRIMS.slice(1)}`].filter(Boolean).join("\n"));
      continue;
    }
    policy = r.policy; await store.put("policy", "active", policy);
    await store.put("rule", m.messageId, { id: m.messageId, at, messageId: m.messageId, summary: intent.summary, before: r.before, after: r.after, receivedAt: m.receivedAt, effectiveAt: at } satisfies RuleChange);
    if (end?.ok) await store.put("scheduled", m.messageId, { ...rec("active", r.after, at), activatedAt: at, revert: r.before });
    await save("applied", intent.summary);
    await reply(["Applied from now on:", ...diffLines(r.before, r.after), end?.ok ? `Until ${formatWhen(end.at)}, after which the values before this change come back.` : "", ...extra, `\n${TRIMS}`].filter(Boolean).join("\n"));
  }
  return policy;
}

/**
 * Starts and ends scheduled changes that are due. Each step writes its rule record before the policy, keyed so a
 * crash at any point is finished on the next run without applying anything twice.
 */
async function runSchedule(deps: Deps, policy: Policy): Promise<Policy> {
  const { store, clock, mailbox, config } = deps;
  const now = clock.now(); const at = now.toISOString();
  const tell = async (r: ScheduledRule, phase: "start" | "end", text: string) => {
    try { await mailbox.send({ to: config.trustedEmail, subject: `Re: ${r.subject ?? "Rule change"}`, text, inReplyTo: r.messageId, key: `scheduled-${phase}-${r.id}` }); } catch { /* the dashboard shows it */ }
  };
  for (const r of dueToStart(await store.all<ScheduledRule>("scheduled"), now)) {
    const id = `${r.id}#start`; let rule = await store.get<RuleChange>("rule", id);
    if (!rule) {
      const a = applyChange(policy, r.changes, now);
      rule = { id, at, messageId: r.messageId, summary: r.summary, before: a.before, after: a.after, receivedAt: r.receivedAt, effectiveAt: r.startsAt, phase: "start" };
      await store.put("rule", id, rule);
    }
    policy = { ...policy, ...rule.after }; await store.put("policy", "active", policy);
    await store.put("scheduled", r.id, { ...r, status: "active", activatedAt: at, ...(r.endsAt ? { revert: { ...rule.before, ...(r.revert ?? {}) } } : {}) } satisfies ScheduledRule);
    await tell(r, "start", ["Your scheduled change is now in force:", ...diffLines(rule.before, rule.after), r.endsAt ? `Until ${formatWhen(r.endsAt)}.` : "", `\n${TRIMS}`].filter(Boolean).join("\n"));
  }
  for (const r of dueToEnd(await store.all<ScheduledRule>("scheduled"), now)) {
    const id = `${r.id}#end`; let rule = await store.get<RuleChange>("rule", id);
    if (!rule) {
      // Only what this change set and nothing later has replaced goes back.
      const back = Object.fromEntries(Object.entries(r.revert ?? {}).filter(([k]) => JSON.stringify(policy[k as keyof Policy]) === JSON.stringify(r.changes[k as keyof Policy]))) as Partial<Policy>;
      const a = applyChange(policy, back, now);
      rule = { id, at, messageId: r.messageId, summary: `End of: ${r.summary}`, before: a.before, after: a.after, receivedAt: r.receivedAt, effectiveAt: r.endsAt!, phase: "end" };
      await store.put("rule", id, rule);
    }
    policy = { ...policy, ...rule.after }; await store.put("policy", "active", policy);
    await store.put("scheduled", r.id, { ...r, status: "ended", endedAt: at } satisfies ScheduledRule);
    await tell(r, "end", Object.keys(rule.after).length ? ["Your temporary change has ended. Back to:", ...diffLines(rule.before, rule.after)].join("\n") : "Your temporary change has ended. Nothing went back, because later emails had already changed those rules.");
  }
  return policy;
}

async function report(deps: Deps, kind: Report["kind"], date: string, policy: Policy, sessions: Session[], account: Awaited<ReturnType<Broker["account"]>>, positions: Awaited<ReturnType<Broker["positions"]>>, alert: (k: string, t: string) => Promise<void>) {
  const { store, mailbox, config, clock } = deps; const id = `${kind}-${date}`;
  const prior = await store.get<Report>("report", id); if (prior?.sentAt) return;
  const i = sessions.findIndex((s) => s.date === date); const previous = kind === "final" ? date : sessions[i - 1]?.date ?? null;
  const built = buildReport({ kind, session: date, previousSession: previous, now: clock.now(), config: { start: config.start, end: config.end, initialCapital: config.initialCapital, targetTrades: config.targetTrades, dashboardUrl: config.dashboardUrl },
    policy, account, positions, sessions, trades: await store.all<Trade>("trade"), articles: await store.all<Article>("article"), decisions: await store.all<Decision>("decision"), rules: await store.all<RuleChange>("rule"), emails: await store.all<EmailRecord>("email"), scheduled: await store.all<ScheduledRule>("scheduled"), costs: await store.all<CostRow>("cost") });
  const row: Report = { session: date, kind, sentAt: null, subject: built.subject, text: built.text, attempts: (prior?.attempts ?? 0) + 1 };
  try { await mailbox.send({ to: config.trustedEmail, subject: built.subject, text: built.text, key: `report-${id}` }); row.sentAt = clock.now().toISOString(); }
  catch (e) { await alert("report", `The ${kind} report for ${date} could not be sent and will be retried: ${errText(e)}`); }
  await store.put("report", id, row);
}

async function cost({ store, clock }: Deps, category: CostRow["category"], usd: number, detail: string) {
  const at = clock.now().toISOString(); await store.put("cost", `${at}-${category}-${Math.random().toString(36).slice(2, 8)}`, { at, category, usd, detail } satisfies CostRow);
}

function blank(id: string, ticker: string, now: Date): Trade {
  return { id, ticker, issuer: ticker, sector: "", status: "planned", articleIds: [], eventKey: id, publishers: [], reason: "", risk: "", expectedEffect: "", confidence: 0, trustAtEntry: 0, sizePct: 0, decidedAt: now.toISOString(), entrySession: "", deadlineSession: null,
    buyOrderId: `${id}-b`, sellOrderIds: [], qtyOrdered: 0, qtyBought: 0, qtyHeld: 0, avgBuy: null, avgSell: null, boughtAt: null, closedAt: null, exitReason: null, exitNote: null, exitArticleId: null, realisedPnl: 0, returnPct: null, spyAtEntry: null, spyAtExit: null, scoreChange: [], note: null };
}
function unexplained(id: string, ticker: string, qty: number, avg: number, date: string, now: Date): Trade {
  return { ...blank(id, ticker, now), status: "open", entrySession: date, deadlineSession: date, qtyOrdered: qty, qtyBought: qty, qtyHeld: qty, avgBuy: avg, boughtAt: now.toISOString(), exitReason: "unexplained-position", reason: "Shares found at the broker with no matching trade.", note: "Not opened by a news event; being sold." };
}
