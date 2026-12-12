import { describe, expect, it } from "vitest";
import { documentTotals } from "./pricing";

describe("pricing preview (mirrors the database)", () => {
  it("matches the Stitch quotation", () => {
    const t = documentTotals([{ qty: 8000, ratePaise: 9200, discountPct: 0, gstRate: 18 }, { qty: 5000, ratePaise: 3980, discountPct: 0, gstRate: 18 }], false);
    expect([t.taxable, t.cgst, t.sgst, t.total]).toEqual([935_000_00, 84_150_00, 84_150_00, 1_103_300_00]);
  });
  it("rounds per line like the database (see sales.test.ts)", () => {
    const t = documentTotals([{ qty: 2.5, ratePaise: 3333, discountPct: 10, gstRate: 12 }], true);
    expect([t.subtotal, t.discount, t.taxable, t.igst, t.total]).toEqual([8333, 833, 7500, 900, 8400]);
  });
});
