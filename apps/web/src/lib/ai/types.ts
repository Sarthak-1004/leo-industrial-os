import { z } from "zod";

/** What the model extracts from a forwarded message or voice transcript. Never saved directly (AI-01). */
export const extractionSchema = z.object({
  kind: z.enum(["enquiry", "promise", "note", "unknown"]),
  customer_name: z.string().nullable(),
  customer_phone: z.string().nullable(),
  requirement: z.string().nullable(),
  items: z.array(z.object({ name: z.string(), qty: z.number().nullable(), unit: z.string().nullable() })),
  expected_value_rupees: z.number().nullable(),
  follow_up_date: z.string().nullable(),
  promise_date: z.string().nullable(),
  promise_amount_rupees: z.number().nullable(),
  note: z.string().nullable(),
  confidence: z.number(),
});
export type Extraction = z.infer<typeof extractionSchema>;

const nullable = (type: string) => ({ type: [type, "null"] });

/** JSON Schema for structured outputs (every property required; nulls for "not mentioned"). */
export const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "customer_name", "customer_phone", "requirement", "items", "expected_value_rupees", "follow_up_date",
    "promise_date", "promise_amount_rupees", "note", "confidence"],
  properties: {
    kind: { type: "string", enum: ["enquiry", "promise", "note", "unknown"] },
    customer_name: nullable("string"),
    customer_phone: nullable("string"),
    requirement: nullable("string"),
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "qty", "unit"],
        properties: { name: { type: "string" }, qty: nullable("number"), unit: nullable("string") },
      },
    },
    expected_value_rupees: nullable("number"),
    follow_up_date: nullable("string"),
    promise_date: nullable("string"),
    promise_amount_rupees: nullable("number"),
    note: nullable("string"),
    confidence: { type: "number" },
  },
} as const;

export type ExtractInput = { text: string; today: string; company: string };
export type ExtractResult = {
  extraction: Extraction | null;
  provider: string;
  model: string | null;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  status: "ok" | "refused" | "error";
  error: string | null;
};

export interface Extractor {
  readonly provider: string;
  extract(input: ExtractInput): Promise<ExtractResult>;
}
