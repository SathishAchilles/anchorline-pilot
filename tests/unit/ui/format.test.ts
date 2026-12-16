import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY } from "../../../src/core/policy";
import type { Freshness } from "../../../src/server/dashboard-types";
import { familyFixtures, fixture, SCENARIOS, splitCents } from "../../../src/server/fixtures";
import { cost, costTotal, istDateTime, money, ruleKeys, safeUrl, sessionDate, signedMoney, signedPct, staleness } from "../../../src/ui/format";

const f = (o: Partial<Freshness> = {}): Freshness => ({
  asOf: "2026-12-16T18:00:00Z", checkedAt: "2026-12-16T18:30:00Z", marketOpen: true, brokerReachable: true, nextOpen: "2026-12-17T14:30:00Z",
  session: { date: "2026-12-16", open: "2026-12-16T14:30:00Z", close: "2026-12-16T21:00:00Z" }, ...o,
});

describe("links", () => {
  it("allows only plain web addresses", () => {
    expect(safeUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(safeUrl("http://example.com/")).toBe("http://example.com/");
    for (const bad of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "data:text/html,x", "ftp://x.y", "//x.y", "/a", "", null, "https://user:pw@example.com"]) expect(safeUrl(bad)).toBeNull();
  });
});
describe("numbers", () => {
  it("writes the sign and never a signed zero", () => {
    expect(signedMoney(12.3)).toBe("+$12.30"); expect(signedMoney(-4)).toBe("−$4.00"); expect(signedMoney(-0.001)).toBe("$0.00");
    expect(money(-1234.5)).toBe("−$1,234.50"); expect(signedPct(-0.001)).toBe("0.00%"); expect(signedPct(1)).toBe("+1.00%");
  });
  it("separates zero, tiny and missing costs", () => {
    expect(cost(0)).toBe("$0.00"); expect(cost(0.0012)).toBe("$0.0012"); expect(cost(null)).toBe("Not recorded");
    expect(costTotal({ ai: 1, hosting: 0, data: 0, email: 0.5 })).toBe(1.5); expect(costTotal({ ai: null, hosting: 0, data: 0, email: 0 })).toBeNull();
  });
});
describe("dates", () => {
  it("shows IST across midnight and leaves the US session date alone", () => {
    expect(istDateTime("2026-12-16T19:00:00Z")).toBe("17 Dec 2026, 00:30 IST"); expect(sessionDate("2026-12-16")).toBe("Wed 16 Dec");
  });
});
describe("staleness", () => {
  it("warns after 30 minutes, only while the market is open", () => {
    expect(staleness(f())).toBeNull(); expect(staleness(f({ asOf: "2026-12-16T17:59:00Z" }))).toBe("old");
    expect(staleness(f({ asOf: "2026-12-16T10:00:00Z", marketOpen: false }))).toBeNull(); expect(staleness(f({ asOf: null }))).toBe("old");
  });
  it("always warns when the broker is unreachable", () => expect(staleness(f({ marketOpen: false, brokerReachable: false }))).toBe("broker"));
  it("notices a tab left open, the close and the next open", () => {
    expect(staleness(f(), 2 * 60_000)).toBe("old"); expect(staleness(f(), 3 * 3_600_000)).toBeNull();
    expect(staleness(f({ marketOpen: false }), 21 * 3_600_000)).toBe("old");
  });
});
describe("fixtures", () => {
  it("has a label for every rule", () => expect([...ruleKeys].sort()).toEqual(Object.keys(DEFAULT_POLICY).sort()));
  it("splits to the cent", () => {
    expect(splitCents(100.01, [1, 1, 1]).reduce((a, b) => a + Math.round(b * 100), 0)).toBe(10001);
    const k = fixture("busy", { kind: "karthik" }); if (!k.ok) throw new Error();
    const all = familyFixtures(); expect(all).toHaveLength(14); expect(all.reduce((a, x) => a + x.sharePct, 0)).toBe(100);
    expect(all.reduce((a, x) => a + Math.round(x.value * 100), 0)).toBe(Math.round(k.data.portfolio!.total * 100));
  });
  it("gives every view the same as-of time", () => {
    for (const s of SCENARIOS.filter((x) => x !== "outage")) {
      const seen = ([{ kind: "home" }, { kind: "karthik" }, { kind: "anand" }, { kind: "family", token: "demo" }] as const).map((v) => { const r = fixture(s, v); return r.ok ? r.data.freshness.asOf : "failed"; });
      expect(new Set(seen).size).toBe(1);
    }
  });
});
