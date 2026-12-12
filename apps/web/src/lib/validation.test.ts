import { describe, expect, it } from "vitest";
import { companySettingsSchema, formatIndianMobile, isValidGstin, normalizeIndianMobile, parseRupeesToPaise } from "./validation";

describe("normalizeIndianMobile", () => {
  it.each([
    ["98765 43210", "919876543210"],
    ["+91 98765-43210", "919876543210"],
    ["09876543210", "919876543210"],
    ["919876543210", "919876543210"],
  ])("accepts %s", (input, expected) => {
    expect(normalizeIndianMobile(input)).toBe(expected);
  });

  it.each(["12345 67890", "98765", "+1 415 555 0100", ""])("rejects %s", (input) => {
    expect(normalizeIndianMobile(input)).toBeNull();
  });

  it("formats for display", () => {
    expect(formatIndianMobile("919876543210")).toBe("+91 98765 43210");
  });
});

describe("isValidGstin", () => {
  it("accepts GSTINs with a correct check digit", () => {
    expect(isValidGstin("27AAPFU0939F1ZV")).toBe(true);
    expect(isValidGstin("29aagcb7383j1z4")).toBe(true);
  });

  it("rejects a wrong check digit or bad format", () => {
    expect(isValidGstin("27AAPFU0939F1ZW")).toBe(false);
    expect(isValidGstin("27AAPFU0939F1Z")).toBe(false);
    expect(isValidGstin("XXAAPFU0939F1ZV")).toBe(false);
  });
});

describe("companySettingsSchema", () => {
  const base = { name: "Acme", legalName: "", gstin: "", address: "", defaultLocale: "en" };
  it("accepts a valid Udyam number and normalises case", () => {
    const r = companySettingsSchema.safeParse({ ...base, udyamNumber: "udyam-gj-01-1234567", msmeCategory: "micro" });
    expect(r.success && r.data.udyamNumber).toBe("UDYAM-GJ-01-1234567");
  });
  it("rejects a malformed Udyam number", () => {
    const r = companySettingsSchema.safeParse({ ...base, udyamNumber: "UDYAM-123", msmeCategory: "" });
    expect(r.success).toBe(false);
  });
  it("maps empty MSME category to null", () => {
    const r = companySettingsSchema.safeParse({ ...base, udyamNumber: "", msmeCategory: "" });
    expect(r.success && r.data.msmeCategory).toBe(null);
  });
});

describe("parseRupeesToPaise", () => {
  it.each([
    ["1,25,000", 125_000_00],
    ["₹ 1,25,000.5", 125_000_50],
    ["0.05", 5],
    ["Rs. 500", 500_00],
  ])("%s", (input, expected) => expect(parseRupeesToPaise(input)).toBe(expected));
  it.each(["-5", "1.234", "abc", ""])("rejects %s", (input) => expect(parseRupeesToPaise(input)).toBeNull());
});
