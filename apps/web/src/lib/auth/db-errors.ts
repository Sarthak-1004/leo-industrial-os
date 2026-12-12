import type { MessageKey } from "@/i18n/config";

/** Maps errors raised by our SQL functions to translated messages. Unknown errors stay generic. */
export function dbErrorKey(message: string | undefined): MessageKey {
  const m = message ?? "";
  if (m.includes("only an owner")) return "settings.errors.ownerOnly";
  if (m.includes("at least one active owner")) return "settings.errors.lastOwner";
  if (m.includes("your own access")) return "settings.errors.self";
  if (m.includes("different phone or email")) return "invite.errors.mismatch";
  if (m.includes("invalid or expired")) return "invite.errors.invalid";
  if (m.includes("permission denied")) return "common.noAccess";
  if (m.includes("tenants_gstin_check")) return "company.errors.invalidGstin";
  if (m.includes("tenants_udyam_number_check")) return "company.errors.invalidUdyam";
  return "common.unexpectedError";
}
