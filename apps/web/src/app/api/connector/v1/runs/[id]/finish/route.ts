import { callConnector, json, readRequest, UUID } from "../../../shared";

const WATERMARKS = [
  "ledgers_alter_id",
  "vouchers_alter_id",
  "suppliers_alter_id",
  "credit_notes_alter_id",
  "stock_items_alter_id",
] as const;

/** Finish a run: staged for preview before the first approval, applied afterwards. */
export async function POST(request: Request, { params }: RouteContext<"/api/connector/v1/runs/[id]/finish">) {
  const req = await readRequest(request);
  if (req instanceof Response) return req;
  const { id } = await params;
  if (!UUID.test(id)) return json({ error: "invalid run" }, 400);
  const watermarks = req.body.watermarks && typeof req.body.watermarks === "object" ? req.body.watermarks as Record<string, unknown> : {};
  return callConnector("connector_finish_run", {
    p_key: req.key,
    p_run: id,
    p_ok: req.body.ok === true,
    p_error: req.body.error ? String(req.body.error).slice(0, 1000) : null,
    // Every watermark the connector reports; a missing one is 0, which never moves a watermark back.
    p_watermarks: Object.fromEntries(WATERMARKS.map((k) => [k, Math.max(0, Math.floor(Number(watermarks[k]) || 0))])),
  });
}
