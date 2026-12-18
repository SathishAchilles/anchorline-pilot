import { beforeEach, describe, expect, it } from "vitest";
import { FakeAnalyst, FakeBroker, FakeClock, FakeMailbox, FakeNews } from "../fakes";
import { MemoryStore } from "../../src/server/store";
import { tick, type Deps } from "../../src/server/tick";
import { loadDashboard } from "../../src/server/dashboard-live";
import { DEFAULT_POLICY } from "../../src/core/policy";
import type { MailIntent } from "../../src/core/ports";
import type { ScheduledRule, When } from "../../src/core/schedule";
import type { EmailRecord, Policy, Report, RuleChange, Trade } from "../../src/core/types";

// Fri 18 Dec 2026, 5:47 pm IST: when Karthik's dated email arrived. The pilot runs 16-27 Dec; 24 Dec closes early, 25 Dec is a holiday.
const TRUSTED = "head@office.example";
const FRI_547_IST = "2026-12-18T12:17:00Z";
const MON_OPEN = "2026-12-21T14:30:00Z";
let clock: FakeClock, broker: FakeBroker, news: FakeNews, analyst: FakeAnalyst, mailbox: FakeMailbox, store: MemoryStore, deps: Deps;

beforeEach(async () => {
  clock = new FakeClock("2026-12-17T14:00:00Z"); broker = new FakeBroker(clock, { holidays: ["2026-12-25"], earlyCloses: ["2026-12-24"] }); news = new FakeNews(clock); analyst = new FakeAnalyst(); mailbox = new FakeMailbox(clock);
  store = new MemoryStore(() => clock.now().getTime());
  deps = { clock, broker, news, analyst, mailbox, store, config: { start: "2026-12-16", end: "2026-12-27", trustedEmail: TRUSTED, systemEmail: "bot@pilot.example", initialCapital: 100_000, targetTrades: 20, reportLeadMin: 75, testMode: true, dashboardUrl: "https://pilot.example" } };
  broker.setPrice("SPY", 600); for (const t of ["AAAA", "AAAB", "AAAC"]) broker.setPrice(t, 50);
  // Rules as they were before the email: 10% a stock, and buys big enough to break a 5% limit.
  await store.put("policy", "active", { ...DEFAULT_POLICY, capPct: 10, entryPct: 8 });
});

const at = async (iso: string) => { clock.set(iso); return tick(deps); };
const policy = async () => (await store.get<Policy>("policy", "active"))!;
const scheduled = () => store.all<ScheduledRule>("scheduled");
const rules = () => store.all<RuleChange>("rule");
const held = (t: string) => broker.held(t) * 50;
const lastReply = () => mailbox.sent.filter((m) => m.subject.startsWith("Re:")).at(-1)?.text ?? "";
let n = 0;
function buyNews(ticker: string) {
  const a = news.publish({ headline: `${ticker} wins contract number ${++n} worth $${n}00 million`, tickers: [ticker], publisher: `Wire ${n}` });
  analyst.onArticle(a.id, { ticker, sector: "Industrials", confidence: 0.8 });
}
const date = (quote: string, d: string): When => ({ kind: "date", quote, date: d });
const change = (changes: Partial<Policy>, o: Partial<Extract<MailIntent, { kind: "change" }>> = {}): MailIntent => ({ kind: "change", changes, summary: "Rule change", unsupported: [], start: null, end: null, cancel: [], ...o });
function email(match: string, intent: MailIntent, receivedAt = FRI_547_IST) {
  analyst.onEmail(match, intent);
  return mailbox.receive({ from: TRUSTED, subject: `Change to pilot conditions ${++n}`, body: `${match}\n\nKarthik`, receivedAt });
}
const MONDAY = (changes: Partial<Policy> = { capPct: 5 }, match = "5% from Monday") => email(match, change(changes, { start: date("From the US trading session of Monday 21 December 2026", "2026-12-21") }));

