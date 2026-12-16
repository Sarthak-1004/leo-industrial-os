import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/** Razorpay payment links (COL-11). Each company uses its own Razorpay account. */

const API = "https://api.razorpay.com/v1";

export async function createRazorpayLink(
  auth: { keyId: string; keySecret: string },
  link: { amountPaise: number; description: string; referenceId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; shortUrl: string }> {
  const res = await fetchImpl(`${API}/payment_links`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${auth.keyId}:${auth.keySecret}`).toString("base64")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      amount: link.amountPaise,
      currency: "INR",
      accept_partial: false,
      description: link.description,
      reference_id: link.referenceId,
      reminder_enable: false,
      notify: { sms: false, email: false },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => null)) as { id?: string; short_url?: string; error?: { description?: string } } | null;
  if (!res.ok || !body?.id || !body.short_url?.startsWith("https://")) {
    throw new Error(`Razorpay ${res.status}: ${body?.error?.description ?? "no link returned"}`);
  }
  return { id: body.id, shortUrl: body.short_url };
}

/** Razorpay signs the raw webhook body with HMAC-SHA256 and the webhook secret (hex). */
export function verifyRazorpaySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export type PaidEvent = { linkId: string; paymentId: string; amountPaise: number; paidOn: string };

/** The parts of a `payment_link.paid` event Leo uses, or null for any other event. */
export function parsePaidEvent(payload: unknown, timeZone = "Asia/Kolkata"): PaidEvent | null {
  const p = payload as {
    event?: string;
    payload?: { payment_link?: { entity?: { id?: string } }; payment?: { entity?: { id?: string; amount?: number; created_at?: number } } };
  } | null;
  if (p?.event !== "payment_link.paid") return null;
  const linkId = p.payload?.payment_link?.entity?.id;
  const payment = p.payload?.payment?.entity;
  if (!linkId || !payment?.id || typeof payment.amount !== "number" || payment.amount <= 0) return null;
  const at = typeof payment.created_at === "number" ? new Date(payment.created_at * 1000) : new Date();
  const paidOn = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  return { linkId, paymentId: payment.id, amountPaise: Math.round(payment.amount), paidOn };
}

// ---------------------------------------------------------------------------
// Leo's own subscriptions (BILL-05): Leo's Razorpay account, not the company's.
// ---------------------------------------------------------------------------
const basic = (auth: { keyId: string; keySecret: string }) => `Basic ${Buffer.from(`${auth.keyId}:${auth.keySecret}`).toString("base64")}`;

export async function createRazorpaySubscription(
  auth: { keyId: string; keySecret: string },
  sub: { planId: string; interval: "month" | "year"; tenantId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; shortUrl: string }> {
  const res = await fetchImpl(`${API}/subscriptions`, {
    method: "POST",
    headers: { authorization: basic(auth), "content-type": "application/json" },
    // Razorpay needs a total number of charges: 10 years either way, cancellable at any time.
    body: JSON.stringify({ plan_id: sub.planId, total_count: sub.interval === "year" ? 10 : 120, quantity: 1, customer_notify: 1, notes: { tenant_id: sub.tenantId } }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => null)) as { id?: string; short_url?: string; error?: { description?: string } } | null;
  if (!res.ok || !body?.id || !body.short_url?.startsWith("https://")) {
    throw new Error(`Razorpay ${res.status}: ${body?.error?.description ?? "no subscription returned"}`);
  }
  return { id: body.id, shortUrl: body.short_url };
}

/** Stops renewal at the end of the paid period; access continues until then. */
export async function cancelRazorpaySubscription(auth: { keyId: string; keySecret: string }, id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await fetchImpl(`${API}/subscriptions/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
    headers: { authorization: basic(auth), "content-type": "application/json" },
    body: JSON.stringify({ cancel_at_cycle_end: 1 }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { description?: string } } | null;
    throw new Error(`Razorpay ${res.status}: ${body?.error?.description ?? "cancel failed"}`);
  }
}

export type SubscriptionEvent = {
  type: string;
  subscriptionId: string;
  status: string | null;
  periodEnd: string | null;
  amountPaise: number | null;
  paymentId: string | null;
};

/** The parts of a `subscription.*` webhook Leo uses, or null for anything else. */
export function parseSubscriptionEvent(payload: unknown, timeZone = "Asia/Kolkata"): SubscriptionEvent | null {
  const p = payload as {
    event?: string;
    payload?: { subscription?: { entity?: { id?: string; status?: string; current_end?: number | null } }; payment?: { entity?: { id?: string; amount?: number } } };
  } | null;
  if (!p?.event?.startsWith("subscription.")) return null;
  const sub = p.payload?.subscription?.entity;
  if (!sub?.id) return null;
  const day = (unix: number) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(unix * 1000));
  const payment = p.payload?.payment?.entity;
  return {
    type: p.event,
    subscriptionId: sub.id,
    status: sub.status ?? null,
    periodEnd: typeof sub.current_end === "number" ? day(sub.current_end) : null,
    amountPaise: typeof payment?.amount === "number" ? Math.round(payment.amount) : null,
    paymentId: payment?.id ?? null,
  };
}

/** Leo's own Razorpay account for subscriptions, or null when self-serve checkout is not set up. */
export function leoBillingKeys(env: NodeJS.ProcessEnv = process.env): { keyId: string; keySecret: string; webhookSecret: string } | null {
  const keyId = env.LEO_RAZORPAY_KEY_ID;
  const keySecret = env.LEO_RAZORPAY_KEY_SECRET;
  const webhookSecret = env.LEO_RAZORPAY_WEBHOOK_SECRET;
  return keyId && keySecret && webhookSecret ? { keyId, keySecret, webhookSecret } : null;
}
