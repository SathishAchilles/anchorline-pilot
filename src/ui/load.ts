import "server-only";
import { unstable_rethrow } from "next/navigation";
import type { DashboardData, DashboardResult } from "../server/dashboard-types";

/** A thrown error is an outage, and is shown as one. Next's own signals, such as redirect and notFound, pass through. */
export async function guard<D extends DashboardData>(answer: Promise<DashboardResult<D>>): Promise<DashboardResult<D>> {
  try { return await answer; }
  catch (e) {
    unstable_rethrow(e);
    console.error("dashboard unavailable", e instanceof Error ? e.name : "unknown");
    return { ok: false, reason: "unavailable" };
  }
}
