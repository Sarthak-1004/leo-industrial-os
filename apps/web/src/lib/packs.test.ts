import { describe, expect, it } from "vitest";
import { isPack, PACK_DEFINITIONS, PACKS, suggestedUnits } from "./packs";

describe("vertical packs", () => {
  it("every pack with terms has them in all three languages", () => {
    for (const p of PACKS) {
      const terms = PACK_DEFINITIONS[p].terms;
      if (terms) for (const l of ["en", "gu", "hi"] as const) expect(terms[l].length).toBeGreaterThan(20);
    }
    expect(isPack("chemicals")).toBe(true);
    expect(isPack("bakery")).toBe(false);
  });

  it("suggests the company's units first, then the pack's, once each", () => {
    expect(suggestedUnits(["KG", "drum"], "chemicals").slice(0, 4)).toEqual(["KG", "drum", "MT", "litre"]);
  });
});
