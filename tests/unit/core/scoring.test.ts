import { describe, expect, it } from "vitest";
import { applyOutcome, newSource, outcomeOf, scoreChangeOf } from "../../../src/core/scoring";
import type { SourceScore, Trade } from "../../../src/core/types";

const trade = (p: Partial<Trade> = {}): Trade => ({
  id: "t1", ticker: "ABC", issuer: `${p.ticker ?? "ABC"} Holdings`, sector: "Industrials", status: "open", articleIds: ["a1"], eventKey: "abc-contract", publishers: ["Example Wire"],
  reason: "Won a large contract.", risk: "", expectedEffect: "", confidence: 0.8, trustAtEntry: 0.6, sizePct: 4, decidedAt: "2026-12-16T16:00:00Z",
  entrySession: "2026-12-16", deadlineSession: "2026-12-18", buyOrderId: "c1", sellOrderIds: [], qtyOrdered: 40, qtyBought: 40, qtyHeld: 40,
  avgBuy: 100, avgSell: null, boughtAt: "2026-12-16T16:01:00Z", closedAt: null, exitReason: null, exitNote: null, exitArticleId: null,
  realisedPnl: 0, returnPct: null, spyAtEntry: 600, spyAtExit: null, scoreChange: [], note: null, ...p,
});

const AT = "2026-12-18T20:30:00Z";
const closed = (id: string, returnPct: number | null, p: Partial<Trade> = {}) => trade({ id, status: "closed", qtyHeld: 0, returnPct, spyAtEntry: 600, spyAtExit: 600, exitReason: "deadline", closedAt: AT, ...p });
const run = (results: Trade[], start: SourceScore[] = []) => results.reduce((s, t) => applyOutcome(s, t, AT), start);
const SHADOW = { qtyOrdered: 0, qtyBought: 0 };

describe("scoring", () => {
  it("SCORE-01 LRN-03 three losses then a win", () => {
    let s: SourceScore[] = [newSource("Example Wire")];
    const seen = [s[0]!.trust];
    for (const [n, r] of [-3, -3, -3, 5].entries()) { s = run([closed(`t${n}`, r)], s); seen.push(s[0]!.trust); }
    expect(seen.map((t) => t.toFixed(3))).toEqual(["0.600", "0.500", "0.429", "0.375", "0.444"]);
    expect(s[0]!.history.map((h) => h.outcome)).toEqual(["loss", "loss", "loss", "win"]);
  });
  it("regulators start at 4 of 5, others at 3 of 5", () => {
    expect(["SEC EDGAR", "Federal Reserve Board", "Example Wire"].map((p) => newSource(p).trust)).toEqual([0.8, 0.8, 0.6]);
  });
  it("SCORE-03 LRN-07 results are measured against SPY", () => {
    expect(outcomeOf(closed("t", -2, { spyAtExit: 582 }))).toBe("win");
    expect(outcomeOf(closed("t", 2, { spyAtExit: 618 }))).toBe("loss");
  });
  it("the neutral band includes exactly 0.5% either way", () => {
    expect([0.5, -0.5, 0.51, -0.51].map((r) => outcomeOf(closed("t", r)))).toEqual(["neutral", "neutral", "win", "loss"]);
    expect(outcomeOf(closed("t", 1.5, { spyAtExit: 606 }))).toBe("neutral");
    const [s] = run([closed("t", 0.2)]);
    expect(s).toMatchObject({ trust: 0.6, scored: 0 });
    expect(s!.history).toHaveLength(1);
  });
  it("SCORE-04 LRN-08 two sources share one loss", () => {
    const s = run([closed("t", -3, { publishers: ["One", "Two", "One"] })]);
    expect(s.map((x) => x.trust.toFixed(3))).toEqual(["0.545", "0.545"]);
  });
  it("SCORE-06 forced sales are not scored", () => {
    for (const exitReason of ["rule-change", "window-end", "unexplained-position"] as const) expect(run([closed("t", -9, { exitReason })])).toEqual([]);
  });
  it("SCORE-08 LRN-09 the same close counts once and reports the same change", () => {
    const first = applyOutcome([], closed("t", -3), AT);
    const restored = JSON.parse(JSON.stringify(first)) as SourceScore[];
    const second = applyOutcome(restored, closed("t", -3), AT);
    expect(second).toEqual(first);
    expect(scoreChangeOf(second, "t")).toEqual([{ publisher: "Example Wire", before: 0.6, after: 0.5 }]);
  });
  it("SCORE-07 paper-only calls let a weak source recover", () => {
    const low = run([1, 2, 3].map((n) => closed(`l${n}`, -3)));
    const back = run([closed("s1", 5, SHADOW)], low);
    expect([low[0]!.trust < 0.4, back[0]!.trust > 0.4, back[0]!.shadow]).toEqual([true, true, 1]);
  });
  it("LRN-05 trust rises gradually and stays below 1", () => {
    const s = run(Array.from({ length: 200 }, (_, n) => closed(`w${n}`, 5)));
    const steps = s[0]!.history.map((h) => h.trust);
    expect(steps.every((t, n) => t < 1 && t > (steps[n - 1] ?? 0.6))).toBe(true);
  });
  it("LRN-06 one loss does not block a source", () => expect(run([closed("t", -3)])[0]!.trust).toBeGreaterThanOrEqual(0.4));
  it("fault: unfinished trades, unfilled orders and missing prices are not scored", () => {
    expect(run([trade(), closed("a", null), closed("b", -3, { spyAtExit: null }), closed("c", -3, { qtyBought: 0 })])).toEqual([]);
  });
  it("does not change its input", () => {
    const s = [newSource("Example Wire")];
    run([closed("t", -3)], s);
    expect(s).toEqual([newSource("Example Wire")]);
  });
});
