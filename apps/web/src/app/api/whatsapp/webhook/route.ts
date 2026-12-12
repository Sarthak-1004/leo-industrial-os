import { handleWebhook } from "@/lib/worker/run";
import { workerDeps } from "@/lib/worker/deps";
import { verifySignature } from "@/lib/whatsapp/webhook";

/** Meta subscription check: echo the challenge when the verify token matches. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  if (url.searchParams.get("hub.mode") === "subscribe" && token && url.searchParams.get("hub.verify_token") === token) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("forbidden", { status: 403 });
}

/** Message and status events. Only requests signed with our app secret are processed. */
export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > 1_000_000) return new Response("too large", { status: 413 });
  if (!verifySignature(raw, request.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET ?? "")) {
    return new Response("invalid signature", { status: 401 });
  }
  try {
    await handleWebhook(await workerDeps(), JSON.parse(raw));
  } catch (error) {
    // Meta retries non-2xx responses; log and let it retry.
    console.error("whatsapp webhook failed", error);
    return new Response("error", { status: 500 });
  }
  return new Response("ok", { status: 200 });
}
