import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY } from "../../../src/core/policy";
import type { Session } from "../../../src/core/types";
import { buildWindow, currentSession, deadlineFor, sessionOf } from "../../../src/core/window";
import { pilotEnd } from "../../../src/server/config";

const s = (date: string, close = "21:00"): Session => ({ date, open: `${date}T14:30:00Z`, close: `${date}T${close}:00Z` });
// 24 Dec 2026 closes early, 25 Dec is a holiday, 19-20 and 26-27 are weekends.
const ALL = [s("2026-12-16"), s("2026-12-17"), s("2026-12-18"), s("2026-12-21"), s("2026-12-22"), s("2026-12-23"), s("2026-12-24", "18:00"), s("2026-12-28"), s("2026-12-29")];
const at = (iso: string) => new Date(iso);
const days = (start: string, end: string) => buildWindow(start, end, ALL).sessions.map((x) => x.date);

describe("window", () => {
  it("CLK-10 start to the Sunday of the following week, both ends included", () => {
    expect(days("2026-12-16", pilotEnd("2026-12-16"))).toEqual(["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
    expect(days("2026-12-18", pilotEnd("2026-12-18"))).toEqual(["2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
  });
  it("CLK-04 weekends and holidays are closed and never counted", () => {
    expect(days("2026-12-23", "2026-12-26")).toEqual(["2026-12-23", "2026-12-24"]);
    for (const t of ["2026-12-19T16:00:00Z", "2026-12-25T16:00:00Z"]) expect(currentSession(ALL, at(t)).state).toBe("closed");
    expect(currentSession(ALL, at("2026-12-25T16:00:00Z")).session?.date).toBe("2026-12-28");
    expect(deadlineFor("2026-12-23", DEFAULT_POLICY, ALL, ALL)).toBe("2026-12-28");
  });
  it("CLK-05 minutes to close follow an early close", () => {
    expect(currentSession(ALL, at("2026-12-24T17:15:00Z"))).toMatchObject({ state: "open", minutesToClose: 45, minutesToOpen: 0 });
    expect(currentSession(ALL, at("2026-12-24T18:00:00Z"))).toMatchObject({ state: "post", minutesToClose: 0 });
  });
  it("CLK-03 a fill at 01:15 IST belongs to the session that opened the evening before", () => {
    expect(sessionOf("2026-12-18T01:15:00+05:30", ALL)).toBe("2026-12-17");
    expect(sessionOf("2026-12-19T01:15:00+05:30", ALL)).toBe("2026-12-18");
  });
  it("sessionOf: closing-auction seconds count, weekends and bad input do not", () => {
    expect(sessionOf("2026-12-17T21:00:04Z", ALL)).toBe("2026-12-17");
    expect(sessionOf("2026-12-18T01:30:00Z", ALL)).toBe("2026-12-17");
    expect(sessionOf("2026-12-19T16:00:00Z", ALL)).toBeNull();
    expect(sessionOf("rubbish", ALL)).toBeNull();
  });
  it("pre, open and post boundaries", () => {
    expect(currentSession(ALL, at("2026-12-17T14:29:00Z"))).toMatchObject({ state: "pre", minutesToOpen: 1, minutesToClose: 0 });
    expect(currentSession(ALL, at("2026-12-17T14:30:00Z"))).toMatchObject({ state: "open", minutesToClose: 390 });
    expect(currentSession(ALL, at("2026-12-18T02:00:00Z"))).toMatchObject({ state: "post", session: ALL[1] });
    expect(currentSession([], at("2026-12-17T15:00:00Z"))).toEqual({ session: null, state: "closed", minutesToOpen: Infinity, minutesToClose: 0 });
  });
  it("EXIT-04 bought Friday, sold by Tuesday", () => expect(deadlineFor("2026-12-18", DEFAULT_POLICY, ALL, ALL)).toBe("2026-12-22"));
  it("CLOSE-06 EXIT-10 the last window session wins when it is earlier", () => {
    expect(deadlineFor("2026-12-18", DEFAULT_POLICY, ALL, ALL.slice(2, 4))).toBe("2026-12-21");
  });
  it("IN-04 a one-day limit means the buy day", () => expect(deadlineFor("2026-12-18", { ...DEFAULT_POLICY, maxHoldSessions: 1 }, ALL, ALL)).toBe("2026-12-18"));
  it("fault: a reversed window is refused", () => expect(() => buildWindow("2026-12-18", "2026-12-16", ALL)).toThrow(/before it starts/));
});
