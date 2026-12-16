import type { Permission } from "@/lib/auth/permissions";

/**
 * Records that can carry files (DATA-06). The permission rules mirror app.can_attach in the
 * database, which is what actually enforces them; these only decide what the UI offers.
 */
export const ATTACHABLE = [
  "customer", "enquiry", "quotation", "sales_order", "dispatch", "supplier", "purchase_order", "job_work_challan", "item", "batch",
] as const;
export type AttachableType = (typeof ATTACHABLE)[number];

const RULES: Record<AttachableType, { view: Permission[]; write: Permission[]; path: string }> = {
  customer: { view: ["customers.view"], write: ["customers.edit"], path: "/customers" },
  enquiry: { view: ["enquiries.view"], write: ["enquiries.edit"], path: "/sales/enquiries" },
  quotation: { view: ["quotations.view"], write: ["quotations.create"], path: "/sales/quotations" },
  sales_order: { view: ["orders.view"], write: ["orders.create", "orders.edit"], path: "/sales/orders" },
  // Dispatch photos (ORD-06) are shown on their order's page.
  dispatch: { view: ["orders.view"], write: ["orders.edit"], path: "/sales/orders" },
  supplier: { view: ["purchasing.view", "inventory.view"], write: ["purchasing.create", "inventory.move"], path: "/purchasing/suppliers" },
  purchase_order: { view: ["purchasing.view"], write: ["purchasing.create"], path: "/purchasing/orders" },
  job_work_challan: { view: ["inventory.view"], write: ["inventory.move"], path: "/job-work" },
  item: { view: ["inventory.view"], write: ["inventory.move"], path: "/inventory" },
  // INV-10: a batch's COA / MSDS, shown on its item's page and on the order link.
  batch: { view: ["inventory.view", "orders.view"], write: ["inventory.move"], path: "/inventory" },
};

export function isAttachable(value: unknown): value is AttachableType {
  return typeof value === "string" && (ATTACHABLE as readonly string[]).includes(value);
}

export function canAttach(session: { permissions: readonly Permission[] }, type: AttachableType, write: boolean): boolean {
  return (write ? RULES[type].write : RULES[type].view).some((p) => session.permissions.includes(p));
}

/**
 * The page that shows a record's files, for refreshing after a change. A dispatch has no page of
 * its own, so every order page is refreshed (`layout`).
 */
export function recordPath(type: AttachableType, id: string): { path: string; type?: "layout" } {
  return type === "dispatch" || type === "batch" ? { path: RULES[type].path, type: "layout" } : { path: `${RULES[type].path}/${id}` };
}

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** Allowed types by file extension. Browsers often report no type for HEIC, CSV or Office files. */
const BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  csv: "text/csv",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
export const ALLOWED_MIME_TYPES = new Set(Object.values(BY_EXTENSION));
export const ACCEPT_ATTRIBUTE = Object.keys(BY_EXTENSION).map((e) => `.${e}`).join(",");

/** The type to upload as, or null when the file is not allowed. */
export function attachmentMime(fileName: string, browserType: string): string | null {
  const type = browserType.toLowerCase();
  if (ALLOWED_MIME_TYPES.has(type)) return type;
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  return BY_EXTENSION[ext] ?? null;
}

/** PDFs and pictures open in the browser; other files download under their own name. */
export function opensInline(mime: string): boolean {
  return mime === "application/pdf" || mime.startsWith("image/");
}
