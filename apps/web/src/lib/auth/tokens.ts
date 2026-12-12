import "server-only";
import { createHash, randomBytes } from "node:crypto";

/**
 * Invitation tokens: 256 random bits, sent to the invitee in the link.
 * Only the SHA-256 hash is stored, so a database leak cannot be used to join a company.
 */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
