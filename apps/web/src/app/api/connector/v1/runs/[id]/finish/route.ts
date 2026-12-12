import { callConnector, json, readRequest, UUID } from "../../../shared";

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
    p_watermarks: {
      ledgers_alter_id: Number(watermarks.ledgers_alter_id) || 0,
      vouchers_alter_id: Number(watermarks.vouchers_alter_id) || 0,
    },
  });
}
