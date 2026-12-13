import "server-only";
import { after } from "next/server";
import { workerDeps } from "./deps";
import { sendDue } from "./run";

/**
 * Sends queued messages right after the current response instead of waiting for the cron, which
 * on Vercel's Hobby plan runs only once a day. Best effort: anything not sent here (quiet hours,
 * a provider error) is picked up by the next cron tick as before.
 */
export function sendQueuedSoon(): void {
  const key = process.env.WORKER_KEY;
  if (!key || key.length < 32) return;
  after(async () => {
    try {
      await sendDue(await workerDeps(), 1);
    } catch (error) {
      console.error("immediate send failed; the cron will retry", error);
    }
  });
}
