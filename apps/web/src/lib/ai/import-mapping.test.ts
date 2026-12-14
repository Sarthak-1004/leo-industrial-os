import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { cleanMapping, mappingPrompt, suggestMapping } from "./import-mapping";

describe("AI column mapping (AI-05)", () => {
  it("drops out-of-range and repeated columns", () => {
    expect(cleanMapping({ customer_name: 0, invoice_ref: 0, invoice_date: 9, amount: 3, gstin: -1, phone: "x", due_date: 2 }, 4)).toEqual({
      customer_name: 0, gstin: -1, phone: -1, invoice_ref: -1, invoice_date: -1, due_date: 2, amount: 3,
    });
  });

  it("sends headers and samples as data and returns the checked mapping", async () => {
    const prompt = mappingPrompt(["પાર્ટી", "Bill", "Amt"], [["Patel", "B-1", "100"]]);
    expect(prompt).toMatch(/<columns>[\s\S]*0: "પાર્ટી" e\.g\. "Patel"[\s\S]*<\/columns>/);
    const create = vi.fn(async () => ({
      stop_reason: "end_turn", model: "claude-opus-5-5", usage: { input_tokens: 200, output_tokens: 30 },
      content: [{ type: "text", text: JSON.stringify({ customer_name: 0, gstin: -1, phone: -1, invoice_ref: 1, invoice_date: -1, due_date: -1, amount: 2 }) }],
    }));
    const r = await suggestMapping(["પાર્ટી", "Bill", "Amt"], [["Patel", "B-1", "100"]], { beta: { messages: { create } } } as unknown as Anthropic);
    expect(r).toMatchObject({ status: "ok", map: { customer_name: 0, invoice_ref: 1, amount: 2, invoice_date: -1 } });
    expect((create.mock.calls[0] as unknown[])[0]).toMatchObject({ model: "claude-opus-5-5", output_config: { format: { type: "json_schema" } } });
  });
});
