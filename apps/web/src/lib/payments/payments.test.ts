import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { lookupGstin, parseGstinResponse } from "./gstin";
import { createRazorpayLink, parsePaidEvent, verifyRazorpaySignature } from "./razorpay";

describe("Razorpay webhooks", () => {
  const body = JSON.stringify({ event: "payment_link.paid" });
  const sign = (secret: string) => createHmac("sha256", secret).update(body).digest("hex");

  it("accepts only the signature made with the webhook secret", () => {
    expect(verifyRazorpaySignature(body, sign("whsec_one"), "whsec_one")).toBe(true);
    expect(verifyRazorpaySignature(body, sign("whsec_two"), "whsec_one")).toBe(false);
    expect(verifyRazorpaySignature(body, null, "whsec_one")).toBe(false);
    expect(verifyRazorpaySignature(body, "zz", "whsec_one")).toBe(false);
  });

  it("reads the link, payment, amount and Indian date of a paid event", () => {
    const event = {
      event: "payment_link.paid",
      payload: {
        payment_link: { entity: { id: "plink_N1" } },
        // 2026-12-14 20:00 UTC is already the 15th in India.
        payment: { entity: { id: "pay_N1", amount: 250000, created_at: Date.UTC(2026, 11, 14, 20) / 1000 } },
      },
    };
    expect(parsePaidEvent(event)).toEqual({ linkId: "plink_N1", paymentId: "pay_N1", amountPaise: 250000, paidOn: "2026-12-15" });
    expect(parsePaidEvent({ ...event, event: "payment_link.cancelled" })).toBeNull();
    expect(parsePaidEvent({ event: "payment_link.paid", payload: {} })).toBeNull();
  });

  it("creates a link with the company's own keys", async () => {
    let seen: RequestInit | undefined;
    const fake = (async (_url: string, init: RequestInit) => {
      seen = init;
      return new Response(JSON.stringify({ id: "plink_X", short_url: "https://rzp.io/i/X" }), { status: 200 });
    }) as unknown as typeof fetch;
    const link = await createRazorpayLink({ keyId: "rzp_test_A", keySecret: "s" }, { amountPaise: 5000, description: "Dues", referenceId: "r" }, fake);
    expect(link).toEqual({ id: "plink_X", shortUrl: "https://rzp.io/i/X" });
    expect((seen?.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from("rzp_test_A:s").toString("base64")}`);
    expect(JSON.parse(String(seen?.body))).toMatchObject({ amount: 5000, currency: "INR", reference_id: "r" });
    const failing = (async () => new Response(JSON.stringify({ error: { description: "bad key" } }), { status: 401 })) as unknown as typeof fetch;
    await expect(createRazorpayLink({ keyId: "a", keySecret: "b" }, { amountPaise: 1, description: "", referenceId: "r" }, failing)).rejects.toThrow(/bad key/);
  });
});

describe("GSTIN lookup", () => {
  const taxpayer = {
    lgnm: "NAVRANG DYES PRIVATE LIMITED", tradeNam: "NAVRANG DYES", sts: "Active",
    pradr: { addr: { bno: "4012", st: "GIDC Estate", loc: "Ankleshwar", dst: "Bharuch", pncd: "393002" } },
  };

  it("reads the GSTN taxpayer fields, wrapped or not", () => {
    const expected = { legalName: "NAVRANG DYES PRIVATE LIMITED", tradeName: "NAVRANG DYES", status: "Active", address: "4012, GIDC Estate, Ankleshwar", city: "Bharuch", pincode: "393002", stateCode: "24" };
    expect(parseGstinResponse("24AAACN1234F1Z5", taxpayer)).toEqual(expected);
    expect(parseGstinResponse("24AAACN1234F1Z5", { data: { taxpayerInfo: taxpayer } })).toEqual(expected);
    expect(parseGstinResponse("24AAACN1234F1Z5", { error: "not found" })).toBeNull();
  });

  it("needs a configured provider and sends its key", async () => {
    expect(await lookupGstin("24AAACN1234F1Z5", {} as NodeJS.ProcessEnv)).toBe("unconfigured");
    let url = "";
    let headers: Record<string, string> = {};
    const fake = (async (u: string, init: RequestInit) => {
      url = u;
      headers = init.headers as Record<string, string>;
      return new Response(JSON.stringify(taxpayer));
    }) as unknown as typeof fetch;
    const env = { GST_LOOKUP_URL: "https://gst.example/v1/{gstin}", GST_LOOKUP_KEY: "k1", GST_LOOKUP_HEADER: "x-api-key" } as unknown as NodeJS.ProcessEnv;
    expect(await lookupGstin("24AAACN1234F1Z5", env, fake)).toMatchObject({ legalName: "NAVRANG DYES PRIVATE LIMITED" });
    expect(url).toBe("https://gst.example/v1/24AAACN1234F1Z5");
    expect(headers["x-api-key"]).toBe("k1");
    const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    expect(await lookupGstin("24AAACN1234F1Z5", env, down)).toBeNull();
  });
});
