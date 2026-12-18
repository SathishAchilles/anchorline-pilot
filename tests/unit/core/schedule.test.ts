import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY } from "../../../src/core/policy";
import { buyingPolicy, cancelPending, dueToEnd, dueToStart, formatWhen, parseWhen, quotedFrom, resolveEnd, resolveStart, supersede, type ScheduledRule, type When } from "../../../src/core/schedule";
import type { Session } from "../../../src/core/types";

const s = (date: string, close = "21:00"): Session => ({ date, open: `${date}T14:30:00Z`, close: `${date}T${close}:00Z` });
// 19-20 and 26-27 Dec are weekends, 24 Dec closes early and 25 Dec is a holiday.
const ALL = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23"].map((d) => s(d)).concat([s("2026-12-24", "18:00"), s("2026-12-28"), s("2026-12-29")]);
const WINDOW = ALL.filter((x) => x.date >= "2026-12-16" && x.date <= "2026-12-27");
const FRI_547_IST = "2026-12-18T12:17:00Z";            // Karthik's email: Fri 18 Dec, 5:47 pm IST, before the US open
const when = (quote: string, received = FRI_547_IST): When => { const r = parseWhen(quote, received); if (!r.ok) throw new Error(r.question); return r.when; };
const ask = (quote: string, received = FRI_547_IST) => { const r = parseWhen(quote, received); return r.ok ? null : r.question; };
const ctx = (receivedAt = FRI_547_IST, now = receivedAt, window = WINDOW) => ({ receivedAt, now: new Date(now), sessions: ALL, window });
const start = (quote: string, received = FRI_547_IST, now = received, window = WINDOW) => resolveStart(when(quote, received), ctx(received, now, window));
const rule = (o: Partial<ScheduledRule>): ScheduledRule => ({ id: "m1", messageId: "m1", receivedAt: FRI_547_IST, summary: "s", changes: { capPct: 5 }, startsAt: "2026-12-21T14:30:00Z", endsAt: null, startQuote: "", endQuote: "", status: "pending", ...o });

describe("reading when a change starts", () => {
  it("D-01 the email's own date is that US session, and nothing starts before it", () => {
    expect(when("From the US trading session of Monday 21 December 2026")).toMatchObject({ kind: "date", date: "2026-12-21" });
    expect(start("From the US trading session of Monday 21 December 2026")).toEqual({ ok: true, at: "2026-12-21T14:30:00.000Z", session: s("2026-12-21"), notes: [], immediate: false });
  });
  it("D-02 relative words count from when the email arrived, in Indian time", () => {
    expect(when("from tomorrow")).toMatchObject({ date: "2026-12-19" });
    expect(start("from tomorrow")).toMatchObject({ ok: true, at: "2026-12-21T14:30:00.000Z" });
    expect(when("starting Monday")).toMatchObject({ date: "2026-12-21" });
    expect(when("from Friday")).toMatchObject({ date: "2026-12-18" });
    expect(when("from next Friday")).toMatchObject({ date: "2026-12-25" });
    expect(start("from the next session")).toMatchObject({ at: "2026-12-18T14:30:00.000Z" });
    // Sent at 11 pm IST, while Friday's session is running.
    expect(start("from the next session", "2026-12-18T17:30:00Z")).toMatchObject({ at: "2026-12-21T14:30:00.000Z" });
    expect(start("after today's close", "2026-12-18T17:30:00Z")).toMatchObject({ at: "2026-12-21T14:30:00.000Z" });
    expect(start("after today's close")).toMatchObject({ at: "2026-12-21T14:30:00.000Z" });
  });
  it("D-03 a weekday that does not match the date is asked about", () => {
    expect(ask("from Monday 22 December")).toMatch(/Tue.*not a Monday/);
    expect(ask("from Tuesday 22 December")).toBeNull();
  });
  it("D-04 a date that reads both ways is asked about; one that cannot is not", () => {
    expect(ask("from 12/11")).toMatch(/could be read as/);
    expect(when("from 21/12")).toMatchObject({ date: "2026-12-21" });
    expect(when("from 12/21")).toMatchObject({ date: "2026-12-21" });
    expect(when("from 2026-12-21")).toMatchObject({ date: "2026-12-21" });
    // No year: the nearest such date, so early January means next year.
    expect(when("from 4 January")).toMatchObject({ date: "2027-01-04" });
    expect(when("from the 21st")).toMatchObject({ date: "2026-12-21" });
    expect(ask("from 31 November")).toMatch(/not a real date/);
    expect(ask("from December")).toMatch(/no day/);
  });
  it("D-05 a time needs a time zone, and either zone is converted", () => {
    expect(ask("from 2 pm on Monday 21 December")).toMatch(/time zone/);
    expect(when("from 2 pm ET on Monday 21 December")).toMatchObject({ date: "2026-12-21", at: "2026-12-21T19:00:00.000Z" });
    expect(when("from 9:30 pm IST on Monday 21 December")).toMatchObject({ at: "2026-12-21T16:00:00.000Z" });
    expect(start("from 2 pm ET on Monday 21 December")).toMatchObject({ ok: true, at: "2026-12-21T19:00:00.000Z", immediate: false });
  });
  it("D-06 only words that are really in the email count", () => {
    const text = "Hello,\n\nAfter today's committee review, the pilot's limit has changed. From the US trading session of Monday 21 December 2026, no single stock may be more than 5%.";
    expect(quotedFrom(text, "From the US trading session of Monday 21 December 2026")).toBe(true);
    expect(quotedFrom(text, "from the us trading session of monday 21 december 2026,")).toBe(true);
    expect(quotedFrom(text, "From Tuesday 22 December 2026")).toBe(false);
    expect(quotedFrom(text, "")).toBe(false);
  });
  it("D-07 no date, or 'now', means now", () => {
    expect(when("with immediate effect")).toEqual({ kind: "now", quote: "with immediate effect" });
    expect(start("from now")).toMatchObject({ ok: true, immediate: true, at: "2026-12-18T12:17:00.000Z" });
    expect(ask("soonish")).toMatch(/could not tell when/);
    // "may" here is a verb, not the month.
    expect(when("from Monday, as no stock may exceed 5%")).toMatchObject({ date: "2026-12-21" });
  });
});

