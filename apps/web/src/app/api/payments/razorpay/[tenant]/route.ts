import { createHash } from "node:crypto";
import { parsePaidEvent, verifyRazorpaySignature } from "@/lib/payments/razorpay";
import { workerRpc } from "@/lib/worker/rpc";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Razorpay webhook for one company (COL-11). The company's webhook secret verifies the signature;
 * a paid payment link becomes a receipt (provisional until Tally confirms it when Tally is on).
 * Retries are harmless: each event is applied once.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/payments/razorpay/[tenant]">) {
  const { tenant } = await ctx.params;
  if (!UUID.test(tenant)) return new Response("not found", { status: 404 });
  const raw = await request.text();
  if (raw.length > 200_000) return new Response("too large", { status: 413 });

  let rpc: ReturnType<typeof workerRpc>;
  let secrets: { webhook_secret: string; enabled: boolean } | null;
  try {
    rpc = workerRpc();
    secrets = (await rpc("gateway_secret", { p_tenant: tenant })) as typeof secrets;
  } catch (error) {
    console.error("razorpay webhook: secrets unavailable", (error as Error).message);
    return new Response("error", { status: 500 });
  }
  if (!secrets || !verifyRazorpaySignature(raw, request.headers.get("x-razorpay-signature"), secrets.webhook_secret)) {
    return new Response("invalid signature", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response("bad request", { status: 400 });
  }
  const paid = parsePaidEvent(payload);
  if (!paid) return new Response("ignored", { status: 200 });
  // Razorpay sends an event id header; without it the body's hash identifies the delivery.
  const eventId = request.headers.get("x-razorpay-event-id")?.slice(0, 120) || createHash("sha256").update(raw).digest("hex");

  try {
    const result = await rpc("gateway_payment", {
      p_tenant: tenant, p_provider: "razorpay", p_event_id: eventId, p_link_id: paid.linkId,
      p_payment_id: paid.paymentId, p_amount_paise: paid.amountPaise, p_paid_on: paid.paidOn,
    });
    return Response.json(result);
  } catch (error) {
    // Razorpay retries non-2xx responses.
    console.error("razorpay webhook failed", (error as Error).message);
    return new Response("error", { status: 500 });
  }
}
