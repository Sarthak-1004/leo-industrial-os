import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { parseCommand } from "./bot";
import { MetaCloudProvider, ProviderError } from "./provider";
import { renderTemplate, TEMPLATES } from "./templates";
import { upiLink } from "./upi";
import { parseWebhook, verifySignature } from "./webhook";

const params = {
  customer_name: "Patel Chemicals",
  company: "Ankleshwar ChemWorks",
  total_paise: 285_000_00,
  oldest_days: 45,
  invoice_count: 2,
  invoices: [{ ref: "INV-1", due: "2026-10-06", balance_paise: 185_000_00, days_overdue: 67 }],
};

describe("templates", () => {
  it("every language uses exactly the template's parameters", () => {
    for (const [key, t] of Object.entries(TEMPLATES)) {
      for (const body of Object.values(t.body)) {
        const used = new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])));
        expect([...used].sort((a, b) => a - b), key).toEqual(t.params.map((_, i) => i + 1));
      }
    }
  });

  it("renders ordered parameters and the full text", () => {
    const r = renderTemplate("payment_reminder_polite", "en", params, { link: "https://leo.test/s/abc" });
    expect(r.name).toBe("leo_payment_reminder_polite");
    expect(r.params).toEqual(["Patel Chemicals", "Ankleshwar ChemWorks", "₹2,85,000", "2", "06-10-2026", "https://leo.test/s/abc"]);
    expect(r.text).toContain("₹2,85,000 is outstanding on 2 invoice(s)");
  });

  it("never puts new lines in parameters (WhatsApp rejects them)", () => {
    const r = renderTemplate("payment_reminder_firm", "gu", { ...params, customer_name: "Patel\nChemicals" }, { link: "x" });
    expect(r.params.every((p) => !/[\n\t]/.test(p))).toBe(true);
  });
});

describe("UPI link", () => {
  it("pre-fills payee, amount and note", () => {
    expect(upiLink({ vpa: "chem@hdfcbank", payeeName: "Ankleshwar ChemWorks", amountPaise: 185_000_50, note: "Patel INV-1" })).toBe(
      "upi://pay?pa=chem%40hdfcbank&pn=Ankleshwar%20ChemWorks&am=185000.50&cu=INR&tn=Patel%20INV-1",
    );
  });
});

describe("webhook", () => {
  const body = JSON.stringify({
    entry: [{ changes: [{ value: {
      metadata: { phone_number_id: "111" },
      messages: [{ from: "919825133410", id: "wamid.in", type: "text", text: { body: "STOP" } }],
      statuses: [{ id: "wamid.out", status: "failed", errors: [{ code: 131026, title: "Message undeliverable" }] }],
    } }] }],
  });

  it("accepts only bodies signed with the app secret", () => {
    const sig = `sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`;
    expect(verifySignature(body, sig, "secret")).toBe(true);
    expect(verifySignature(body, sig, "other")).toBe(false);
    expect(verifySignature(`${body} `, sig, "secret")).toBe(false);
    expect(verifySignature(body, null, "secret")).toBe(false);
  });

  it("extracts messages and statuses", () => {
    expect(parseWebhook(JSON.parse(body))).toEqual({
      messages: [{ phoneNumberId: "111", from: "919825133410", id: "wamid.in", text: "STOP" }],
      statuses: [{ id: "wamid.out", status: "failed", error: "131026 Message undeliverable" }],
    });
  });
});

describe("bot commands", () => {
  it.each([
    ["today", { kind: "today" }],
    ["આજે", { kind: "today" }],
    ["2", { kind: "overdue" }],
    ["बकाया", { kind: "overdue" }],
    ["balance patel chem", { kind: "balance", name: "patel chem" }],
    ["company 2", { kind: "company", index: 2 }],
    ["hello", { kind: "help" }],
  ])("%s", (input, expected) => expect(parseCommand(input)).toEqual(expected));
});

describe("Meta provider", () => {
  it("sends a template and classifies errors as permanent or retryable", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.x" }] }), { status: 200 }));
    const provider = new MetaCloudProvider("token", fetchImpl as unknown as typeof fetch);
    await expect(provider.sendTemplate({ from: "111", to: "919825133410", template: "leo_x", language: "gu", params: ["a"], text: "" })).resolves.toEqual({ providerMessageId: "wamid.x" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v23.0/111/messages");
    expect(JSON.parse(String(init.body))).toMatchObject({ to: "919825133410", type: "template", template: { name: "leo_x", language: { code: "gu" } } });

    const reject = (status: number, code: number) => new MetaCloudProvider("t", (async () => new Response(JSON.stringify({ error: { code, message: "x" } }), { status })) as unknown as typeof fetch);
    await expect(reject(400, 132001).sendText("1", "2", "hi")).rejects.toMatchObject({ permanent: true });
    await expect(reject(503, 1).sendText("1", "2", "hi")).rejects.toMatchObject({ permanent: false });
    await expect(reject(429, 130429).sendText("1", "2", "hi")).rejects.toBeInstanceOf(ProviderError);
  });
});
