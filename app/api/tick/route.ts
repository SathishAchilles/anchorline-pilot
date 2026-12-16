import { bearerOk } from "@/src/server/auth";
import { createDeps } from "@/src/server/deps";
import { tick } from "@/src/server/tick";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(req: Request) {
  if (!bearerOk(req, process.env.CRON_SECRET)) return new Response("Not authorised", { status: 401 });
  try { return Response.json(await tick(createDeps())); }
  catch (e) { console.error("tick failed", e instanceof Error ? e.message : "unknown"); return Response.json({ ok: false }, { status: 500 }); }
}
