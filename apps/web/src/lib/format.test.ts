import { describe, expect, it } from "vitest";
import { amountInWords, daysBetween, formatDate, formatINR, formatINRCompact, zonedLocalToUtc } from "./format";

describe("formatINR", () => {
  it("uses lakh grouping", () => {
    expect(formatINR(4_25_000_00)).toBe("₹4,25,000");
    expect(formatINR(62_40_000_00)).toBe("₹62,40,000");
  });

  it("shows paise only when present", () => {
    expect(formatINR(1_250_50)).toBe("₹1,250.50");
    expect(formatINR(0)).toBe("₹0");
  });

  it("rejects non-integer paise", () => {
    expect(() => formatINR(10.5)).toThrow(TypeError);
  });
});

describe("formatINRCompact", () => {
  it("abbreviates lakhs and crores", () => {
    expect(formatINRCompact(18_60_000_00)).toBe("₹18.6L");
    expect(formatINRCompact(3_45_000_00)).toBe("₹3.45L");
    expect(formatINRCompact(1_25_00_000_00)).toBe("₹1.25Cr");
  });

  it("keeps amounts below one lakh in full", () => {
    expect(formatINRCompact(90_000_00)).toBe("₹90,000");
  });

  it("handles negatives", () => {
    expect(formatINRCompact(-2_10_000_00)).toBe("-₹2.1L");
  });
});

describe("dates", () => {
  it("formats DD-MM-YYYY in IST", () => {
    // 18:45 UTC on 11 Dec is already 12 Dec in India
    expect(formatDate(new Date("2026-12-11T18:45:00Z"))).toBe("12-12-2026");
  });

  it("counts calendar days in IST", () => {
    expect(daysBetween(new Date("2026-10-06T10:00:00+05:30"), new Date("2026-12-12T09:00:00+05:30"))).toBe(67);
  });
});

describe("amountInWords", () => {
  it.each([
    [1_103_300_00, "Rupees Eleven Lakh Three Thousand Three Hundred Only"],
    [12_34_56_789_50, "Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine and Fifty Paise Only"],
    [100, "Rupees One Only"],
    [0, "Rupees Zero Only"],
  ])("%i", (paise, words) => expect(amountInWords(paise)).toBe(words));
});

describe("amountInWords for large amounts", () => {
  it("spells thousands of crores without gaps", () => {
    expect(amountInWords(10_000_00_00_000_00)).toBe("Rupees Ten Thousand Crore Only");
    expect(amountInWords(1_50_00_00_000_00)).toBe("Rupees One Hundred Fifty Crore Only");
  });
});

describe("zonedLocalToUtc", () => {
  it("reads a datetime-local value in the tenant timezone", () => {
    expect(zonedLocalToUtc("2026-12-14T10:00", "Asia/Kolkata")?.toISOString()).toBe("2026-12-14T04:30:00.000Z");
    expect(zonedLocalToUtc("2026-12-14T00:15", "Asia/Kolkata")?.toISOString()).toBe("2026-12-13T18:45:00.000Z");
    expect(zonedLocalToUtc("2026-07-01T09:00", "Europe/London")?.toISOString()).toBe("2026-07-01T08:00:00.000Z");
  });

  it("rejects malformed or impossible values", () => {
    expect(zonedLocalToUtc("", "Asia/Kolkata")).toBeNull();
    expect(zonedLocalToUtc("2026-02-30T10:00", "Asia/Kolkata")).toBeNull();
    expect(zonedLocalToUtc("2026-12-14 10:00", "Asia/Kolkata")).toBeNull();
    expect(zonedLocalToUtc("2026-12-14T24:00", "Asia/Kolkata")).toBeNull();
  });
});
