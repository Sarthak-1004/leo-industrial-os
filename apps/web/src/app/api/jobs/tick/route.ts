import { timingSafeEqual } from "node:crypto";
import { runWorker } from "@/lib/worker/run";
import { workerDeps } from "@/lib/worker/deps";

/**
 * Cron entry point (every 5 minutes, see vercel.json): schedules reminders, digests and
 * notifications, then sends what is due. Authenticated with CRON_SECRET (Vercel sends it as a
 * bearer token automatically).
 */
async function handle(request: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const ok = secret.length >= 16 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    const result = await runWorker(await workerDeps());
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("worker tick failed", error);
    return Response.json({ error: "worker failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
