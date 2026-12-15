import { describe, expect, it } from "vitest";
import { billingAllows } from "./permissions";

describe("billingAllows", () => {
  it("hides modules outside the plan", () => {
    const sales = { state: "active" as const, modules: ["sales"] };
    expect(billingAllows("orders.create", sales)).toBe(true);
    expect(billingAllows("inventory.move", sales)).toBe(false);
    expect(billingAllows("purchasing.view", sales)).toBe(false);
    expect(billingAllows("customers.create", sales)).toBe(true);
    expect(billingAllows("inventory.move", { state: "unmanaged", modules: null })).toBe(true);
  });

  it("leaves a suspended company read-only, able to pay and export", () => {
    const suspended = { state: "suspended" as const, modules: null };
    expect(billingAllows("customers.view", suspended)).toBe(true);
    expect(billingAllows("receivables.export", suspended)).toBe(true);
    expect(billingAllows("billing.manage", suspended)).toBe(true);
    expect(billingAllows("customers.create", suspended)).toBe(false);
    expect(billingAllows("settings.manage", suspended)).toBe(false);
    expect(billingAllows("customers.create", { state: "grace", modules: null })).toBe(true);
  });
});
