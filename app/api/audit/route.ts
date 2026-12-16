import { bearerOk } from "@/src/server/auth";
import { getStore } from "@/src/server/deps";
import type { Kind } from "@/src/server/store";
export const dynamic = "force-dynamic";
const KINDS: Kind[] = ["trade", "article", "decision", "order", "source", "rule", "email", "report", "snapshot", "cost", "job", "alert"];
export async function GET(req: Request) {
  if (!bearerOk(req, process.env.APP_AUDIT_TOKEN)) return new Response("Not authorised", { status: 401 });
  const s = getStore();
  return Response.json(Object.fromEntries(await Promise.all(KINDS.map(async (k) => [k, await s.all(k)]))));
}
