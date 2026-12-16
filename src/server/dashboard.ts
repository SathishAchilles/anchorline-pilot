import "server-only";
import { headers } from "next/headers";
import type { GetDashboard } from "./dashboard-types";
import { loadConfig } from "./config";
import { loadDashboard } from "./dashboard-live";
import { getStore } from "./deps";
import { fixture, SCENARIOS, type Scenario } from "./fixtures";

export const getDashboard: GetDashboard = async (view) => {
  // Sample data is for local visual checks only. A Vercel deployment can never show it.
  if (process.env.DASHBOARD_FIXTURES === "1" && !process.env.VERCEL) {
    const asked = (await headers()).get("x-anchorline-fixture") as Scenario | null;
    return fixture(asked && SCENARIOS.includes(asked) ? asked : "busy", view);
  }
  try {
    const slow = new Promise<never>((_, fail) => setTimeout(() => fail(new Error("database took too long")), 10_000).unref());
    const r = await Promise.race([loadDashboard(getStore(), loadConfig(process.env), view, new Date(), process.env.FAMILY_LINK_SECRET), slow]);
    return r as Awaited<ReturnType<typeof getDashboard<typeof view>>>;
  } catch (e) {
    console.error("dashboard unavailable:", e instanceof Error ? e.message : "unknown");
    return { ok: false, reason: "unavailable" };
  }
};