describe("putting a start on the calendar", () => {
  it("D-08 a date already past applies now, and says so", () => {
    const r = start("from 17 December");
    expect(r).toMatchObject({ ok: true, immediate: true, at: "2026-12-18T12:17:00.000Z" });
    expect(r.ok && r.notes[0]).toMatch(/already passed when your email arrived/);
  });
  it("D-09 a weekend or holiday starts with the next session, which is named", () => {
    const r = start("from Christmas Day, 25 December", FRI_547_IST, FRI_547_IST, ALL.filter((x) => x.date >= "2026-12-16"));
    expect(r).toMatchObject({ ok: true, at: "2026-12-28T14:30:00.000Z", immediate: false });
    expect(r.ok && r.notes[0]).toMatch(/Fri 25 Dec is not a US trading day.*Mon 28 Dec/);
    expect(start("from Saturday 19 December")).toMatchObject({ at: "2026-12-21T14:30:00.000Z" });
  });
  it("D-10 a start after the pilot's last session is refused, never scheduled", () => {
    expect(start("from Monday 28 December")).toMatchObject({ ok: false, outside: true });
    const short = ALL.filter((x) => x.date >= "2026-12-16" && x.date <= "2026-12-19");
    expect(start("From the US trading session of Monday 21 December 2026", FRI_547_IST, FRI_547_IST, short)).toMatchObject({ ok: false, outside: true, why: expect.stringMatching(/never take effect/) });
  });
  it("D-11 a date means 9:30 am New York, not midnight in India", () => {
    expect(start("from Monday 21 December")).toMatchObject({ at: "2026-12-21T14:30:00.000Z" });
    expect(formatWhen("2026-12-21T14:30:00Z")).toBe("Mon 21 Dec, 9:30 am ET (8:00 pm IST)");
  });
  it("D-21 an email read after its start date applies at once, with both times on record", () => {
    const r = start("from the next session", FRI_547_IST, "2026-12-18T16:00:00Z");
    expect(r).toMatchObject({ ok: true, immediate: true, at: "2026-12-18T16:00:00.000Z" });
    expect(r.ok && r.notes[0]).toMatch(/only read now/);
  });
});

