import { z } from "zod";

/** Accepts "98765 43210", "+91 98765-43210", "09876543210"; returns E.164 digits "919876543210". */
export function normalizeIndianMobile(input: string): string | null {
  let digits = input.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : null;
}

/** Display form: +91 98765 43210 */
export function formatIndianMobile(e164Digits: string): string {
  const local = e164Digits.replace(/^91/, "");
  return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
}

const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Validates format and the GSTIN check digit (mod-36 checksum). */
export function isValidGstin(input: string): boolean {
  const gstin = input.trim().toUpperCase();
  if (!GSTIN_PATTERN.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = GSTIN_CHARSET.indexOf(gstin[i]);
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  const check = GSTIN_CHARSET[(36 - (sum % 36)) % 36];
  return gstin[14] === check;
}

export const mobileSchema = z
  .string()
  .transform((v, ctx) => {
    const normalized = normalizeIndianMobile(v);
    if (!normalized) {
      ctx.addIssue({ code: "custom", message: "invalidMobile" });
      return z.NEVER;
    }
    return normalized;
  });

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email({ message: "invalidEmail" }));

export const otpSchema = z.string().trim().regex(/^\d{6}$/, { message: "invalidOtp" });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const companySchema = z.object({
  name: z.string().trim().min(2, { message: "nameRequired" }).max(120),
  legalName: optionalText(200),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === "" || isValidGstin(v), { message: "invalidGstin" })
    .transform((v) => (v === "" ? null : v)),
  address: optionalText(500),
  defaultLocale: z.enum(["en", "gu", "hi"]).default("en"),
});

/** Company settings: onboarding fields plus MSME details used for 43B(h) tracking. */
export const companySettingsSchema = companySchema.extend({
  udyamNumber: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === "" || /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(v), { message: "invalidUdyam" })
    .transform((v) => (v === "" ? null : v)),
  msmeCategory: z
    .enum(["", "micro", "small", "medium"])
    .transform((v) => (v === "" ? null : v)),
});

/**
 * Rupee amount typed by a user → integer paise. Accepts "1,25,000", "125000.50", "₹ 1,25,000".
 * Returns null for anything else (negative, more than 2 decimals, letters).
 */
export function parseRupeesToPaise(input: string): number | null {
  const cleaned = input.replace(/[₹,\s]/g, "").replace(/^rs\.?/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(paise) ? paise : null;
}

/** Optional rupee field: "" → null, otherwise paise or an issue. */
export const optionalRupees = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === "") return null;
    const paise = parseRupeesToPaise(v);
    if (paise === null) {
      ctx.addIssue({ code: "custom", message: "invalidAmount" });
      return z.NEVER;
    }
    return paise;
  });

export const requiredRupees = z.string().transform((v, ctx) => {
  const paise = parseRupeesToPaise(v);
  if (paise === null || paise <= 0) {
    ctx.addIssue({ code: "custom", message: "invalidAmount" });
    return z.NEVER;
  }
  return paise;
});

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "invalidDate" });

/** Phone for a customer contact: Indian mobiles are normalised; other numbers kept as 10–15 digits. */
export function normalizeContactPhone(input: string): string | null {
  const mobile = normalizeIndianMobile(input);
  if (mobile) return mobile;
  const digits = input.replace(/\D/g, "");
  return /^\d{10,15}$/.test(digits) ? digits : null;
}

const optionalTrimmed = (max: number) => z.string().trim().max(max).transform((v) => (v === "" ? null : v));

export const customerSchema = z.object({
  name: z.string().trim().min(2, { message: "nameRequired" }).max(200),
  code: optionalTrimmed(40),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === "" || isValidGstin(v), { message: "invalidGstin" })
    .transform((v) => (v === "" ? null : v)),
  city: optionalTrimmed(80),
  billingAddress: optionalTrimmed(500),
  shippingAddress: optionalTrimmed(500),
  paymentTermsDays: z.coerce.number().int().min(0, { message: "invalidDays" }).max(365, { message: "invalidDays" }),
  creditLimit: optionalRupees,
  msmeAgreementDays: z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 45) {
        ctx.addIssue({ code: "custom", message: "invalidMsmeDays" });
        return z.NEVER;
      }
      return n;
    }),
  preferredLocale: z.enum(["en", "gu", "hi"]),
  collectorId: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v)),
  notes: optionalTrimmed(2000),
});

export const contactSchema = z.object({
  name: optionalTrimmed(120),
  designation: optionalTrimmed(80),
  phone: z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return null;
      const phone = normalizeContactPhone(v);
      if (!phone) {
        ctx.addIssue({ code: "custom", message: "invalidPhone" });
        return z.NEVER;
      }
      return phone;
    }),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => v === "" || z.email().safeParse(v).success, { message: "invalidEmail" })
    .transform((v) => (v === "" ? null : v)),
  whatsappOptIn: z.boolean(),
  isPrimary: z.boolean(),
});
