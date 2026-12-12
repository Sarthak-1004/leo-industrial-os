import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { AnthropicQa, BasicQa, type QaTool, qaSystemPrompt } from "./qa";

const usage = { input_tokens: 100, output_tokens: 20 };

function fakeClient(responses: Record<string, unknown>[]) {
  const create = vi.fn(async () => ({ model: "claude-opus-5-5", usage, stop_details: null, ...responses.shift()! }));
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}

function tools(): { list: QaTool[]; calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  return {
    calls,
    list: [{
      name: "receipts_between",
      description: "Receipts",
      input_schema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } } },
      run: async (input) => {
        calls.push(input);
        return { data: { total: "₹6,45,000.00", receipts: 7 }, source: { label: "Receipts", href: "/collections", from: String(input.from), to: String(input.to) } };
      },
    }],
  };
}

const base = { today: "2026-12-12", company: "Ankleshwar ChemWorks", language: "en" as const };

describe("Ask Leo (AI-06)", () => {
  it("runs the tools Claude asks for with the user's data, and returns the answer with its sources", async () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig" };
    const { client, create } = fakeClient([
      { stop_reason: "tool_use", content: [thinking, { type: "tool_use", id: "tu1", name: "receipts_between", input: { from: "2026-12-05", to: "2026-12-11" } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "You collected ₹6,45,000.00 from 7 receipts, 5–11 Dec 2026." }] },
    ]);
    const t = tools();
    const result = await new AnthropicQa(client).answer({ ...base, question: "How much did we collect last week?", tools: t.list });
    expect(result).toMatchObject({ status: "ok", answer: "You collected ₹6,45,000.00 from 7 receipts, 5–11 Dec 2026.", inputTokens: 200, outputTokens: 40 });
    expect(result.sources).toEqual([{ tool: "receipts_between", label: "Receipts", href: "/collections", from: "2026-12-05", to: "2026-12-11" }]);
    expect(t.calls).toEqual([{ from: "2026-12-05", to: "2026-12-11" }]);

    const [first, second] = create.mock.calls.map((c) => (c as unknown as [Record<string, unknown>])[0]);
    expect(first).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] });
    expect((first.tools as { name: string }[]).map((x) => x.name)).toEqual(["receipts_between"]);
    // The assistant turn (with its thinking block) goes back unchanged, then the tool result.
    const msgs = second.messages as { role: string; content: unknown }[];
    expect(msgs[1]).toEqual({ role: "assistant", content: [thinking, expect.objectContaining({ type: "tool_use", id: "tu1" })] });
    expect(msgs[2].content).toEqual([{ type: "tool_result", tool_use_id: "tu1", content: JSON.stringify({ total: "₹6,45,000.00", receipts: 7 }) }]);
  });

  it("reports refusals and unknown tools without crashing", async () => {
    const { client } = fakeClient([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "x", name: "delete_everything", input: {} }] },
      { stop_reason: "refusal", stop_details: { category: "cyber" }, content: [] },
    ]);
    const result = await new AnthropicQa(client).answer({ ...base, question: "?", tools: tools().list });
    expect(result).toMatchObject({ status: "refused", error: "cyber", sources: [] });
  });

  it("tells the model figures must come from tools, and to answer in the user's language", () => {
    const prompt = qaSystemPrompt({ ...base, language: "gu" });
    expect(prompt).toContain("I could not verify this");
    expect(prompt).toContain("Reply in Gujarati");
    expect(prompt).toContain("Today is 2026-12-12");
  });

  it("without AI, routes common questions to one tool and is honest about the rest", async () => {
    const phrase = vi.fn((key: string, data: unknown) => `${key}:${JSON.stringify(data)}`);
    const t = tools();
    const qa = new BasicQa(phrase);
    const hit = await qa.answer({ ...base, question: "How much did we collect?", tools: t.list });
    expect(hit.answer).toBe('collected:{"total":"₹6,45,000.00","receipts":7}');
    expect(t.calls).toEqual([{ from: "2026-12-06", to: "2026-12-12" }]);
    expect(hit.sources).toHaveLength(1);
    const miss = await qa.answer({ ...base, question: "What is the weather?", tools: t.list });
    expect(miss).toMatchObject({ answer: "unknown:null", sources: [] });
  });
});
