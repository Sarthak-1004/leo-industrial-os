import "server-only";
import { createHmac } from "node:crypto";

/**
 * TEMPORARY "email only" sign-in (owner's decision, until real email delivery is set up).
 *
 * WARNING: anyone who types a user's email address can sign in as that user. It is therefore
 * OFF unless LOGIN_METHOD=email is set explicitly; anything else (including unset) means OTP.
 *
 * Supabase still needs a credential, so each email gets a password derived on the server:
 * HMAC-SHA256(EMAIL_LOGIN_SECRET, email). It never reaches the browser, and no service-role key
 * is used. Changing the secret changes every derived password, so set it once and keep it.
 */
export function loginMethod(): "email" | "otp" {
  return process.env.LOGIN_METHOD === "email" ? "email" : "otp";
}

export function derivedPassword(email: string): string | null {
  if (loginMethod() !== "email") return null;
  const secret = process.env.EMAIL_LOGIN_SECRET ?? process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return null;
  return createHmac("sha256", secret).update(email.trim().toLowerCase()).digest("base64url");
}