describe("a change dated for later", () => {
  it("D-01 D-19 D-22 D-24 waits for Monday's open, then trims what is held, and says so both times", async () => {
    buyNews("AAAA"); await at("2026-12-17T14:35:00Z");
    expect(held("AAAA") / 100_000).toBeGreaterThan(0.06);
    MONDAY(); await at("2026-12-18T12:20:00Z");

    expect((await policy()).capPct).toBe(10);
    expect(await scheduled()).toMatchObject([{ status: "pending", changes: { capPct: 5 }, startsAt: "2026-12-21T14:30:00.000Z" }]);
    expect((await store.all<EmailRecord>("email"))[0]).toMatchObject({ verdict: "scheduled" });
    expect(lastReply()).toMatch(/Scheduled, not applied yet\. From Mon 21 Dec, 9:30 am ET \(8:00 pm IST\):\n- capPct: 10 -> 5/);
    expect(lastReply()).toMatch(/Until then the current rules stay in force/);

    // Friday's session still runs under 10%: nothing is trimmed early.
    const before = broker.held("AAAA"); await at("2026-12-18T15:00:00Z"); expect(broker.held("AAAA")).toBe(before);
    await at("2026-12-21T14:25:00Z"); expect((await policy()).capPct).toBe(10);

    await at("2026-12-21T14:35:00Z");
    expect((await policy()).capPct).toBe(5);
    expect(await rules()).toMatchObject([{ phase: "start", before: { capPct: 10 }, after: { capPct: 5 }, effectiveAt: "2026-12-21T14:30:00.000Z", receivedAt: FRI_547_IST }]);
    await at("2026-12-21T14:40:00Z");
    const a = await broker.account(); expect(held("AAAA") / a.equity).toBeLessThanOrEqual(0.05 + 1e-9);
    expect(mailbox.sent.some((m) => m.text.startsWith("Your scheduled change is now in force:\n- capPct: 10 -> 5"))).toBe(true);
    // The trade is judged against the limit in force when it was bought.
    expect((await store.all<Trade>("trade")).find((t) => t.ticker === "AAAA")).toMatchObject({ capAtEntry: 10 });
  });

  it("D-18 starts exactly once, even after a crash between the record and the rules", async () => {
    MONDAY(); await at("2026-12-18T12:20:00Z");
    const [r] = await scheduled();
    // A run that wrote the rule record and then died before saving the rules.
    await store.put("rule", `${r!.id}#start`, { id: `${r!.id}#start`, at: MON_OPEN, messageId: r!.messageId, summary: "s", before: { capPct: 10 }, after: { capPct: 5 }, phase: "start" } satisfies RuleChange);
    await at("2026-12-21T14:35:00Z"); await at("2026-12-21T14:40:00Z"); await at("2026-12-21T14:45:00Z");
    expect((await policy()).capPct).toBe(5);
    expect(await rules()).toHaveLength(1);
    expect(mailbox.sent.filter((m) => m.text.startsWith("Your scheduled change is now in force"))).toHaveLength(1);
    expect((await scheduled())[0]).toMatchObject({ status: "active" });
  });

  it("D-20 buys made before the lower limit starts are already sized to it", async () => {
    MONDAY(); await at("2026-12-18T12:20:00Z");
    buyNews("AAAB"); await at("2026-12-18T14:35:00Z");
    expect(held("AAAB")).toBeGreaterThan(0);
    expect(held("AAAB") / (await broker.account()).equity).toBeLessThanOrEqual(0.05 + 1e-9);
    expect((await store.all<Trade>("trade")).find((t) => t.ticker === "AAAB")).toMatchObject({ capAtEntry: 5 });
  });

  it("D-23 the report before Monday's open and the dashboard list it as waiting", async () => {
    MONDAY(); await at("2026-12-18T12:20:00Z");
    const d = await loadDashboard(store, deps.config, { kind: "karthik" }, clock.now());
    if (!d.ok || d.data.kind !== "karthik") throw new Error("no dashboard");
    expect(d.data.scheduledRules).toMatchObject([{ changes: { capPct: 5 }, startsAt: "2026-12-21T14:30:00.000Z" }]);
    await at("2026-12-21T13:20:00Z");
    const monday = (await store.all<Report>("report")).find((r) => r.session === "2026-12-21")!;
    expect(monday.text).toMatch(/Rule changes waiting to start[\s\S]*From Mon 21 Dec, 9:30 am ET \(8:00 pm IST\)/);
  });

  it("D-09 a weekend date starts with Monday's session, and the reply says why", async () => {
    email("5% from Saturday", change({ capPct: 5 }, { start: date("from Saturday 19 December", "2026-12-19") }));
    await at("2026-12-18T12:20:00Z");
    expect(await scheduled()).toMatchObject([{ startsAt: "2026-12-21T14:30:00.000Z" }]);
    expect(lastReply()).toMatch(/Sat 19 Dec is not a US trading day, so it starts with the Mon 21 Dec session/);
  });
});

