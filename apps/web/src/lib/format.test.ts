import { describe, expect, it } from "vitest";
import { amountInWords, daysBetween, formatDate, formatINR, formatINRCompact } from "./format";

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
