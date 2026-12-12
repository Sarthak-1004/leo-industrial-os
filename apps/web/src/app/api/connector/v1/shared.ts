import "server-only";
import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { getSupabaseEnv } from "@/lib/supabase/env";

/** Largest accepted request body: 2,000 records per chunk with room to spare. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const KEY = /^[A-Za-z0-9_-]{43}$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Reads the bearer key and a size-limited JSON body. Returns a Response on failure. */
export async function readRequest(request: Request): Promise<{ key: string; body: Record<string, unknown> } | Response> {
  if (!getSupabaseEnv()) return json({ error: "Leo is not configured" }, 503);
  const key = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";
  if (!KEY.test(key)) return json({ error: "invalid connector key" }, 401);
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return json({ error: "request too large" }, 413);
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return json({ error: "request too large" }, 413);
  try {
    const body = JSON.parse(text || "{}");
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid body" }, 400);
    return { key, body: body as Record<string, unknown> };
  } catch {
    return json({ error: "invalid JSON" }, 400);
  }
}

/** Calls a connector function and maps database errors to HTTP statuses the connector understands. */
export async function callConnector(fn: string, args: Record<string, unknown>, map: (data: unknown) => unknown = (d) => d ?? { ok: true }) {
  const { data, error } = await createSupabaseAnonClient().rpc(fn, args);
  if (!error) return json(map(data));
  const m = error.message;
  if (m.includes("invalid connector key")) return json({ error: "invalid connector key" }, 401);
  if (m.includes("company mismatch") || m.includes("no Tally company")) return json({ error: m }, 409);
  if (m.includes("run not") || m.includes("violates check constraint")) return json({ error: m }, 400);
  if (m.includes("write-back not found")) return json({ error: m }, 404);
  console.error(`connector ${fn} failed`, m);
  return json({ error: "server error" }, 500);
}
