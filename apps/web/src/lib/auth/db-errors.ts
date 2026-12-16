import type { MessageKey } from "@/i18n/config";

/** Maps errors raised by our SQL functions to translated messages. Unknown errors stay generic. */
export function dbErrorKey(message: string | undefined): MessageKey {
  const m = message ?? "";
  if (m.includes("only an owner")) return "settings.errors.ownerOnly";
  if (m.includes("at least one active owner")) return "settings.errors.lastOwner";
  if (m.includes("your own access")) return "settings.errors.self";
  if (m.includes("different phone or email")) return "invite.errors.mismatch";
  if (m.includes("invalid or expired")) return "invite.errors.invalid";
  if (m.includes("seat limit reached")) return "billing.errors.seatLimit";
  if (m.includes("permission denied")) return "common.noAccess";
  if (m.includes("duplicate invoice number") || m.includes("receivables_invoice_key")) return "forms.errors.duplicateInvoice";
  if (m.includes("customers_code_key")) return "forms.errors.duplicateCode";
  if (m.includes("allocation exceeds outstanding")) return "forms.errors.allocationTooHigh";
  if (m.includes("allocation exceeds receipt")) return "forms.errors.overAllocated";
  if (m.includes("date is in the future")) return "forms.errors.futureDate";
  if (m.includes("date is in the past")) return "forms.errors.pastDate";
  if (m.includes("has payments allocated")) return "forms.errors.hasPayments";
  if (m.includes("synced from Tally")) return "forms.errors.fromTally";
  if (m.includes("a reason is required")) return "forms.errors.reasonRequired";
  if (m.includes("customers_gstin_check")) return "forms.errors.invalidGstin";
  if (m.includes("receivables_check")) return "forms.errors.dueBeforeInvoice";
  if (m.includes("tenants_gstin_check")) return "company.errors.invalidGstin";
  if (m.includes("tenants_udyam_number_check")) return "company.errors.invalidUdyam";
  return "common.unexpectedError";
}
