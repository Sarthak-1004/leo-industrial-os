import { createHash } from "node:crypto";
import { leoBillingKeys, parseSubscriptionEvent, verifyRazorpaySignature } from "@/lib/payments/razorpay";
import { workerRpc } from "@/lib/worker/rpc";

/**
 * Razorpay webhook for Leo's own subscriptions (BILL-05). Signed with Leo's webhook secret;
 * every event is recorded once in the company's billing history, however often it is retried.
 */
export async function POST(request: Request) {
  const keys = leoBillingKeys();
  if (!keys) return new Response("not configured", { status: 404 });
  const raw = await request.text();
  if (raw.length > 200_000) return new Response("too large", { status: 413 });
  if (!verifyRazorpaySignature(raw, request.headers.get("x-razorpay-signature"), keys.webhookSecret)) {
    return new Response("invalid signature", { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response("bad request", { status: 400 });
  }
  const event = parseSubscriptionEvent(payload);
  if (!event) return new Response("ignored", { status: 200 });
  const eventId = request.headers.get("x-razorpay-event-id")?.slice(0, 120) || createHash("sha256").update(raw).digest("hex");
  try {
    const result = await workerRpc()("worker_billing_event", {
      p_event_id: eventId, p_type: event.type, p_subscription_id: event.subscriptionId, p_period_end: event.periodEnd,
      p_amount_paise: event.amountPaise, p_payment_id: event.paymentId, p_provider_status: event.status,
    });
    return Response.json(result);
  } catch (error) {
    console.error("billing webhook failed", (error as Error).message);
    return new Response("error", { status: 500 });
  }
}