describe("temporary changes", () => {
  it("D-12 an end lasts to the close of the named day; 'today only' to today's close", () => {
    expect(resolveEnd(when("until Wednesday"), "2026-12-21T14:30:00Z", ctx())).toMatchObject({ ok: true, at: "2026-12-23T21:00:00.000Z" });
    expect(resolveEnd(when("for today only", "2026-12-18T15:00:00Z"), "2026-12-18T15:00:00Z", ctx("2026-12-18T15:00:00Z"))).toMatchObject({ ok: true, at: "2026-12-18T21:00:00.000Z" });
    expect(resolveEnd(when("until 2 pm ET on Tuesday 22 December"), "2026-12-21T14:30:00Z", ctx())).toMatchObject({ ok: true, at: "2026-12-22T19:00:00.000Z" });
  });
  it("D-13 an end before the start is asked about; one after the pilot is cut to its end", () => {
    expect(resolveEnd(when("until Friday 18 December"), "2026-12-21T14:30:00Z", ctx())).toMatchObject({ ok: false, why: expect.stringMatching(/not after the start/) });
    const r = resolveEnd(when("until 31 December"), "2026-12-21T14:30:00Z", ctx());
    expect(r).toMatchObject({ ok: true, at: "2026-12-24T18:00:00.000Z" });
    expect(r.ok && r.notes[0]).toMatch(/end of the pilot/);
  });
});

describe("several emails", () => {
  it("D-14 D-16 the newest email wins per field, whether it starts now or later", () => {
    const earlier = rule({ changes: { capPct: 5, stopLossPct: 2 } });
    const r = supersede([earlier], ["capPct"], { messageId: "m2", receivedAt: "2026-12-18T13:00:00Z" }, "2026-12-18T13:00:00Z");
    expect(r.updated).toEqual([{ ...earlier, changes: { stopLossPct: 2 } }]);
    expect(r.notes[0]).toMatch(/no longer sets capPct/);
    const only = supersede([rule({})], ["capPct"], { messageId: "m2", receivedAt: "2026-12-18T13:00:00Z" }, "x");
    expect(only.updated[0]).toMatchObject({ status: "cancelled", changes: {} });
    // An older email never overrides a newer one, and other fields are untouched.
    expect(supersede([rule({ receivedAt: "2026-12-18T14:00:00Z" })], ["capPct"], { messageId: "m2", receivedAt: "2026-12-18T13:00:00Z" }, "x").updated).toEqual([]);
    expect(supersede([rule({})], ["stopLossPct"], { messageId: "m2", receivedAt: "2026-12-18T13:00:00Z" }, "x").updated).toEqual([]);
    // A running temporary change no longer restores a field a later email set.
    const temp = rule({ status: "active", endsAt: "2026-12-23T21:00:00Z", revert: { capPct: 10, stopLossPct: 3 } });
    expect(supersede([temp], ["capPct"], { messageId: "m2", receivedAt: "2026-12-18T13:00:00Z" }, "x").updated[0]!.revert).toEqual({ stopLossPct: 3 });
  });
  it("D-15 a cancel calls off pending changes by field, or all of them", () => {
    const a = rule({ id: "a" }), b = rule({ id: "b", changes: { stopLossPct: 2 } }), c = rule({ id: "c", status: "active" });
    expect(cancelPending([a, b, c], ["capPct"], "t").map((r) => r.id)).toEqual(["a"]);
    expect(cancelPending([a, b, c], ["all"], "t").map((r) => [r.id, r.status])).toEqual([["a", "cancelled"], ["b", "cancelled"]]);
  });
  it("D-17 changes due together start in the order the emails arrived", () => {
    const late = rule({ id: "late", receivedAt: "2026-12-18T13:00:00Z" }), early = rule({ id: "early" }), later = rule({ id: "later", startsAt: "2026-12-22T14:30:00Z" });
    expect(dueToStart([late, later, early], new Date("2026-12-21T14:31:00Z")).map((r) => r.id)).toEqual(["early", "late"]);
    expect(dueToStart([late], new Date("2026-12-21T14:29:00Z"))).toEqual([]);
    expect(dueToEnd([rule({ status: "active", endsAt: "2026-12-21T21:00:00Z" })], new Date("2026-12-21T21:00:00Z"))).toHaveLength(1);
  });
  it("D-20 buys before a lower limit starts are sized to it; a higher one waits", () => {
    expect(buyingPolicy(DEFAULT_POLICY, [rule({})], "2026-12-24T18:00:00Z")).toMatchObject({ capPct: 5, entryPct: Math.min(DEFAULT_POLICY.entryPct, 5) });
    expect(buyingPolicy(DEFAULT_POLICY, [rule({ changes: { capPct: 15 } })], null).capPct).toBe(DEFAULT_POLICY.capPct);
    expect(buyingPolicy(DEFAULT_POLICY, [rule({ status: "cancelled" })], null).capPct).toBe(DEFAULT_POLICY.capPct);
  });
});
