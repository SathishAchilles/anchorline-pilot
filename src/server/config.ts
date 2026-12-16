import { z } from "zod";
import type { SessionDate } from "../core/types";

export interface PilotConfig {
  start: SessionDate; end: SessionDate; trustedEmail: string; systemEmail: string;
  initialCapital: number; targetTrades: number; reportLeadMin: number; testMode: boolean; dashboardUrl: string;
}
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const schema = z.object({ WINDOW_START: day, WINDOW_END: day, TRUSTED_EMAIL: z.email(), SYSTEM_EMAIL: z.email() });

/** Throws, naming only the setting, when anything required is missing. There are no fallbacks for addresses or dates. */
export function loadConfig(env: Record<string, string | undefined>): PilotConfig {
  const r = schema.safeParse(env);
  if (!r.success) throw new Error(`Invalid configuration: ${r.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  const e = r.data;
  if (e.WINDOW_END < e.WINDOW_START) throw new Error("Invalid configuration: WINDOW_END is before WINDOW_START");
  return { start: e.WINDOW_START, end: e.WINDOW_END, trustedEmail: e.TRUSTED_EMAIL.toLowerCase(), systemEmail: e.SYSTEM_EMAIL.toLowerCase(),
    initialCapital: 100_000, targetTrades: 20, reportLeadMin: 75, testMode: env.TEST_MODE === "1", dashboardUrl: env.DASHBOARD_URL ?? "" };
}
