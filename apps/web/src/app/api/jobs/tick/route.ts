import { timingSafeEqual } from "node:crypto";
import { runWorker } from "@/lib/worker/run";
import { workerDeps } from "@/lib/worker/deps";

/**
 * Cron entry point, called every 5 minutes by .github/workflows/worker-tick.yml (Vercel's daily
 * cron in vercel.json is a backup; on Vercel Pro it can run every 5 minutes instead): schedules
 * reminders, digests and notifications, then sends what is due. Manual reminders and dispatch
 * messages are also sent right away by the action that queued them (lib/worker/send-soon.ts).
 * Authenticated with CRON_SECRET (Vercel sends it as a bearer token automatically).
 */
async function handle(request: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  // Compare byte lengths: timingSafeEqual throws (500) on unequal buffers, e.g. a non-ASCII token.
  const ok = secret.length >= 16 && a.length === b.length && timingSafeEqual(a, b);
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
