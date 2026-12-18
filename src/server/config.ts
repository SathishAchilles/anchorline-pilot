import { z } from "zod";
import type { SessionDate } from "../core/types";

export interface PilotConfig {
  start: SessionDate; end: SessionDate; trustedEmail: string; systemEmail: string;
  initialCapital: number; targetTrades: number; reportLeadMin: number; testMode: boolean; dashboardUrl: string;
}
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const schema = z.object({ WINDOW_START: day, TRUSTED_EMAIL: z.email(), SYSTEM_EMAIL: z.email() });

/** The pilot runs until the Sunday of the week after it starts: a Wednesday 16 Dec start ends on Sunday 27 Dec. */
export function pilotEnd(start: SessionDate): SessionDate {
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7 + ((7 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
}

/** Throws, naming only the setting, when anything required is missing. There are no fallbacks for addresses or the start date; the end date is derived from the start. */
export function loadConfig(env: Record<string, string | undefined>): PilotConfig {
  const r = schema.safeParse(env);
  if (!r.success) throw new Error(`Invalid configuration: ${r.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  const e = r.data;
  return { start: e.WINDOW_START, end: pilotEnd(e.WINDOW_START), trustedEmail: e.TRUSTED_EMAIL.toLowerCase(), systemEmail: e.SYSTEM_EMAIL.toLowerCase(),
    initialCapital: 100_000, targetTrades: 20, reportLeadMin: 75, testMode: env.TEST_MODE === "1", dashboardUrl: env.DASHBOARD_URL ?? "" };
}
