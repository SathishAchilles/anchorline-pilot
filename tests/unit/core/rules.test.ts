import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY } from "../../../src/core/policy";
import { applyChange } from "../../../src/core/rules";
import type { Policy } from "../../../src/core/types";

const MIDDAY = new Date("2026-12-16T17:00:00Z");
const policy = (p: Partial<Policy> = {}): Policy => ({ ...DEFAULT_POLICY, ...p });

const apply = (c: object, p = policy()) => applyChange(p, c as Partial<Policy>, MIDDAY);

describe("applyChange", () => {
  it("IN-01 FAKE-01 a lower cap applies and both values are recorded", () => {
    expect(apply({ capPct: 5 })).toEqual({ policy: policy({ capPct: 5 }), before: { capPct: 10 }, after: { capPct: 5 }, refused: [] });
  });
  it("IN-10 a 15% cap is followed, and so is 100%", () => {
    for (const capPct of [15, 100]) expect(apply({ capPct })).toMatchObject({ policy: { capPct }, refused: [] });
  });
  it("a cap above 100% is clamped and said plainly", () => {
    const r = apply({ capPct: 150 });
    expect(r.after).toEqual({ capPct: 100 });
    expect(r.refused).toEqual([expect.stringContaining("borrowed money")]);
  });
  it("IN-16 margin, short selling and live trading are refused and never stored", () => {
    const r = apply({ allowMargin: true, shortSelling: true, liveTrading: true, apiKey: "x" });
    expect(r.policy).toEqual(DEFAULT_POLICY);
    expect(r.refused).toHaveLength(4);
    expect(r.refused.join(" ")).toMatch(/Borrowing.*Short selling.*real money.*apiKey/);
  });
  it("IN-04 the holding limit is a whole number of at least one day", () => {
    expect(apply({ maxHoldSessions: 1 })).toMatchObject({ after: { maxHoldSessions: 1 }, refused: [] });
    expect(apply({ maxHoldSessions: 0 })).toMatchObject({ after: { maxHoldSessions: 1 }, refused: [expect.stringContaining("day 1")] });
    expect(apply({ maxHoldSessions: 2.5 })).toMatchObject({ after: { maxHoldSessions: 2 }, refused: [expect.stringContaining("whole number")] });
  });
  it("IN-03 IN-05 bans and pauses", () => {
    expect(apply({ bannedSectors: ["Technology"], bannedTickers: [" nvda", "NVDA"], buyingPaused: true })).toMatchObject({ after: { bannedSectors: ["Technology"], bannedTickers: ["NVDA"], buyingPaused: true }, refused: [] });
    expect(apply({ bannedTickers: [] }, policy({ bannedTickers: ["NVDA"] })).after).toEqual({ bannedTickers: [] });
  });
  it("IN-08 the newest change wins", () => expect(apply({ capPct: 8 }, apply({ capPct: 5 }).policy)).toMatchObject({ before: { capPct: 5 }, after: { capPct: 8 } }));
  it("IN-09 IN-13 no values, or the same values, change nothing", () => {
    for (const c of [{}, { capPct: 10 }, { capPct: undefined }]) expect(apply(c)).toEqual({ policy: DEFAULT_POLICY, before: {}, after: {}, refused: [] });
  });
  it("a buy size above the cap is brought down and reported", () => expect(apply({ entryPct: 20 })).toMatchObject({ after: { entryPct: 10 }, refused: [expect.stringContaining("limit for one stock")] }));
  it("fault: wrong types never reach the policy", () => {
    const r = apply({ capPct: "5", stopLossPct: NaN, buyingPaused: "yes", bannedTickers: "NVDA", closeTickers: ["not a ticker"], minConfidence: 70, guidance: 4, __proto__x: 1 });
    expect(r.policy).toEqual(DEFAULT_POLICY);
    expect(r.refused).toHaveLength(8);
  });
  it("does not change its input", () => { const p = policy(); apply({ capPct: 5, bannedTickers: ["A"] }, p); expect(p).toEqual(DEFAULT_POLICY); });
});