describe("dates that do not fit", () => {
  it("D-10 a start after the pilot ends changes nothing and says it would never apply", async () => {
    deps.config = { ...deps.config, end: "2026-12-19" };
    MONDAY(); await at("2026-12-18T12:20:00Z");
    expect((await policy()).capPct).toBe(10); expect(await scheduled()).toEqual([]);
    expect(lastReply()).toMatch(/I have not changed anything\. That is after the pilot's last trading session.*never take effect/);
    expect((await store.all<EmailRecord>("email"))[0]).toMatchObject({ verdict: "clarify" });
  });
  it("D-08 a date already past applies at once", async () => {
    email("5% from 17 December", change({ capPct: 5 }, { start: date("from 17 December", "2026-12-17") }));
    await at("2026-12-18T12:20:00Z");
    expect((await policy()).capPct).toBe(5); expect(lastReply()).toMatch(/Applied from now on[\s\S]*already passed when your email arrived/);
  });
  it("D-21 an email read late, after its start, applies at once with both times recorded", async () => {
    email("5% from the next session", change({ capPct: 5 }, { start: { kind: "next-session", quote: "from the next session" } }));
    mailbox.readError = new Error("expired"); await at("2026-12-18T14:00:00Z");
    mailbox.readError = null; await at("2026-12-18T15:00:00Z");
    expect((await policy()).capPct).toBe(5);
    expect(await rules()).toMatchObject([{ receivedAt: FRI_547_IST, effectiveAt: "2026-12-18T15:00:00.000Z" }]);
    expect(lastReply()).toMatch(/only read now/);
  });
  it("D-13 an end before the start is asked about, and nothing changes", async () => {
    email("5% from Monday until Friday", change({ capPct: 5 }, { start: date("from Monday 21 December", "2026-12-21"), end: date("until Friday 18 December", "2026-12-18") }));
    await at("2026-12-18T12:20:00Z");
    expect((await policy()).capPct).toBe(10); expect(await scheduled()).toEqual([]); expect(lastReply()).toMatch(/not after the start/);
  });
  it("a dated email waits, in order, while the calendar cannot be read", async () => {
    MONDAY(); broker.failSessions = new Error("timeout"); await at("2026-12-18T12:20:00Z").catch(() => undefined);
    expect(await scheduled()).toEqual([]); expect(await store.all<EmailRecord>("email")).toEqual([]);
    broker.failSessions = null; await at("2026-12-18T12:25:00Z");
    expect(await scheduled()).toHaveLength(1);
  });
});

describe("temporary changes", () => {
  it("D-12 a change until Tuesday goes back after Tuesday's close", async () => {
    email("5% until Tuesday", change({ capPct: 5 }, { end: date("until Tuesday", "2026-12-22") }), "2026-12-21T15:00:00Z");
    await at("2026-12-21T15:05:00Z");
    expect((await policy()).capPct).toBe(5); expect(lastReply()).toMatch(/Until Tue 22 Dec, 4:00 pm ET/);
    await at("2026-12-22T20:55:00Z"); expect((await policy()).capPct).toBe(5);
    await at("2026-12-22T21:05:00Z"); expect((await policy()).capPct).toBe(10);
    expect((await rules()).map((r) => [r.phase ?? "now", r.after.capPct])).toEqual(expect.arrayContaining([["now", 5], ["end", 10]]));
    expect(mailbox.sent.some((m) => m.text.startsWith("Your temporary change has ended. Back to:\n- capPct: 5 -> 10"))).toBe(true);
  });
  it("D-12 D-14 a later email's value is kept when the temporary change ends", async () => {
    email("5% until Tuesday", change({ capPct: 5 }, { end: date("until Tuesday", "2026-12-22") }), "2026-12-21T15:00:00Z"); await at("2026-12-21T15:05:00Z");
    email("7% now", change({ capPct: 7 }), "2026-12-21T16:00:00Z"); await at("2026-12-21T16:05:00Z");
    await at("2026-12-22T21:05:00Z"); expect((await policy()).capPct).toBe(7);
  });
});

describe("several emails", () => {
  it("D-14 a later dated change to the same field replaces the earlier one", async () => {
    MONDAY(); await at("2026-12-18T12:20:00Z");
    email("6% from Tuesday", change({ capPct: 6 }, { start: date("from Tuesday 22 December", "2026-12-22") }), "2026-12-18T13:00:00Z"); await at("2026-12-18T13:05:00Z");
    expect(lastReply()).toMatch(/no longer sets capPct, so it is cancelled/);
    await at("2026-12-21T14:35:00Z"); expect((await policy()).capPct).toBe(10);
    await at("2026-12-22T14:35:00Z"); expect((await policy()).capPct).toBe(6);
  });
  it("D-16 a later change that applies now also replaces the dated one", async () => {
    MONDAY(); await at("2026-12-18T12:20:00Z");
    email("8% now", change({ capPct: 8 }), "2026-12-18T13:00:00Z"); await at("2026-12-18T13:05:00Z");
    expect((await policy()).capPct).toBe(8);
    await at("2026-12-21T14:35:00Z"); expect((await policy()).capPct).toBe(8);
  });
  it("D-15 a cancel calls the dated change off", async () => {
    MONDAY(); await at("2026-12-18T12:20:00Z");
    email("cancel Monday", change({}, { cancel: ["capPct"] }), "2026-12-18T13:00:00Z"); await at("2026-12-18T13:05:00Z");
    expect(lastReply()).toMatch(/^Done\.\n\nCancelled: the change due Mon 21 Dec/);
    expect((await scheduled())[0]).toMatchObject({ status: "cancelled" });
    await at("2026-12-21T14:35:00Z"); expect((await policy()).capPct).toBe(10);
    email("cancel again", change({}, { cancel: ["all"] }), "2026-12-21T15:00:00Z"); await at("2026-12-21T15:05:00Z");
    expect(lastReply()).toMatch(/no scheduled change to cancel/);
  });
  it("D-17 two changes due together both start, in the order they arrived", async () => {
    MONDAY({ capPct: 5 }, "first");
    email("second", change({ stopLossPct: 2 }, { start: date("from Monday 21 December", "2026-12-21") }), "2026-12-18T13:00:00Z");
    await at("2026-12-18T13:05:00Z"); await at("2026-12-21T14:35:00Z");
    expect(await policy()).toMatchObject({ capPct: 5, stopLossPct: 2 });
    expect((await rules()).sort((a, b) => a.at.localeCompare(b.at) || (a.receivedAt ?? "").localeCompare(b.receivedAt ?? "")).map((r) => Object.keys(r.after)[0])).toEqual(["capPct", "stopLossPct"]);
  });
});
