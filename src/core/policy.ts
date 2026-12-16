import type { Policy } from "./types";
/** capPct and maxHoldSessions come from the brief. The rest are our own choices, sized so 20 trades fit in a short window. */
export const DEFAULT_POLICY: Policy = {
  capPct: 10, entryPct: 5, cashReservePct: 10, stopLossPct: 3, targetPct: 5, maxHoldSessions: 3,
  finalEntryCutoffMin: 60, exitLeadMin: 45, dailyLossPausePct: 5, maxArticleAgeHours: 24, maxGapPct: 8, minPrice: 5, minDailyValue: 10_000_000, minConfidence: 0.6,
  buyingPaused: false, closeAll: false, closeTickers: [], bannedTickers: [], bannedSectors: [], guidance: "",
};
