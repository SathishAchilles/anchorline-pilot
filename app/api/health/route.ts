import { fingerprint } from "@/src/server/auth";
import { loadConfig } from "@/src/server/config";
import { getStore } from "@/src/server/deps";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const c = loadConfig(process.env); const live = await getStore().get<{ at: string; account: { number: string } }>("meta", "live");
    return Response.json({ status: "ok", testMode: c.testMode, paper: true, window: [c.start, c.end], trustedEmailSha256: fingerprint(c.trustedEmail), accountNumberSha256: live ? fingerprint(live.account.number) : null, lastRunAt: live?.at ?? null });
  } catch { return Response.json({ status: "error" }, { status: 503 }); }
}
