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
